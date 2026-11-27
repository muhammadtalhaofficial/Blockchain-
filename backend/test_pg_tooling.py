"""
Tests for the managed-Postgres wiring helpers: the .env loader and the
SQLite→target data migrator (validated SQLite→SQLite; identical code path runs
against PostgreSQL when a URL is supplied).
"""
import envfile
from ai_agent import MultiAgentVeriFlowEngine
from db import Database
from migrate_to_postgres import copy_all


# ── .env loader ───────────────────────────────────────────────────────────
def test_parse_env_handles_comments_quotes_export():
    text = """
    # a comment
    VERIFLOW_ENV=production
    export VERIFLOW_SECRET="shh secret"
    VERIFLOW_ORIGINS='https://a.com,https://b.com'

    BAD LINE WITHOUT EQUALS
    """
    parsed = envfile.parse_env(text)
    assert parsed["VERIFLOW_ENV"] == "production"
    assert parsed["VERIFLOW_SECRET"] == "shh secret"
    assert parsed["VERIFLOW_ORIGINS"] == "https://a.com,https://b.com"
    assert "BAD LINE WITHOUT EQUALS" not in parsed


def test_load_env_does_not_override_existing(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text("FOO_NEW=from_file\nFOO_EXISTING=from_file\n", encoding="utf-8")
    monkeypatch.setenv("FOO_EXISTING", "from_env")
    monkeypatch.delenv("FOO_NEW", raising=False)

    applied = envfile.load_env(str(env_file))
    import os

    assert applied == 1
    assert os.environ["FOO_NEW"] == "from_file"
    assert os.environ["FOO_EXISTING"] == "from_env"  # not overridden


def test_load_env_missing_file_is_noop(tmp_path):
    assert envfile.load_env(str(tmp_path / "nope.env")) == 0


# ── Data migrator ─────────────────────────────────────────────────────────
def _seed_source(path):
    """Populate a source SQLite DB with a realistic cross-section of data."""
    engine = MultiAgentVeriFlowEngine(db=Database(path))
    db = engine.db
    db.create_user("biz@x.com", "Biz", "h", "s", "business")
    db.create_user("lp@x.com", "LP", "h", "s", "investor")
    db.add_deposit("lp@x.com", 100000.0)
    r = engine.evaluate_invoice("US424242", "INV-MIG", 50000.0, "Buyer", 30, issuer="biz@x.com")
    h = r["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="biz@x.com")
    engine.repay_invoice(h, issuer="biz@x.com")  # creates payouts + notifications
    db.increment_blocked()
    db.close()


def test_migrator_copies_all_tables(tmp_path):
    src = str(tmp_path / "source.db")
    dst = str(tmp_path / "target.db")
    _seed_source(src)

    summary = copy_all(src, target_path=dst)

    # Every table reports a copy count; key tables have data.
    assert summary["invoices"] >= 2        # seed invoice + INV-MIG
    assert summary["users"] == 2
    assert summary["deposits"] == 1
    assert summary["payouts"] >= 1
    assert summary["validators"] >= 4      # genesis validators carried over

    # Target is independently usable and preserves business state.
    target = Database(path=dst)
    assert target.get_user_by_email("lp@x.com") is not None
    # Fraud counter value was transferred (not left at the seeded 0).
    assert target.stats()["duplicate_financing_attempts_blocked"] >= 1
    # Yield ledger survived → investor still has a position.
    assert target.investor_position("lp@x.com")["deposited"] == 100000.0
    target.close()


def test_migrator_is_idempotent(tmp_path):
    src = str(tmp_path / "source.db")
    dst = str(tmp_path / "target.db")
    _seed_source(src)

    copy_all(src, target_path=dst)
    copy_all(src, target_path=dst)  # second run must not duplicate unique rows

    target = Database(path=dst)
    # Unique invoice_hash means invoices are not doubled.
    total = target._conn.execute("SELECT COUNT(*) AS n FROM invoices").fetchone()["n"]
    distinct = target._conn.execute("SELECT COUNT(DISTINCT invoice_hash) AS n FROM invoices").fetchone()["n"]
    assert total == distinct
    # Users unique by email → still exactly 2.
    assert len(target.list_users()) == 2
    target.close()
