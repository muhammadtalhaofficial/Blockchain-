"""
SMTP configuration verifier.

Usage:
    python check_email.py --to you@example.com

Loads backend/.env, checks the SMTP settings, sends one test email, and reports
success or the exact failure. Exit code 0 on success, 1 on failure. No secrets
are printed.
"""
from __future__ import annotations

import argparse
import sys

from envfile import load_env


def main() -> int:
    load_env()
    parser = argparse.ArgumentParser(description="Send a test email to verify SMTP setup.")
    parser.add_argument("--to", required=True, help="Recipient address for the test email.")
    args = parser.parse_args()

    import email_service

    if not email_service.is_configured():
        print("SMTP is NOT configured. Set VERIFLOW_SMTP_HOST and VERIFLOW_SMTP_FROM "
              "(and USER/PASSWORD) in backend/.env.")
        return 1

    try:
        ok = email_service.send_email(
            args.to,
            "VeriFlow SMTP test",
            "This is a test email from VeriFlow. If you received it, SMTP is configured correctly.",
        )
    except Exception as e:
        print(f"FAILED to send: {type(e).__name__}: {e}")
        print("  Common causes: wrong app password, 2FA not enabled, wrong host/port, or TLS mode.")
        return 1

    if ok:
        print(f"OK — test email sent to {args.to}. Check the inbox (and spam).")
        return 0
    print("SMTP reported not-configured at send time. Check backend/.env.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
