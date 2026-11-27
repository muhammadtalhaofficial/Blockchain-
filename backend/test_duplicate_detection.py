"""
PyTest unit tests for the VeriFlow engine, persistence, and ZK-privacy layer.
"""
import pytest

from ai_agent import MultiAgentVeriFlowEngine
from db import Database
import zk


@pytest.fixture
def engine(tmp_path):
    """A fresh engine backed by a throwaway SQLite file per test."""
    return MultiAgentVeriFlowEngine(db=Database(str(tmp_path / "test.db")))


def test_hash_consistency():
    h1 = MultiAgentVeriFlowEngine.compute_invoice_hash("US12345", "INV-001", 1000.0)
    h2 = MultiAgentVeriFlowEngine.compute_invoice_hash("US12345", "INV-001", 1000.0)
    assert h1 == h2


def test_duplicate_rejection(engine):
    res1 = engine.evaluate_invoice("US990011", "INV-999", 25000.0, "Acme Corp", 30)
    assert res1["success"] is True

    res2 = engine.evaluate_invoice("US990011", "INV-999", 25000.0, "Acme Corp", 30)
    assert res2["success"] is False
    assert res2["error"] == "DUPLICATE_FINANCING_DETECTED"


def test_credit_scoring_is_multifactor(engine):
    # Small, short-term, clean invoice → strong grade with explained factors.
    good = engine.evaluate_invoice("US778899", "INV-GOOD", 10000.0, "Global Logistics", 15)
    cs = good["credit_score"]
    assert cs["grade"] == "Grade A"
    assert isinstance(cs["factors"], list) and len(cs["factors"]) >= 2
    assert "multi-factor" in cs["model"]

    # Very large, very long-term invoice → weak grade and higher APY.
    risky = engine.evaluate_invoice("US778899", "INV-RISK", 500000.0, "Global Logistics", 120)
    assert risky["credit_score"]["grade"] == "Grade D"
    assert risky["credit_score"]["recommended_apy"] > good["credit_score"]["recommended_apy"]


def test_credit_improves_with_repayment_history(engine):
    issuer = "pro@biz.com"
    # Build a repayment track record for this issuer.
    for n in range(2):
        r = engine.evaluate_invoice("US900900", f"INV-H{n}", 40000.0, "Buyer Inc", 45, issuer=issuer)
        h = r["invoice_hash"][2:]
        engine.fund_invoice(h, issuer=issuer)
        engine.repay_invoice(h, issuer=issuer)

    with_history = engine.evaluate_invoice("US900900", "INV-NEW", 40000.0, "Buyer Inc", 45, issuer=issuer)
    anon = engine.evaluate_invoice("US111000", "INV-ANON", 40000.0, "Buyer Inc", 45)
    assert with_history["credit_score"]["points"] > anon["credit_score"]["points"]


def test_persistence_survives_restart(tmp_path):
    path = str(tmp_path / "persist.db")
    eng1 = MultiAgentVeriFlowEngine(db=Database(path))
    eng1.evaluate_invoice("US555000", "INV-555", 12000.0, "Persist Co", 30)
    eng1.db.close()

    # Simulate a backend restart: a brand-new engine on the same database file.
    eng2 = MultiAgentVeriFlowEngine(db=Database(path))
    dup = eng2.evaluate_invoice("US555000", "INV-555", 12000.0, "Persist Co", 30)
    assert dup["success"] is False  # fingerprint remembered across "restart"


def test_stats_are_computed(engine):
    engine.evaluate_invoice("US111222", "INV-111", 10000.0, "A", 30)
    engine.evaluate_invoice("US333444", "INV-333", 30000.0, "B", 30)
    stats = engine.db.stats()
    # Includes the seed invoice (50000) plus the two above.
    assert stats["total_invoices_registered"] >= 3
    assert stats["total_liquidity_financed_usd"] >= 40000.0


def test_zk_proof_is_real_and_verifiable():
    secret = zk.derive_secret("US998877", "INV-2026-089")
    proof = zk.generate_proof(secret, context="ctx")
    assert zk.verify_proof(proof, context="ctx") is True

    # Tampering with the response invalidates the proof.
    tampered = dict(proof)
    tampered["s"] = hex(int(proof["s"], 16) ^ 1)
    assert zk.verify_proof(tampered, context="ctx") is False

    # The committed identity reveals nothing: it is not the raw tax id.
    assert "US998877" not in proof["commitment"]


def test_economic_loop_yield(engine):
    db = engine.db
    db.add_deposit("lp@x.com", 100000.0)  # investor supplies liquidity

    # A business invoice is funded from the pool, then repaid with interest.
    r = engine.evaluate_invoice("US123123", "INV-LOOP", 50000.0, "Buyer Inc", 30, issuer="biz@x.com")
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="biz@x.com")
    rep = engine.repay_invoice(h, issuer="biz@x.com")
    interest = rep["interest_usd"]
    assert interest > 0

    snap = db.pool_snapshot()
    assert snap["yield_total"] == pytest.approx(interest, abs=0.02)

    # The sole liquidity provider accrues all of the yield.
    pos = db.investor_position("lp@x.com")
    assert pos["share_percent"] == 100.0
    assert pos["accrued_yield"] == pytest.approx(interest, abs=0.02)
    assert pos["position_value"] == pytest.approx(100000.0 + interest, abs=0.02)


def test_pool_withdraw_balance(engine):
    engine.db.add_deposit("lp2@x.com", 5000.0)
    engine.db.add_deposit("lp2@x.com", -2000.0)
    assert engine.db.investor_deposit("lp2@x.com") == 3000.0


def test_zk_proof_wrong_context_fails():
    secret = zk.derive_secret("US000111", "INV-1")
    proof = zk.generate_proof(secret, context="a")
    assert zk.verify_proof(proof, context="b") is False
