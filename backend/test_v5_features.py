"""
PyTest coverage for VeriFlow v5 features:
time-weighted yield + real payouts, invoice-token secondary market with X-Chain
lockup, the P-Chain validator subnet, notifications, and hardened auth (TOTP 2FA,
email verification, password reset).
"""
import time

import pytest

import auth
from ai_agent import MultiAgentVeriFlowEngine
from db import Database


@pytest.fixture
def engine(tmp_path):
    return MultiAgentVeriFlowEngine(db=Database(str(tmp_path / "v5.db")))


# ── Time-weighted yield + real payouts ────────────────────────────────────
def test_time_weighted_yield_favours_earlier_lp(engine):
    db = engine.db
    # Early LP sits in the pool across the whole window; late LP joins at the end.
    now = time.time()
    db._conn.execute("INSERT INTO deposits (investor, amount, created_at) VALUES ('early@x.com', 100000, ?)", (now - 10000,))
    db._conn.execute("INSERT INTO deposits (investor, amount, created_at) VALUES ('late@x.com', 100000, ?)", (now - 10,))
    db._conn.commit()

    credited = db.distribute_yield(1000.0, ref="inv-1")
    # Equal capital, but the earlier provider earned far more balance-seconds.
    assert credited["early@x.com"] > credited["late@x.com"]
    assert round(sum(credited.values()), 2) == 1000.0


def test_real_payout_claim_reduces_claimable(engine):
    db = engine.db
    db.add_deposit("lp@x.com", 50000.0)
    db.distribute_yield(400.0, ref="inv-2")

    pos = db.investor_position("lp@x.com")
    assert pos["accrued_yield"] == pytest.approx(400.0, abs=0.02)

    res = db.claim_yield("lp@x.com", 400.0)
    assert res["success"] and res["ref"].startswith("0x")

    after = db.investor_position("lp@x.com")
    assert after["accrued_yield"] == pytest.approx(0.0, abs=0.02)
    assert after["yield_claimed"] == pytest.approx(400.0, abs=0.02)

    # Can't claim more than is owed.
    assert db.claim_yield("lp@x.com", 10.0)["success"] is False


def test_pool_snapshot_tracks_payouts(engine):
    db = engine.db
    db.add_deposit("lp@x.com", 10000.0)
    db.distribute_yield(100.0, ref="r")
    db.claim_yield("lp@x.com", 40.0)
    snap = db.pool_snapshot()
    assert snap["yield_total"] == pytest.approx(100.0, abs=0.02)
    assert snap["yield_paid_out"] == pytest.approx(40.0, abs=0.02)
    # TVL nets out paid-out yield.
    assert snap["tvl"] == pytest.approx(10000.0 + 100.0 - 40.0, abs=0.02)


def test_repay_notifies_issuer_and_investor(engine):
    db = engine.db
    db.add_deposit("lp@x.com", 100000.0)
    r = engine.evaluate_invoice("US2200", "INV-NOTIF", 60000.0, "Buyer", 30, issuer="biz@x.com")
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="biz@x.com")
    engine.repay_invoice(h, issuer="biz@x.com")

    assert any(n["kind"] == "repaid" for n in db.list_notifications("biz@x.com"))
    assert any(n["kind"] == "yield" for n in db.list_notifications("lp@x.com"))


# ── Secondary market + X-Chain lockup ─────────────────────────────────────
def test_token_locked_until_funded(engine):
    r = engine.evaluate_invoice("US3300", "INV-LOCK", 40000.0, "Buyer", 30, issuer="biz@x.com")
    h = r["invoice_hash"][2:]
    # Registered (not funded) → token is locked and cannot be listed.
    res = engine.list_invoice_token(h, seller="biz@x.com", price=38000.0)
    assert res["success"] is False and res["error"] == "TOKEN_LOCKED"

    engine.fund_invoice(h, issuer="biz@x.com")
    ok = engine.list_invoice_token(h, seller="biz@x.com", price=38000.0)
    assert ok["success"] is True


def test_buy_transfers_token_holder(engine):
    r = engine.evaluate_invoice("US4400", "INV-TRADE", 50000.0, "Buyer", 30, issuer="seller@x.com")
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="seller@x.com")
    listing = engine.list_invoice_token(h, seller="seller@x.com", price=47000.0)

    bought = engine.buy_invoice_token(listing["listing_id"], buyer="buyer@x.com")
    assert bought["success"] is True

    inv = engine.db.get_invoice(h)
    assert inv["token_holder"] == "buyer@x.com"
    # Seller can't sell to themselves; re-buying a settled listing fails.
    assert engine.buy_invoice_token(listing["listing_id"], buyer="other@x.com")["success"] is False


def test_repaid_token_relocks(engine):
    r = engine.evaluate_invoice("US5500", "INV-SETTLE", 30000.0, "Buyer", 30, issuer="biz@x.com")
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="biz@x.com")
    engine.repay_invoice(h, issuer="biz@x.com")
    inv = engine.db.get_invoice(h)
    assert inv["locked"] == 1
    assert engine.list_invoice_token(h, seller="biz@x.com", price=1.0)["success"] is False


# ── P-Chain subnet ────────────────────────────────────────────────────────
def test_subnet_seeded_and_healthy(engine):
    status = engine.subnet_status()
    assert status["validator_count"] >= 4
    assert status["chain"] == "P-Chain"
    assert status["consensus"] == "Healthy"
    assert status["total_stake_avax"] > 0


def test_add_validator_increases_stake(engine):
    before = engine.subnet_status()["total_stake_avax"]
    engine.db.add_validator("NodeID-TEST123", "Tester", "op@x.com", 500.0, 88.0)
    after = engine.subnet_status()["total_stake_avax"]
    assert after == pytest.approx(before + 500.0, abs=0.01)


# ── Notifications ─────────────────────────────────────────────────────────
def test_notifications_unread_and_markread(engine):
    db = engine.db
    db.add_notification("u@x.com", "test", "Hello", "body")
    db.add_notification("u@x.com", "test", "Second", "body")
    assert db.unread_count("u@x.com") == 2
    db.mark_notifications_read("u@x.com")
    assert db.unread_count("u@x.com") == 0


# ── Auth hardening ────────────────────────────────────────────────────────
def test_totp_roundtrip():
    secret = auth.generate_totp_secret()
    code = auth.totp_now(secret)
    assert auth.verify_totp(secret, code) is True
    assert auth.verify_totp(secret, "000000") is False or code == "000000"


def test_totp_rejects_wrong_secret():
    s1 = auth.generate_totp_secret()
    s2 = auth.generate_totp_secret()
    assert auth.verify_totp(s2, auth.totp_now(s1)) is False


def test_admin_role_resolution():
    # Configured admin emails get the admin role regardless of requested role.
    admin = next(iter(auth.ADMIN_EMAILS))
    assert auth.resolve_role(admin, "business") == "admin"
    assert auth.resolve_role("someone@else.com", "investor") == "investor"


def test_email_verification_token(engine):
    db = engine.db
    db.create_user("v@x.com", "V", "h", "s", "business")
    token = db.create_email_token("v@x.com", "verify")
    assert db.consume_email_token(token, "verify") == "v@x.com"
    # One-time use.
    assert db.consume_email_token(token, "verify") is None
    db.set_user_verified("v@x.com")
    assert db.get_user_by_email("v@x.com")["email_verified"] == 1


def test_password_reset_token(engine):
    db = engine.db
    pw, salt = auth.hash_password("oldpass")
    db.create_user("r@x.com", "R", pw, salt, "business")
    token = db.create_email_token("r@x.com", "reset")
    email = db.consume_email_token(token, "reset")
    assert email == "r@x.com"
    new_hash, new_salt = auth.hash_password("newpass123")
    db.set_user_password("r@x.com", new_hash, new_salt)
    u = db.get_user_by_email("r@x.com")
    assert auth.verify_password("newpass123", u["password_hash"], u["salt"]) is True
    assert auth.verify_password("oldpass", u["password_hash"], u["salt"]) is False


def test_wrong_purpose_token_rejected(engine):
    db = engine.db
    token = db.create_email_token("x@x.com", "verify")
    assert db.consume_email_token(token, "reset") is None
