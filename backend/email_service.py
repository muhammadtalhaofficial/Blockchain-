"""
Transactional email delivery (stdlib smtplib).

Verification / reset / alert emails are actually sent over SMTP. Callers treat a
missing configuration as an error (EMAIL_NOT_CONFIGURED) rather than falling back
to showing the code in-app, and a real send failure raises EmailSendError so it
can be surfaced to the user. Nothing here ever logs secrets.

Env:
  VERIFLOW_SMTP_HOST, VERIFLOW_SMTP_PORT (default 587)
  VERIFLOW_SMTP_USER, VERIFLOW_SMTP_PASSWORD
  VERIFLOW_SMTP_FROM (default: VERIFLOW_SMTP_USER)
  VERIFLOW_SMTP_TLS  (default "starttls"; "ssl" | "none")
  VERIFLOW_APP_URL   (base URL used to build action links)
"""
from __future__ import annotations

import logging
import os
import smtplib
import ssl
from email.message import EmailMessage
from typing import Optional


class EmailSendError(Exception):
    """Raised when SMTP is configured but the message could not be delivered."""


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


def is_configured() -> bool:
    return bool(_env("VERIFLOW_SMTP_HOST") and _env("VERIFLOW_SMTP_FROM", _env("VERIFLOW_SMTP_USER")))


def app_url() -> str:
    return _env("VERIFLOW_APP_URL", "http://localhost:3000").rstrip("/")


def send_email(to: str, subject: str, body: str) -> bool:
    """Send a plaintext email. Returns True on success, False if not configured."""
    if not is_configured():
        return False
    host = _env("VERIFLOW_SMTP_HOST")
    port = int(_env("VERIFLOW_SMTP_PORT", "587"))
    user = _env("VERIFLOW_SMTP_USER")
    password = _env("VERIFLOW_SMTP_PASSWORD")
    sender = _env("VERIFLOW_SMTP_FROM", user)
    mode = _env("VERIFLOW_SMTP_TLS", "starttls").lower()

    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    context = ssl.create_default_context()
    if mode == "ssl":
        with smtplib.SMTP_SSL(host, port, context=context, timeout=15) as s:
            if user:
                s.login(user, password)
            s.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as s:
            if mode == "starttls":
                s.starttls(context=context)
            if user:
                s.login(user, password)
            s.send_message(msg)
    return True


# ── Message templates ──────────────────────────────────────────────────────
def _deliver(to: str, subject: str, body: str) -> bool:
    """Deliver a message. Returns False only when SMTP is NOT configured.
    Raises EmailSendError when it is configured but delivery failed — the caller
    surfaces that to the user instead of silently leaking the code in-app."""
    if not is_configured():
        return False
    try:
        return send_email(to, subject, body)
    except Exception as e:  # pragma: no cover - network dependent
        logging.getLogger("veriflow").warning("Email send failed to %s: %s", to, type(e).__name__)
        raise EmailSendError(str(e)) from e


def send_verification(to: str, token: str) -> bool:
    link = f"{app_url()}/?verify={token}"
    return _deliver(
        to,
        "Verify your VeriFlow account",
        f"Welcome to VeriFlow.\n\nYour verification code is:\n\n    {token}\n\n"
        f"Or open this link to verify:\n{link}\n\nIf you didn't create an account, ignore this email.",
    )


def send_password_reset(to: str, token: str) -> bool:
    link = f"{app_url()}/?reset={token}"
    return _deliver(
        to,
        "Reset your VeriFlow password",
        f"A password reset was requested for your VeriFlow account.\n\n"
        f"Your reset code is:\n\n    {token}\n\nOr open:\n{link}\n\n"
        f"If you didn't request this, you can safely ignore this email.",
    )
