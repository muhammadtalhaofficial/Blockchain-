"""
Vercel serverless entry point.

Vercel runs each incoming request through the ASGI ``app`` exported here. The
backend code lives one directory up (``backend/main.py`` and its modules), so we
add that directory to the import path before importing the app.

Because serverless functions have NO persistent disk, this deployment must run on
Postgres — set ``VERIFLOW_DATABASE_URL`` (a Neon connection string) in the Vercel
project's Environment Variables. SQLite would reset on every invocation.
"""
import os
import sys

# Make `main` and its sibling modules importable from this nested file.
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from main import app  # noqa: E402  (path setup must run first)

# `app` is the ASGI application Vercel serves.
