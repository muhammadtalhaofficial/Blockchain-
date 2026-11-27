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
    """Thin connection adapter exposing a uniform API over sqlite3 / psycopg /
    pg8000, with transparent reconnect for dropped Postgres connections.

    Managed Postgres (Neon/Supabase) closes idle connections and suspends the
    compute, so a long-lived connection goes stale. On a connection-level error
    the adapter reopens (via `reopen`) and retries the statement once. This is
    safe because Postgres runs in autocommit mode — there is no open transaction
    to lose. SQLite never drops, so it has no reopen and never retries.
    """

    def __init__(
        self,
        raw: Any,
        dialect: Dialect,
        integrity_errors: tuple,
        reopen=None,
        conn_errors: tuple = (),
    ) -> None:
        self._raw = raw
        self.dialect = dialect
        self.integrity_errors = integrity_errors
        self._reopen = reopen
        self._conn_errors = conn_errors

    @property
    def is_pg(self) -> bool:
        return self.dialect.name == "postgres"

    def _exec(self, sql: str, params: Any = None):
        """Execute already-translated SQL, reconnecting once if the link is dead."""
        try:
            return self._raw.execute(sql) if params is None else self._raw.execute(sql, params)
        except self._conn_errors:
            if self._reopen is None:
                raise
            try:
                self._raw.close()
            except Exception:
                pass
            self._raw = self._reopen()
            return self._raw.execute(sql) if params is None else self._raw.execute(sql, params)

    def execute(self, sql: str, params: Any = None):
        return self._exec(_to_pg(sql) if self.is_pg else sql, params)

    def insert_and_id(self, sql: str, params: Any) -> int:
        """Run an INSERT and return the new row's integer id."""
        if self.is_pg:
            cur = self._exec(_to_pg(sql) + " RETURNING id", params)
            return int(cur.fetchone()["id"])
        cur = self._exec(sql, params)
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
        self._exec(sql, values)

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


# ── Pure-Python PostgreSQL shim (pg8000) ──────────────────────────────────
# Used when psycopg's compiled driver is unavailable (e.g. blocked by an OS
# application-control policy). pg8000 is cursor-based and returns tuples, so
# this shim adapts it to the same `connection.execute(...) -> dict-row cursor`
# surface the rest of storage.py expects.
class _DictCursor:
    def __init__(self, cur):
        self._cur = cur
        self.rowcount = cur.rowcount
        self._cols = [d[0] for d in (cur.description or [])]

    def fetchone(self):
        row = self._cur.fetchone()
        return dict(zip(self._cols, row)) if row is not None else None

    def fetchall(self):
        return [dict(zip(self._cols, r)) for r in self._cur.fetchall()]

    def __iter__(self):
        for r in self._cur:
            yield dict(zip(self._cols, r))


class _Pg8000Connection:
    def __init__(self, raw):
        self._raw = raw

    def execute(self, sql, params=None):
        cur = self._raw.cursor()
        cur.execute(sql, params if params is not None else ())
        return _DictCursor(cur)

    def commit(self):
        pass  # autocommit

    def close(self):
        self._raw.close()


def _pg8000_raw(pg_url: str):
    import ssl
    from urllib.parse import unquote, urlparse

    import pg8000.dbapi as pg

    u = urlparse(pg_url)
    query = dict(
        part.split("=", 1) for part in (u.query.split("&") if u.query else []) if "=" in part
    )
    kwargs: dict[str, Any] = {
        "user": unquote(u.username or ""),
        "password": unquote(u.password or ""),
        "host": u.hostname or "localhost",
        "port": u.port or 5432,
        "database": (u.path or "/").lstrip("/") or "postgres",
    }
    # Managed Postgres (Neon/Supabase/RDS) requires TLS unless explicitly disabled.
    if query.get("sslmode", "require") != "disable":
        kwargs["ssl_context"] = ssl.create_default_context()
    raw = pg.connect(**kwargs)
    raw.autocommit = True
    return _Pg8000Connection(raw)


def _connect_pg8000(pg_url: str) -> Conn:
    import pg8000.dbapi as pg

    # Connection-level errors that warrant a reconnect (NOT IntegrityError, which
    # must propagate so duplicate inserts are handled by the caller).
    conn_errors = (pg.InterfaceError, OSError, ConnectionError)
    return Conn(
        _pg8000_raw(pg_url), POSTGRES, (pg.IntegrityError,),
        reopen=lambda: _pg8000_raw(pg_url), conn_errors=conn_errors,
    )


def connect(sqlite_path: str, pg_url: Optional[str]) -> Conn:
    """Open a connection to Postgres when `pg_url` is set, else SQLite."""
    if pg_url:
        try:
            import psycopg  # preferred driver, imported lazily
            from psycopg.rows import dict_row
        except Exception:
            # psycopg (or its compiled libpq) unavailable → pure-Python fallback.
            return _connect_pg8000(pg_url)

        def _reopen():
            return psycopg.connect(pg_url, autocommit=True, row_factory=dict_row)

        # Reconnect on a dropped link (Neon idle-suspend); UniqueViolation stays
        # an integrity error for the caller, so it is excluded here.
        conn_errors = (psycopg.OperationalError, psycopg.InterfaceError)
        return Conn(
            _reopen(), POSTGRES, (psycopg.errors.UniqueViolation,),
            reopen=_reopen, conn_errors=conn_errors,
        )

    raw = sqlite3.connect(sqlite_path, check_same_thread=False)
    raw.row_factory = sqlite3.Row
    return Conn(raw, SQLITE, (sqlite3.IntegrityError,))
