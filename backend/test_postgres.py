"""
Tests for the dual-dialect storage layer (SQLite + PostgreSQL).

The dialect/translation logic is verified deterministically without a database
server. A full end-to-end integration test runs against a real PostgreSQL only
when VERIFLOW_TEST_PG_URL is set AND psycopg is installed — otherwise skipped.
"""
import importlib
import os

import pytest

import storage
from storage import POSTGRES, SQLITE, Conn


# ── Placeholder & DDL translation ─────────────────────────────────────────
def test_positional_placeholder_translation():
    assert storage._to_pg("SELECT * FROM t WHERE a = ? AND b = ?") == \
        "SELECT * FROM t WHERE a = %s AND b = %s"


def test_named_placeholder_translation():
    assert storage._to_pg("UPDATE t SET x = :x WHERE id = :id") == \
        "UPDATE t SET x = %(x)s WHERE id = %(id)s"


def test_decl_for_maps_real_on_postgres():
    assert storage.decl_for("REAL NOT NULL DEFAULT 0", POSTGRES) == "DOUBLE PRECISION NOT NULL DEFAULT 0"
    assert storage.decl_for("REAL NOT NULL DEFAULT 0", SQLITE) == "REAL NOT NULL DEFAULT 0"
    assert storage.decl_for("TEXT", POSTGRES) == "TEXT"


def test_schema_statements_postgres_dialect():
    import db

    stmts = storage.statements(db._SCHEMA, POSTGRES)
    invoices = next(s for s in stmts if "CREATE TABLE IF NOT EXISTS invoices" in s)
    # Identity PK + DOUBLE PRECISION money columns; no SQLite-isms left.
    assert "GENERATED ALWAYS AS IDENTITY PRIMARY KEY" in invoices
    assert "DOUBLE PRECISION" in invoices
    assert "AUTOINCREMENT" not in invoices
    assert "REAL" not in invoices
    # Seed INSERTs are not part of the DDL script.
    assert all("INSERT" not in s for s in stmts)


def test_schema_statements_sqlite_is_passthrough():
    import db

    stmts = storage.statements(db._SCHEMA, SQLITE)
    invoices = next(s for s in stmts if "CREATE TABLE IF NOT EXISTS invoices" in s)
    assert "AUTOINCREMENT" in invoices
    assert "DOUBLE PRECISION" not in invoices


# ── Conn adapter behavior (with lightweight fakes) ────────────────────────
class _FakeCursor:
    def __init__(self, row=None, rowcount=0):
        self._row = row
        self.rowcount = rowcount

    def fetchone(self):
        return self._row


class _FakeRaw:
    def __init__(self, row=None):
        self.calls = []
        self._row = row

    def execute(self, sql, params=None):
        self.calls.append((sql, params))
        return _FakeCursor(self._row)


def test_conn_execute_translates_on_postgres():
    raw = _FakeRaw()
    Conn(raw, POSTGRES, ()).execute("SELECT * FROM t WHERE a = ?", (1,))
    assert raw.calls[0][0] == "SELECT * FROM t WHERE a = %s"


def test_conn_execute_passthrough_on_sqlite():
    raw = _FakeRaw()
    Conn(raw, SQLITE, ()).execute("SELECT * FROM t WHERE a = ?", (1,))
    assert raw.calls[0][0] == "SELECT * FROM t WHERE a = ?"


def test_insert_and_id_uses_returning_on_postgres():
    raw = _FakeRaw(row={"id": 42})
    rid = Conn(raw, POSTGRES, ()).insert_and_id("INSERT INTO t (a) VALUES (?)", (1,))
    assert rid == 42
    assert raw.calls[0][0] == "INSERT INTO t (a) VALUES (%s) RETURNING id"


def test_insert_ignore_sql_per_dialect():
    pg = _FakeRaw()
    Conn(pg, POSTGRES, ()).insert_ignore("counters", {"name": "x", "value": 0})
    assert pg.calls[0][0] == "INSERT INTO counters (name, value) VALUES (%s, %s) ON CONFLICT DO NOTHING"
    assert pg.calls[0][1] == ("x", 0)

    lite = _FakeRaw()
    Conn(lite, SQLITE, ()).insert_ignore("counters", {"name": "x", "value": 0})
    assert lite.calls[0][0] == "INSERT OR IGNORE INTO counters (name, value) VALUES (?, ?)"


def test_commit_is_noop_on_postgres():
    class _Raw:
        committed = False

        def commit(self):
            self.__class__.committed = True

    raw = _Raw()
    Conn(raw, POSTGRES, ()).commit()
    assert raw.committed is False  # autocommit → no explicit commit
    Conn(raw, SQLITE, ()).commit()
    assert raw.committed is True


def test_sqlite_connect_and_insert_and_id_roundtrip():
    conn = storage.connect(":memory:", None)
    conn.execute("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)")
    rid = conn.insert_and_id("INSERT INTO t (v) VALUES (?)", ("hello",))
    assert rid == 1
    row = conn.execute("SELECT v FROM t WHERE id = ?", (rid,)).fetchone()
    assert row["v"] == "hello"
    conn.close()


# ── Opt-in: full suite against a real PostgreSQL ──────────────────────────
_PG_URL = os.environ.get("VERIFLOW_TEST_PG_URL")


@pytest.mark.skipif(not _PG_URL, reason="set VERIFLOW_TEST_PG_URL to run live Postgres tests")
def test_postgres_integration():
    pytest.importorskip("psycopg")
    from ai_agent import MultiAgentVeriFlowEngine
    from db import Database

    db = Database(url=_PG_URL)
    assert db.dialect == "postgres"
    engine = MultiAgentVeriFlowEngine(db=db)

    # Duplicate detection across the real registry.
    r1 = engine.evaluate_invoice("PG0001", "INV-PG-1", 25000.0, "Acme", 30, issuer="pg@x.com")
    assert r1["success"] is True
    r2 = engine.evaluate_invoice("PG0001", "INV-PG-1", 25000.0, "Acme", 30, issuer="pg@x.com")
    assert r2["success"] is False

    # Economic loop + time-weighted payout.
    db.add_deposit("lp-pg@x.com", 100000.0)
    h = r1["invoice_hash"][2:]
    engine.fund_invoice(h, issuer="pg@x.com")
    rep = engine.repay_invoice(h, issuer="pg@x.com")
    assert rep["interest_usd"] > 0
    pos = db.investor_position("lp-pg@x.com")
    assert pos["accrued_yield"] > 0

    # Unique-constraint path returns None rather than raising.
    uid = db.create_user("dupe-pg@x.com", "A", "h", "s", "investor")
    assert uid is not None
    assert db.create_user("dupe-pg@x.com", "A", "h", "s", "investor") is None

    # Identity PK / listings.
    db.update_invoice(h, {"status": "Funded", "locked": 0})
    lid = db.create_listing(h, "pg@x.com", 24000.0)
    assert isinstance(lid, int) and lid > 0
    db.close()
