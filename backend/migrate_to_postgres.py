"""
Copy VeriFlow data from a SQLite file into another database (PostgreSQL in
production, or another SQLite file for testing).

Usage:
    python migrate_to_postgres.py                       # veriflow.db -> $VERIFLOW_DATABASE_URL
    python migrate_to_postgres.py --from veriflow.db --to postgresql://user:pass@host/db

The target schema is created automatically (idempotent). Rows are copied without
their integer `id` so the target assigns fresh identity values — nothing in the
schema references those ids across tables (relations use invoice_hash / email /
node_id), so this is safe. Re-running is idempotent: rows that violate a unique
key (invoice_hash, email, token, node_id) are skipped, not duplicated.
"""
from __future__ import annotations

import argparse
import sys
from typing import Optional

import storage
from envfile import load_env

# Tables copied by plain row insert (idempotent via insert_ignore).
_DATA_TABLES = [
    "invoices", "users", "deposits", "payouts",
    "notifications", "email_tokens", "listings", "validators",
]
# Singleton tables seeded by Database(): copy by upserting their value.
_SEED_TABLES = ["counters", "pool_floats"]


def _source_columns(src: storage.Conn, table: str) -> list[str]:
    rows = src.execute(f"PRAGMA table_info({table})").fetchall()
    return [r["name"] for r in rows if r["name"] != "id"]


def copy_all(
    source_path: str,
    *,
    target_url: Optional[str] = None,
    target_path: Optional[str] = None,
) -> dict[str, int]:
    """Copy all rows from the SQLite source into the target DB. Returns per-table counts."""
    from db import Database

    src = storage.connect(source_path, None)
    target = Database(url=target_url) if target_url else Database(path=target_path or ":memory:")
    tconn = target._conn
    summary: dict[str, int] = {}

    try:
        for table in _DATA_TABLES:
            cols = _source_columns(src, table)
            col_list = ", ".join(cols)
            rows = src.execute(f"SELECT {col_list} FROM {table}").fetchall()
            count = 0
            for row in rows:
                tconn.insert_ignore(table, {c: row[c] for c in cols})
                count += 1
            tconn.commit()
            summary[table] = count

        # Seed tables: ensure the row exists, then set its real value.
        for table in _SEED_TABLES:
            rows = src.execute(f"SELECT name, value FROM {table}").fetchall()
            count = 0
            for row in rows:
                tconn.insert_ignore(table, {"name": row["name"], "value": row["value"]})
                tconn.execute(
                    f"UPDATE {table} SET value = ? WHERE name = ?", (row["value"], row["name"])
                )
                count += 1
            tconn.commit()
            summary[table] = count
    finally:
        src.close()
        target.close()
    return summary


def main() -> int:
    load_env()
    parser = argparse.ArgumentParser(description="Copy VeriFlow SQLite data into PostgreSQL.")
    parser.add_argument("--from", dest="source", default="veriflow.db", help="Source SQLite file.")
    parser.add_argument("--to", dest="target", help="Target PostgreSQL URL (default: env DATABASE_URL).")
    args = parser.parse_args()

    import os

    target_url = args.target or os.environ.get("VERIFLOW_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not target_url:
        print("No target set. Pass --to <url> or set VERIFLOW_DATABASE_URL.")
        return 1

    try:
        summary = copy_all(args.source, target_url=target_url)
    except ModuleNotFoundError as e:
        if "psycopg" in str(e):
            print('FAILED: PostgreSQL driver missing. Fix: pip install "psycopg[binary]>=3.1"')
            return 1
        raise
    except Exception as e:
        print(f"Migration FAILED: {e}")
        return 1

    total = sum(summary.values())
    print("Copied rows:")
    for table, n in summary.items():
        print(f"  {table:<14} {n}")
    print(f"\nDone. {total} rows copied into the target database.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
