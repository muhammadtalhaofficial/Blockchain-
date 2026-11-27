"""
VeriFlow persistence.

Stores the fraud registry (survives restarts), invoice lifecycle (register →
fund → repay → settle), time-weighted investor yield + real payouts, user
accounts with email-verification / 2FA, in-app notifications, the invoice-token
secondary market (with X-Chain lockup rules), and the P-Chain validator subnet.

Backed by SQLite by default (zero dependencies) or PostgreSQL in production via
`DATABASE_URL` / `VERIFLOW_DATABASE_URL` — see storage.py. The same query bodies
run on both; a single connection is shared across request threads under a lock.
"""
from __future__ import annotations

import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Optional

import storage

DEFAULT_DB_PATH = os.environ.get(
    "VERIFLOW_DB",
    str(Path(__file__).resolve().parent / "veriflow.db"),
)

# Set when running against PostgreSQL instead of a local SQLite file.
DATABASE_URL = os.environ.get("VERIFLOW_DATABASE_URL") or os.environ.get("DATABASE_URL")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS invoices (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_hash    TEXT UNIQUE NOT NULL,
    masked_tax_id   TEXT,
    invoice_number  TEXT,
    amount          REAL NOT NULL,
    client_name     TEXT,
    credit_grade    TEXT,
    credit_points   INTEGER,
    recommended_apy REAL,
    max_ltv         REAL,
    commitment      TEXT,
    issuer          TEXT,
    status          TEXT NOT NULL DEFAULT 'Registered',
    funded_amount   REAL NOT NULL DEFAULT 0,
    funded_at       REAL,
    repaid_at       REAL,
    x_asset_id      TEXT,
    created_at      REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_hash ON invoices(invoice_hash);

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT UNIQUE NOT NULL,
    name          TEXT,
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'business',
    created_at    REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
    name  TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);

-- Investor liquidity ledger (positive = deposit, negative = withdrawal).
CREATE TABLE IF NOT EXISTS deposits (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    investor   TEXT NOT NULL,
    amount     REAL NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deposits_investor ON deposits(investor);

-- Pool-level running totals (e.g. last yield-distribution timestamp).
CREATE TABLE IF NOT EXISTS pool_floats (
    name  TEXT PRIMARY KEY,
    value REAL NOT NULL
);

-- Per-investor yield ledger: kind='yield' credits accrual, kind='claim' debits
-- it as a real disbursement (payout to the investor's wallet/account).
CREATE TABLE IF NOT EXISTS payouts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    investor   TEXT NOT NULL,
    amount     REAL NOT NULL,
    kind       TEXT NOT NULL,
    ref        TEXT,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payouts_investor ON payouts(investor);

-- In-app notifications.
CREATE TABLE IF NOT EXISTS notifications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT NOT NULL,
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT,
    read       INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_email);

-- One-time email tokens (purpose='verify' | 'reset').
CREATE TABLE IF NOT EXISTS email_tokens (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    email      TEXT NOT NULL,
    token      TEXT UNIQUE NOT NULL,
    purpose    TEXT NOT NULL,
    expires_at REAL NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
);

-- Invoice-token secondary market.
CREATE TABLE IF NOT EXISTS listings (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_hash TEXT NOT NULL,
    seller       TEXT NOT NULL,
    price        REAL NOT NULL,
    status       TEXT NOT NULL DEFAULT 'Open',
    buyer        TEXT,
    created_at   REAL NOT NULL,
    sold_at      REAL
);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);

-- Buy-side orders (bids) on invoice tokens — gives the market real depth.
CREATE TABLE IF NOT EXISTS bids (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_hash TEXT NOT NULL,
    bidder       TEXT NOT NULL,
    price        REAL NOT NULL,
    status       TEXT NOT NULL DEFAULT 'Open',
    created_at   REAL NOT NULL,
    filled_at    REAL
);
CREATE INDEX IF NOT EXISTS idx_bids_hash ON bids(invoice_hash, status);

-- Hashed 2FA recovery / backup codes (one-time use).
CREATE TABLE IF NOT EXISTS recovery_codes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    email      TEXT NOT NULL,
    code_hash  TEXT NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recovery_email ON recovery_codes(email);

-- P-Chain validator subnet.
CREATE TABLE IF NOT EXISTS validators (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    node_id    TEXT UNIQUE NOT NULL,
    name       TEXT NOT NULL,
    operator   TEXT,
    stake      REAL NOT NULL,
    ai_score   REAL NOT NULL DEFAULT 0,
    uptime     REAL NOT NULL DEFAULT 100,
    status     TEXT NOT NULL DEFAULT 'Validating',
    created_at REAL NOT NULL
);
"""

# Columns added after v1 — ensures older databases get upgraded in place.
_INVOICE_MIGRATIONS = {
    "issuer": "TEXT",
    "status": "TEXT NOT NULL DEFAULT 'Registered'",
    "funded_amount": "REAL NOT NULL DEFAULT 0",
    "funded_at": "REAL",
    "repaid_at": "REAL",
    "x_asset_id": "TEXT",
    "interest_paid": "REAL NOT NULL DEFAULT 0",
    "token_holder": "TEXT",
    "locked": "INTEGER NOT NULL DEFAULT 1",
}

_USER_MIGRATIONS = {
    "email_verified": "INTEGER NOT NULL DEFAULT 0",
    "totp_secret": "TEXT",
    "totp_enabled": "INTEGER NOT NULL DEFAULT 0",
    "suspended": "INTEGER NOT NULL DEFAULT 0",
}

# Idempotent seed rows (singleton counters/floats), inserted with conflict-ignore.
_SEEDS = [
    ("counters", {"name": "duplicates_blocked", "value": 0}),
    ("pool_floats", {"name": "yield", "value": 0}),
    ("pool_floats", {"name": "last_dist", "value": 0}),
]


class Database:
    def __init__(self, path: str = DEFAULT_DB_PATH, url: Optional[str] = None) -> None:
        self.path = path
        self._lock = threading.Lock()
        # Dialect selection:
        #  - explicit `url`                     → PostgreSQL
        #  - default path + DATABASE_URL in env → PostgreSQL
        #  - explicit non-default path (tests)  → local SQLite (ignores env)
        if url:
            pg_url: Optional[str] = url
        elif path == DEFAULT_DB_PATH:
            pg_url = DATABASE_URL
        else:
            pg_url = None
        self._conn = storage.connect(path, pg_url)
        self.dialect = self._conn.dialect.name
        with self._lock:
            if not self._conn.is_pg:
                # SQLite concurrency + durability hardening.
                if path != ":memory:":
                    self._conn.execute("PRAGMA journal_mode=WAL")
                self._conn.execute("PRAGMA busy_timeout=5000")
                self._conn.execute("PRAGMA synchronous=NORMAL")
                self._conn.execute("PRAGMA foreign_keys=ON")
            for stmt in storage.statements(_SCHEMA, self._conn.dialect):
                self._conn.execute(stmt)
            self._migrate()
            # Indexes on migrated columns are created only after the columns exist.
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_invoices_issuer ON invoices(issuer)")
            for table, data in _SEEDS:
                self._conn.insert_ignore(table, data)
            self._conn.commit()

    def _migrate(self) -> None:
        d = self._conn.dialect
        inv_cols = storage.existing_columns(self._conn, "invoices")
        for col, decl in _INVOICE_MIGRATIONS.items():
            if col not in inv_cols:
                self._conn.execute(f"ALTER TABLE invoices ADD COLUMN {col} {storage.decl_for(decl, d)}")
        user_cols = storage.existing_columns(self._conn, "users")
        for col, decl in _USER_MIGRATIONS.items():
            if col not in user_cols:
                self._conn.execute(f"ALTER TABLE users ADD COLUMN {col} {storage.decl_for(decl, d)}")

    # ── Invoices ──────────────────────────────────────────────────────────
    def hash_exists(self, invoice_hash: str) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT 1 FROM invoices WHERE invoice_hash = ? LIMIT 1", (invoice_hash,)
            ).fetchone()
            return row is not None

    def add_invoice(self, record: dict[str, Any]) -> bool:
        payload = {
            "masked_tax_id": None, "invoice_number": None, "client_name": None,
            "credit_grade": None, "credit_points": None, "recommended_apy": None,
            "max_ltv": None, "commitment": None, "issuer": None, "status": "Registered",
            **record,
        }
        with self._lock:
            try:
                self._conn.execute(
                    """
                    INSERT INTO invoices (
                        invoice_hash, masked_tax_id, invoice_number, amount, client_name,
                        credit_grade, credit_points, recommended_apy, max_ltv, commitment,
                        issuer, status, token_holder, created_at
                    ) VALUES (
                        :invoice_hash, :masked_tax_id, :invoice_number, :amount, :client_name,
                        :credit_grade, :credit_points, :recommended_apy, :max_ltv, :commitment,
                        :issuer, :status, :issuer, :created_at
                    )
                    """,
                    {"created_at": time.time(), **payload},
                )
                self._conn.commit()
                return True
            except self._conn.integrity_errors:
                return False

    def get_invoice(self, invoice_hash: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM invoices WHERE invoice_hash = ?", (invoice_hash,)
            ).fetchone()
            return dict(row) if row else None

    def list_invoices(self, issuer: Optional[str] = None, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            if issuer:
                rows = self._conn.execute(
                    "SELECT * FROM invoices WHERE issuer = ? OR token_holder = ? "
                    "ORDER BY created_at DESC LIMIT ?",
                    (issuer, issuer, limit),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM invoices ORDER BY created_at DESC LIMIT ?", (limit,)
                ).fetchall()
            return [dict(r) for r in rows]

    def update_invoice(self, invoice_hash: str, fields: dict[str, Any]) -> bool:
        allowed = {
            "status", "funded_amount", "funded_at", "repaid_at", "x_asset_id",
            "issuer", "token_holder", "locked",
        }
        sets = {k: v for k, v in fields.items() if k in allowed}
        if not sets:
            return False
        assignments = ", ".join(f"{k} = :{k}" for k in sets)
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE invoices SET {assignments} WHERE invoice_hash = :hash",
                {"hash": invoice_hash, **sets},
            )
            self._conn.commit()
            return cur.rowcount > 0

    def increment_blocked(self) -> int:
        with self._lock:
            self._conn.execute(
                "UPDATE counters SET value = value + 1 WHERE name = 'duplicates_blocked'"
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT value FROM counters WHERE name = 'duplicates_blocked'"
            ).fetchone()
            return int(row["value"])

    def stats(self) -> dict[str, Any]:
        with self._lock:
            agg = self._conn.execute(
                """
                SELECT COUNT(*) AS registered,
                       COALESCE(SUM(amount), 0) AS financed,
                       COALESCE(AVG(recommended_apy), 0) AS avg_apy,
                       COALESCE(SUM(funded_amount), 0) AS funded
                FROM invoices
                """
            ).fetchone()
            blocked = self._conn.execute(
                "SELECT value FROM counters WHERE name = 'duplicates_blocked'"
            ).fetchone()
        return {
            "total_invoices_registered": int(agg["registered"]),
            "total_liquidity_financed_usd": round(float(agg["financed"]), 2),
            "total_disbursed_usd": round(float(agg["funded"]), 2),
            "average_pool_yield_apy": round(float(agg["avg_apy"]), 2),
            "duplicate_financing_attempts_blocked": int(blocked["value"]),
        }

    def update_invoice_interest(self, invoice_hash: str, interest: float) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE invoices SET interest_paid = ? WHERE invoice_hash = ?", (interest, invoice_hash)
            )
            self._conn.commit()

    # ── Liquidity pool (principal ledger) ─────────────────────────────────
    def add_deposit(self, investor: str, amount: float) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO deposits (investor, amount, created_at) VALUES (?, ?, ?)",
                (investor, amount, time.time()),
            )
            self._conn.commit()

    def investor_deposit(self, investor: str) -> float:
        with self._lock:
            row = self._conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS v FROM deposits WHERE investor = ?", (investor,)
            ).fetchone()
            return round(float(row["v"]), 2)

    def _investor_balances(self) -> dict[str, float]:
        """Net principal balance per investor (only positive balances count)."""
        rows = self._conn.execute(
            "SELECT investor, COALESCE(SUM(amount), 0) AS v FROM deposits GROUP BY investor"
        ).fetchall()
        return {r["investor"]: float(r["v"]) for r in rows if float(r["v"]) > 0}

    # ── Time-weighted yield distribution + real payouts ───────────────────
    def distribute_yield(self, interest: float, ref: str) -> dict[str, float]:
        """
        Split `interest` across liquidity providers by their TIME-WEIGHTED
        balance since the previous distribution (balance-seconds over the
        window). Each provider's share is credited as a real, claimable payout.
        Returns {investor: credited_amount}.
        """
        if interest <= 0:
            return {}
        now = time.time()
        with self._lock:
            last_dist = self._conn.execute(
                "SELECT value FROM pool_floats WHERE name = 'last_dist'"
            ).fetchone()["value"]
            window_start = float(last_dist)

            # balance-seconds per investor over [window_start, now]:
            # each deposit event of `amount` is active for (now - max(event, start)).
            events = self._conn.execute(
                "SELECT investor, amount, created_at FROM deposits"
            ).fetchall()
            bsec: dict[str, float] = {}
            for e in events:
                active = now - max(float(e["created_at"]), window_start)
                if active <= 0:
                    continue
                bsec[e["investor"]] = bsec.get(e["investor"], 0.0) + float(e["amount"]) * active
            bsec = {k: v for k, v in bsec.items() if v > 0}

            # Fallback for a zero-length window (e.g. deposit + repay in the same
            # instant): weight by current net balance instead.
            if not bsec:
                bsec = {
                    r["investor"]: float(r["v"])
                    for r in self._conn.execute(
                        "SELECT investor, COALESCE(SUM(amount), 0) AS v FROM deposits GROUP BY investor"
                    ).fetchall()
                    if float(r["v"]) > 0
                }

            total = sum(bsec.values())
            credited: dict[str, float] = {}
            if total > 0:
                keys = list(bsec.keys())
                allocated = 0.0
                for i, inv in enumerate(keys):
                    if i == len(keys) - 1:
                        amt = round(interest - allocated, 2)  # last taker absorbs rounding
                    else:
                        amt = round(interest * bsec[inv] / total, 2)
                        allocated += amt
                    if amt != 0:
                        self._conn.execute(
                            "INSERT INTO payouts (investor, amount, kind, ref, created_at) VALUES (?, ?, 'yield', ?, ?)",
                            (inv, amt, ref, now),
                        )
                        credited[inv] = amt

            self._conn.execute("UPDATE pool_floats SET value = value + ? WHERE name = 'yield'", (interest,))
            self._conn.execute("UPDATE pool_floats SET value = ? WHERE name = 'last_dist'", (now,))
            self._conn.commit()
        return credited

    # Back-compat shim: older callers/tests used add_yield() for a single LP.
    def add_yield(self, amount: float) -> None:
        self.distribute_yield(amount, ref="manual")

    def investor_yield(self, investor: str) -> dict[str, float]:
        with self._lock:
            accrued = self._conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS v FROM payouts WHERE investor = ? AND kind = 'yield'",
                (investor,),
            ).fetchone()["v"]
            claimed = self._conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS v FROM payouts WHERE investor = ? AND kind = 'claim'",
                (investor,),
            ).fetchone()["v"]
        accrued = round(float(accrued), 2)
        claimed = round(float(claimed), 2)
        return {"accrued": accrued, "claimed": claimed, "claimable": round(accrued - claimed, 2)}

    def claim_yield(self, investor: str, amount: float) -> dict[str, Any]:
        """Record a real payout (disbursement) of accrued yield to the investor."""
        y = self.investor_yield(investor)
        if amount <= 0 or amount > y["claimable"] + 1e-9:
            return {"success": False, "error": "INSUFFICIENT_YIELD", "claimable": y["claimable"]}
        ref = "0x" + secrets.token_hex(16)  # disbursement reference (sim. settlement tx)
        with self._lock:
            self._conn.execute(
                "INSERT INTO payouts (investor, amount, kind, ref, created_at) VALUES (?, ?, 'claim', ?, ?)",
                (investor, amount, ref, time.time()),
            )
            self._conn.commit()
        return {"success": True, "amount": round(amount, 2), "ref": ref}

    def pool_snapshot(self) -> dict[str, Any]:
        with self._lock:
            deposits = self._conn.execute("SELECT COALESCE(SUM(amount), 0) AS v FROM deposits").fetchone()["v"]
            yield_v = self._conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS v FROM payouts WHERE kind = 'yield'"
            ).fetchone()["v"]
            claimed_v = self._conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS v FROM payouts WHERE kind = 'claim'"
            ).fetchone()["v"]
            outstanding = self._conn.execute(
                "SELECT COALESCE(SUM(funded_amount), 0) AS v FROM invoices WHERE status = 'Funded'"
            ).fetchone()["v"]
            apy = self._conn.execute(
                "SELECT COALESCE(AVG(recommended_apy), 0) AS v FROM invoices WHERE funded_amount > 0"
            ).fetchone()["v"]
        total_deposits = round(float(deposits), 2)
        yield_total = round(float(yield_v), 2)
        claimed = round(float(claimed_v), 2)
        deployed = round(float(outstanding), 2)
        return {
            "total_deposits": total_deposits,
            "yield_total": yield_total,
            "yield_paid_out": claimed,
            "deployed": deployed,
            "available": round(total_deposits + yield_total - claimed - deployed, 2),
            "tvl": round(total_deposits + yield_total - claimed, 2),
            "pool_apy": round(float(apy), 2),
        }

    def investor_position(self, investor: str) -> dict[str, Any]:
        snap = self.pool_snapshot()
        mine = self.investor_deposit(investor)
        y = self.investor_yield(investor)
        share = (mine / snap["total_deposits"]) if snap["total_deposits"] > 0 else 0.0
        return {
            "deposited": mine,
            "share_percent": round(share * 100, 2),
            "accrued_yield": y["claimable"],
            "lifetime_yield": y["accrued"],
            "yield_claimed": y["claimed"],
            "position_value": round(mine + y["claimable"], 2),
        }

    def all_investors(self) -> list[dict[str, Any]]:
        bals = self._investor_balances()
        out = []
        for inv, bal in sorted(bals.items(), key=lambda kv: -kv[1]):
            y = self.investor_yield(inv)
            out.append({"investor": inv, "deposited": round(bal, 2), **y})
        return out

    # ── Notifications ─────────────────────────────────────────────────────
    def add_notification(self, user_email: str, kind: str, title: str, body: str = "") -> None:
        if not user_email:
            return
        with self._lock:
            self._conn.execute(
                "INSERT INTO notifications (user_email, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_email.lower(), kind, title, body, time.time()),
            )
            self._conn.commit()

    def list_notifications(self, user_email: str, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM notifications WHERE user_email = ? ORDER BY created_at DESC LIMIT ?",
                (user_email.lower(), limit),
            ).fetchall()
            return [dict(r) for r in rows]

    def unread_count(self, user_email: str) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COUNT(*) AS v FROM notifications WHERE user_email = ? AND read = 0",
                (user_email.lower(),),
            ).fetchone()
            return int(row["v"])

    def mark_notifications_read(self, user_email: str, notif_id: Optional[int] = None) -> None:
        with self._lock:
            if notif_id is None:
                self._conn.execute(
                    "UPDATE notifications SET read = 1 WHERE user_email = ?", (user_email.lower(),)
                )
            else:
                self._conn.execute(
                    "UPDATE notifications SET read = 1 WHERE user_email = ? AND id = ?",
                    (user_email.lower(), notif_id),
                )
            self._conn.commit()

    # ── Email tokens (verify / reset) ─────────────────────────────────────
    def create_email_token(self, email: str, purpose: str, ttl: int = 3600) -> str:
        token = secrets.token_urlsafe(24)
        now = time.time()
        with self._lock:
            self._conn.execute(
                "INSERT INTO email_tokens (email, token, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                (email.lower(), token, purpose, now + ttl, now),
            )
            self._conn.commit()
        return token

    def consume_email_token(self, token: str, purpose: str) -> Optional[str]:
        """Validate + burn a token; returns the email it was issued for, or None."""
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM email_tokens WHERE token = ? AND purpose = ?", (token, purpose)
            ).fetchone()
            if not row or row["used"] or float(row["expires_at"]) < time.time():
                return None
            self._conn.execute("UPDATE email_tokens SET used = 1 WHERE id = ?", (row["id"],))
            self._conn.commit()
            return row["email"]

    # ── Users ─────────────────────────────────────────────────────────────
    def create_user(self, email: str, name: str, password_hash: str, salt: str, role: str) -> Optional[int]:
        with self._lock:
            try:
                uid = self._conn.insert_and_id(
                    "INSERT INTO users (email, name, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (email.lower(), name, password_hash, salt, role, time.time()),
                )
                self._conn.commit()
                return uid
            except self._conn.integrity_errors:
                return None

    def get_user_by_email(self, email: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM users WHERE email = ?", (email.lower(),)).fetchone()
            return dict(row) if row else None

    def get_user_by_id(self, user_id: int) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return dict(row) if row else None

    def set_user_verified(self, email: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE users SET email_verified = 1 WHERE email = ?", (email.lower(),))
            self._conn.commit()

    def set_user_password(self, email: str, password_hash: str, salt: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET password_hash = ?, salt = ? WHERE email = ?",
                (password_hash, salt, email.lower()),
            )
            self._conn.commit()

    def set_user_totp(self, email: str, secret: Optional[str], enabled: bool) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET totp_secret = ?, totp_enabled = ? WHERE email = ?",
                (secret, 1 if enabled else 0, email.lower()),
            )
            self._conn.commit()

    # ── 2FA recovery codes ────────────────────────────────────────────────
    def set_recovery_codes(self, email: str, code_hashes: list[str]) -> None:
        """Replace all recovery codes for a user with a fresh hashed set."""
        with self._lock:
            self._conn.execute("DELETE FROM recovery_codes WHERE email = ?", (email.lower(),))
            now = time.time()
            for h in code_hashes:
                self._conn.execute(
                    "INSERT INTO recovery_codes (email, code_hash, created_at) VALUES (?, ?, ?)",
                    (email.lower(), h, now),
                )
            self._conn.commit()

    def consume_recovery_code(self, email: str, code_hash: str) -> bool:
        """Mark a matching unused recovery code used. Returns True if one matched."""
        with self._lock:
            row = self._conn.execute(
                "SELECT id FROM recovery_codes WHERE email = ? AND code_hash = ? AND used = 0 LIMIT 1",
                (email.lower(), code_hash),
            ).fetchone()
            if not row:
                return False
            self._conn.execute("UPDATE recovery_codes SET used = 1 WHERE id = ?", (row["id"],))
            self._conn.commit()
            return True

    def recovery_codes_remaining(self, email: str) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COUNT(*) AS n FROM recovery_codes WHERE email = ? AND used = 0",
                (email.lower(),),
            ).fetchone()
            return int(row["n"])

    def clear_recovery_codes(self, email: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM recovery_codes WHERE email = ?", (email.lower(),))
            self._conn.commit()

    def set_user_suspended(self, email: str, suspended: bool) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET suspended = ? WHERE email = ?",
                (1 if suspended else 0, email.lower()),
            )
            self._conn.commit()

    def list_users(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, email, name, role, email_verified, totp_enabled, suspended, created_at "
                "FROM users ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]

    # ── Secondary market (invoice-token listings) ─────────────────────────
    def create_listing(self, invoice_hash: str, seller: str, price: float) -> int:
        with self._lock:
            lid = self._conn.insert_and_id(
                "INSERT INTO listings (invoice_hash, seller, price, created_at) VALUES (?, ?, ?, ?)",
                (invoice_hash, seller, price, time.time()),
            )
            self._conn.commit()
            return lid

    def get_listing(self, listing_id: int) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM listings WHERE id = ?", (listing_id,)).fetchone()
            return dict(row) if row else None

    def open_listing_for(self, invoice_hash: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM listings WHERE invoice_hash = ? AND status = 'Open' ORDER BY created_at DESC LIMIT 1",
                (invoice_hash,),
            ).fetchone()
            return dict(row) if row else None

    def list_market(self, status: str = "Open", limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT l.*, i.invoice_number, i.amount, i.credit_grade, i.recommended_apy,
                       i.status AS invoice_status, i.masked_tax_id
                FROM listings l JOIN invoices i ON i.invoice_hash = l.invoice_hash
                WHERE l.status = ? ORDER BY l.created_at DESC LIMIT ?
                """,
                (status, limit),
            ).fetchall()
            return [dict(r) for r in rows]

    def settle_listing(self, listing_id: int, buyer: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE listings SET status = 'Sold', buyer = ?, sold_at = ? WHERE id = ? AND status = 'Open'",
                (buyer, time.time(), listing_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def cancel_listing(self, listing_id: int, seller: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE listings SET status = 'Cancelled' WHERE id = ? AND seller = ? AND status = 'Open'",
                (listing_id, seller),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def admin_cancel_listing(self, listing_id: int) -> bool:
        """Cancel any open listing regardless of seller (admin override)."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE listings SET status = 'Cancelled' WHERE id = ? AND status = 'Open'",
                (listing_id,),
            )
            self._conn.commit()
            return cur.rowcount > 0

    # ── Bids (order-book depth) ───────────────────────────────────────────
    def create_bid(self, invoice_hash: str, bidder: str, price: float) -> int:
        with self._lock:
            bid_id = self._conn.insert_and_id(
                "INSERT INTO bids (invoice_hash, bidder, price, created_at) VALUES (?, ?, ?, ?)",
                (invoice_hash, bidder, price, time.time()),
            )
            self._conn.commit()
            return bid_id

    def get_bid(self, bid_id: int) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM bids WHERE id = ?", (bid_id,)).fetchone()
            return dict(row) if row else None

    def list_bids(self, invoice_hash: str, status: str = "Open") -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM bids WHERE invoice_hash = ? AND status = ? ORDER BY price DESC, created_at ASC",
                (invoice_hash, status),
            ).fetchall()
            return [dict(r) for r in rows]

    def best_bid(self, invoice_hash: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM bids WHERE invoice_hash = ? AND status = 'Open' "
                "ORDER BY price DESC, created_at ASC LIMIT 1",
                (invoice_hash,),
            ).fetchone()
            return dict(row) if row else None

    def best_ask(self, invoice_hash: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM listings WHERE invoice_hash = ? AND status = 'Open' "
                "ORDER BY price ASC, created_at ASC LIMIT 1",
                (invoice_hash,),
            ).fetchone()
            return dict(row) if row else None

    def fill_bid(self, bid_id: int) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE bids SET status = 'Filled', filled_at = ? WHERE id = ? AND status = 'Open'",
                (time.time(), bid_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def cancel_bid(self, bid_id: int, bidder: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE bids SET status = 'Cancelled' WHERE id = ? AND bidder = ? AND status = 'Open'",
                (bid_id, bidder),
            )
            self._conn.commit()
            return cur.rowcount > 0

    # ── P-Chain validator subnet ──────────────────────────────────────────
    def seed_validators(self, seed: list[dict[str, Any]]) -> None:
        with self._lock:
            have = self._conn.execute("SELECT COUNT(*) AS v FROM validators").fetchone()["v"]
            if have:
                return
            for v in seed:
                self._conn.insert_ignore(
                    "validators",
                    {
                        "node_id": v["node_id"], "name": v["name"], "operator": v.get("operator"),
                        "stake": v["stake"], "ai_score": v.get("ai_score", 0.0),
                        "uptime": v.get("uptime", 100.0), "status": v.get("status", "Validating"),
                        "created_at": time.time(),
                    },
                )
            self._conn.commit()

    def add_validator(self, node_id: str, name: str, operator: str, stake: float, ai_score: float) -> Optional[int]:
        with self._lock:
            try:
                vid = self._conn.insert_and_id(
                    "INSERT INTO validators (node_id, name, operator, stake, ai_score, uptime, status, created_at) "
                    "VALUES (?, ?, ?, ?, ?, 100, 'Validating', ?)",
                    (node_id, name, operator, stake, ai_score, time.time()),
                )
                self._conn.commit()
                return vid
            except self._conn.integrity_errors:
                return None

    def list_validators(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM validators ORDER BY stake DESC"
            ).fetchall()
            return [dict(r) for r in rows]

    def close(self) -> None:
        with self._lock:
            self._conn.close()
