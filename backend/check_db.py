"""
Database connectivity + schema verifier.

Usage:
    python check_db.py                 # uses VERIFLOW_DATABASE_URL / .env, else SQLite
    python check_db.py --url postgresql://user:pass@host:5432/veriflow

Connects, creates/verifies the schema, runs a read, and prints the dialect and
per-table row counts. Exit code 0 on success, 1 on failure. Safe to run against
a fresh managed Postgres — it only creates tables and seed rows (idempotent).
"""
from __future__ import annotations

import argparse
import sys

from envfile import load_env

_TABLES = [
    "invoices", "users", "deposits", "payouts", "notifications",
    "email_tokens", "listings", "validators", "counters", "pool_floats",
]


def main() -> int:
    load_env()
    parser = argparse.ArgumentParser(description="Verify VeriFlow DB connectivity + schema.")
    parser.add_argument("--url", help="PostgreSQL connection URL (overrides env).")
    args = parser.parse_args()

    try:
        from db import Database
    except Exception as e:  # pragma: no cover
        print(f"FAILED to import db layer: {e}")
        return 1

    try:
        db = Database(url=args.url) if args.url else Database()
    except ModuleNotFoundError as e:
        if "psycopg" in str(e):
            print("FAILED: PostgreSQL selected but the driver is missing.")
            print('  Fix: pip install "psycopg[binary]>=3.1"')
            return 1
        print(f"FAILED to initialize database: {e}")
        return 1
    except Exception as e:
        print(f"FAILED to connect / create schema: {e}")
        print("  Check the URL, credentials, network, and SSL mode (managed PG usually needs sslmode=require).")
        return 1

    print(f"Connected. dialect = {db.dialect}")
    try:
        db.stats()  # exercises a real read
        print("Schema OK, read query succeeded.")
        print("Row counts:")
        for t in _TABLES:
            try:
                n = db._conn.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"]
                print(f"  {t:<14} {n}")
            except Exception as e:  # pragma: no cover
                print(f"  {t:<14} ERROR: {e}")
    finally:
        db.close()
    print("\nOK — database is ready. Set VERIFLOW_DATABASE_URL (or .env) and start the server.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
