"""
Minimal .env loader (stdlib only — no python-dotenv dependency).

Reads KEY=VALUE lines from a .env file and populates os.environ WITHOUT
overriding variables already set in the real environment. Supports comments
(#), blank lines, `export KEY=VALUE`, and single/double-quoted values.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Optional


def parse_env(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key:
            out[key] = value
    return out


def load_env(path: Optional[str] = None) -> int:
    """Load `.env` (default: next to this file). Returns the number of vars set.

    Existing environment variables take precedence and are never overwritten.
    """
    env_path = Path(path) if path else Path(__file__).resolve().parent / ".env"
    if not env_path.is_file():
        return 0
    applied = 0
    for key, value in parse_env(env_path.read_text(encoding="utf-8")).items():
        if key not in os.environ:
            os.environ[key] = value
            applied += 1
    return applied
