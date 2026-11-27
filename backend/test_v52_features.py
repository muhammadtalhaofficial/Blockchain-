"""
Tests for the v5.2 feature set: SMTP email (with fallback), 2FA recovery codes,
admin actions (suspend / force-settle / cancel), order-book market depth
(bids + crossing), and live P-Chain validator reads (with fallback).
"""
import pytest

import auth
import email_service
import pchain
from ai_agent import MultiAgentVeriFlowEngine
from db import Database


@pytest.fixture
def engine(tmp_path):
    return MultiAgentVeriFlowEngine(db=Database(str(tmp_path / "v52.db")))


def _funded(engine, tax="US700700", num="INV-OB", amount=50000.0, issuer="seller@x.com"):
    r = engine.evaluate_invoice(tax, num, amount, "Buyer", 30, issuer=issuer)
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer=issuer)
    return h


# ── SMTP email delivery ───────────────────────────────────────────────────
def test_email_not_configured_falls_back(monkeypatch):
    monkeypatch.delenv("VERIFLOW_SMTP_HOST", raising=False)
    assert email_service.is_configured() is False
    assert email_service.send_verification("a@x.com", "tok") is False
    assert email_service.send_password_reset("a@x.com", "tok") is False


def test_email_configured_flag(monkeypatch):
    monkeypatch.setenv("VERIFLOW_SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("VERIFLOW_SMTP_FROM", "no-reply@example.com")
    assert email_service.is_configured() is True


# ── 2FA recovery codes ────────────────────────────────────────────────────
def test_recovery_code_generation_and_hash():
    codes = auth.generate_recovery_codes(10)
    assert len(codes) == 10
    assert all("-" in c for c in codes)
    # Normalization: dashes/case/space don't change the hash.
    assert auth.hash_recovery_code("AB12-CD34") == auth.hash_recovery_code("ab12cd34")
    assert auth.hash_recovery_code("ab12-cd34") != auth.hash_recovery_code("ffff-ffff")


def test_recovery_codes_store_and_consume(engine):
    db = engine.db
    codes = auth.generate_recovery_codes(5)
    db.set_recovery_codes("u@x.com", [auth.hash_recovery_code(c) for c in codes])
    assert db.recovery_codes_remaining("u@x.com") == 5

    # Consume one — one-time use.
    assert db.consume_recovery_code("u@x.com", auth.hash_recovery_code(codes[0])) is True
    assert db.consume_recovery_code("u@x.com", auth.hash_recovery_code(codes[0])) is False
    assert db.recovery_codes_remaining("u@x.com") == 4

    # Regenerating replaces the set.
    new_codes = auth.generate_recovery_codes(5)
    db.set_recovery_codes("u@x.com", [auth.hash_recovery_code(c) for c in new_codes])
    assert db.consume_recovery_code("u@x.com", auth.hash_recovery_code(codes[1])) is False
    assert db.recovery_codes_remaining("u@x.com") == 5


# ── Admin actions ─────────────────────────────────────────────────────────
def test_admin_suspend_user(engine):
    db = engine.db
    db.create_user("b@x.com", "B", "h", "s", "business")
    db.set_user_suspended("b@x.com", True)
    assert db.get_user_by_email("b@x.com")["suspended"] == 1
    db.set_user_suspended("b@x.com", False)
    assert db.get_user_by_email("b@x.com")["suspended"] == 0


def test_admin_force_settle(engine):
    h = _funded(engine, tax="US711711", num="INV-FS", issuer="biz@x.com")
    res = engine.admin_force_settle(h)
    assert res["success"] is True
    inv = engine.db.get_invoice(h)
    assert inv["status"] == "Settled"
    assert inv["locked"] == 1
    assert any(n["kind"] == "admin" for n in engine.db.list_notifications("biz@x.com"))


def test_admin_cancel_any_listing(engine):
    h = _funded(engine, tax="US712712", num="INV-AC", issuer="s@x.com")
    listing = engine.list_invoice_token(h, seller="s@x.com", price=45000.0)
    assert engine.db.admin_cancel_listing(listing["listing_id"]) is True
    assert engine.db.open_listing_for(h) is None


# ── Order-book market depth ───────────────────────────────────────────────
def test_resting_bid_and_order_book(engine):
    h = _funded(engine, issuer="seller@x.com")
    # A bid with no ask rests.
    b = engine.place_bid(h, bidder="buyer@x.com", price=40000.0)
    assert b["success"] and b["matched"] is False
    # Seller's ask above the bid does not cross.
    a = engine.list_invoice_token(h, seller="seller@x.com", price=48000.0)
    assert a["matched"] is False

    book = engine.order_book(h)
    assert book["best_bid"] == 40000.0
    assert book["best_ask"] == 48000.0
    assert book["spread"] == 8000.0
    assert book["depth"] == {"asks": 1, "bids": 1}


def test_crossing_bid_executes_trade(engine):
    h = _funded(engine, issuer="seller@x.com")
    engine.list_invoice_token(h, seller="seller@x.com", price=48000.0)
    # A bid at/above the ask crosses and settles at the resting ask price.
    res = engine.place_bid(h, bidder="buyer@x.com", price=50000.0)
    assert res["matched"] is True
    assert res["price"] == 48000.0
    assert engine.db.get_invoice(h)["token_holder"] == "buyer@x.com"


def test_new_ask_crosses_resting_bid(engine):
    h = _funded(engine, issuer="seller@x.com")
    engine.place_bid(h, bidder="buyer@x.com", price=47000.0)  # rests
    # Seller lists at/below the bid → crosses, settles at the resting bid price.
    res = engine.list_invoice_token(h, seller="seller@x.com", price=46000.0)
    assert res["matched"] is True
    assert res["price"] == 47000.0
    assert engine.db.get_invoice(h)["token_holder"] == "buyer@x.com"


def test_accept_bid_transfers_holder(engine):
    h = _funded(engine, issuer="seller@x.com")
    bid = engine.place_bid(h, bidder="buyer@x.com", price=40000.0)
    res = engine.accept_bid(bid["bid_id"], seller="seller@x.com")
    assert res["success"] is True and res["price"] == 40000.0
    assert engine.db.get_invoice(h)["token_holder"] == "buyer@x.com"


def test_bid_rejected_for_holder_and_locked(engine):
    h = _funded(engine, issuer="seller@x.com")
    # Current holder can't bid on their own token.
    assert engine.place_bid(h, bidder="seller@x.com", price=1.0)["error"] == "ALREADY_HOLDER"
    # Repaid (settled) token is locked for trading.
    engine.repay_invoice(h, issuer="seller@x.com")
    assert engine.place_bid(h, bidder="buyer@x.com", price=1.0)["error"] == "TOKEN_LOCKED"


# ── P-Chain live reads ────────────────────────────────────────────────────
def test_subnet_defaults_to_simulated(engine, monkeypatch):
    monkeypatch.delenv("VERIFLOW_PCHAIN_RPC", raising=False)
    status = engine.subnet_status()
    assert status["source"] == "simulated"
    assert status["validator_count"] >= 4


def test_subnet_uses_live_when_available(engine, monkeypatch):
    monkeypatch.setattr(pchain, "is_configured", lambda: True)
    monkeypatch.setattr(
        pchain, "fetch_live_validators",
        lambda: [{"node_id": "NodeID-LIVE", "name": "Live", "operator": "Avalanche P-Chain",
                  "stake": 2000.0, "ai_score": 99.0, "uptime": 99.9, "status": "Validating"}],
    )
    status = engine.subnet_status()
    assert status["source"] == "live-pchain"
    assert status["validator_count"] == 1
    assert status["validators"][0]["node_id"] == "NodeID-LIVE"


def test_subnet_falls_back_when_live_fails(engine, monkeypatch):
    monkeypatch.setattr(pchain, "is_configured", lambda: True)
    monkeypatch.setattr(pchain, "fetch_live_validators", lambda: None)  # RPC error
    assert engine.subnet_status()["source"] == "simulated"
