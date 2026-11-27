"""
Storage dialect layer for VeriFlow.

Lets db.py target either SQLite (default, zero-dependency) or PostgreSQL
(production, via `DATABASE_URL`/`VERIFLOW_DATABASE_URL`) without changing any
query bodies. The SQLite path is a pass-through: identical SQL, identical
behavior. Only the PostgreSQL path rewrites placeholders and dialect-specific
syntax.

PostgreSQL connections run in autocommit mode: statements are individually
durable, a failed INSERT (e.g. a duplicate) never poisons later statements, and
there is no idle-in-transaction. The few multi-statement sequences in db.py are
already serialized by a process-wide lock.
"""
from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

_NAMED = re.compile(r":(\w+)")
_REAL = re.compile(r"\bREAL\b")
_AUTO_PK = "INTEGER PRIMARY KEY AUTOINCREMENT"


@dataclass(frozen=True)
class Dialect:
    name: str
    pk: str          # primary-key column declaration
    real: str        # floating-point column type


SQLITE = Dialect("sqlite", _AUTO_PK, "REAL")
POSTGRES = Dialect("postgres", "BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY", "DOUBLE PRECISION")


def _to_pg(sql: str) -> str:
    """Translate the project's SQLite SQL into psycopg's paramstyle."""
    sql = sql.replace("?", "%s")           # positional
    sql = _NAMED.sub(r"%(\1)s", sql)       # :name -> %(name)s
    return sql


def decl_for(decl: str, dialect: Dialect) -> str:
    """Translate a column declaration (used by ALTER TABLE migrations)."""
    if dialect.name == "postgres":
        return _REAL.sub(dialect.real, decl)
    return decl


def statements(schema_sql: str, dialect: Dialect) -> list[str]:
    """Split a CREATE-only schema script into per-statement DDL for a dialect."""
    lines = [ln for ln in schema_sql.splitlines() if not ln.strip().startswith("--")]
    body = "\n".join(lines)
    stmts = [s.strip() for s in body.split(";") if s.strip()]
    if dialect.name != "postgres":
        return stmts
    out = []
    for s in stmts:
        s = s.replace(_AUTO_PK, dialect.pk)
        s = _REAL.sub(dialect.real, s)
        out.append(s)
    return out


class Conn:
    """Thin connection adapter exposing a uniform API over sqlite3 / psycopg."""

    def __init__(self, raw: Any, dialect: Dialect, integrity_errors: tuple) -> None:
        self._raw = raw
        self.dialect = dialect
        self.integrity_errors = integrity_errors

    @property
    def is_pg(self) -> bool:
        return self.dialect.name == "postgres"

    def execute(self, sql: str, params: Any = None):
        if self.is_pg:
            sql = _to_pg(sql)
        if params is None:
            return self._raw.execute(sql)
        return self._raw.execute(sql, params)

    def insert_and_id(self, sql: str, params: Any) -> int:
        """Run an INSERT and return the new row's integer id."""
        if self.is_pg:
            cur = self._raw.execute(_to_pg(sql) + " RETURNING id", params)
            return int(cur.fetchone()["id"])
        cur = self._raw.execute(sql, params)
        return int(cur.lastrowid)

    def insert_ignore(self, table: str, data: dict) -> None:
        """Insert a row, ignoring a unique/primary-key conflict."""
        cols = ", ".join(data)
        values = tuple(data.values())
        if self.is_pg:
            ph = ", ".join(["%s"] * len(data))
            sql = f"INSERT INTO {table} ({cols}) VALUES ({ph}) ON CONFLICT DO NOTHING"
        else:
            ph = ", ".join(["?"] * len(data))
            sql = f"INSERT OR IGNORE INTO {table} ({cols}) VALUES ({ph})"
        self._raw.execute(sql, values)

    def commit(self) -> None:
        # PostgreSQL runs autocommit; commit is implicit per statement.
        if not self.is_pg:
            self._raw.commit()

    def close(self) -> None:
        self._raw.close()


def existing_columns(conn: Conn, table: str) -> set[str]:
    if conn.is_pg:
        rows = conn.execute(
            "SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?",
            (table,),
        ).fetchall()
        return {r["name"] for r in rows}
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()  # table is a trusted literal
    return {r["name"] for r in rows}


def connect(sqlite_path: str, pg_url: Optional[str]) -> Conn:
    """Open a connection to Postgres when `pg_url` is set, else SQLite."""
    if pg_url:
        import psycopg  # imported lazily so SQLite installs need no driver
        from psycopg.rows import dict_row

        raw = psycopg.connect(pg_url, autocommit=True, row_factory=dict_row)
        return Conn(raw, POSTGRES, (psycopg.errors.UniqueViolation,))

    raw = sqlite3.connect(sqlite_path, check_same_thread=False)
    raw.row_factory = sqlite3.Row
    return Conn(raw, SQLITE, (sqlite3.IntegrityError,))
