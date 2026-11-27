"""
VeriFlow runtime configuration (env-driven, stdlib only).

All production-sensitive knobs are read from environment variables so the same
code runs locally and in production without edits. `Settings.validate()` fails
fast at startup when the deployment is misconfigured (e.g. a default signing
secret in production).
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field

DEFAULT_SECRET = "veriflow-dev-secret-change-me"

# Origins allowed by default in development (the Next.js dev server).
_DEV_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]


def _split(value: str) -> list[str]:
    return [v.strip() for v in value.split(",") if v.strip()]


@dataclass(frozen=True)
class Settings:
    env: str = field(default_factory=lambda: os.environ.get("VERIFLOW_ENV", "development").lower())
    secret: str = field(default_factory=lambda: os.environ.get("VERIFLOW_SECRET", DEFAULT_SECRET))
    database_url: str = field(
        default_factory=lambda: os.environ.get("VERIFLOW_DATABASE_URL")
        or os.environ.get("DATABASE_URL", "")
    )
    origins: list[str] = field(
        default_factory=lambda: _split(os.environ.get("VERIFLOW_ORIGINS", "")) or list(_DEV_ORIGINS)
    )
    # Rate limiting (per client IP, sliding window).
    rate_limit_window: int = field(
        default_factory=lambda: int(os.environ.get("VERIFLOW_RATE_WINDOW", "60"))
    )
    rate_limit_max: int = field(
        default_factory=lambda: int(os.environ.get("VERIFLOW_RATE_MAX", "120"))
    )
    # Stricter budget for auth endpoints (brute-force protection).
    auth_rate_limit_max: int = field(
        default_factory=lambda: int(os.environ.get("VERIFLOW_AUTH_RATE_MAX", "10"))
    )
    max_upload_bytes: int = field(
        default_factory=lambda: int(os.environ.get("VERIFLOW_MAX_UPLOAD", str(8 * 1024 * 1024)))
    )
    max_body_bytes: int = field(
        default_factory=lambda: int(os.environ.get("VERIFLOW_MAX_BODY", str(1 * 1024 * 1024)))
    )

    @property
    def is_production(self) -> bool:
        return self.env in ("production", "prod")

    @property
    def uses_postgres(self) -> bool:
        return bool(self.database_url)

    @property
    def uses_default_secret(self) -> bool:
        return self.secret == DEFAULT_SECRET

    @property
    def allow_all_origins(self) -> bool:
        return "*" in self.origins

    def validate(self) -> list[str]:
        """Return a list of fatal misconfigurations (empty = OK)."""
        problems: list[str] = []
        if self.is_production:
            if self.uses_default_secret:
                problems.append(
                    "VERIFLOW_SECRET is still the default value — set a strong random secret in production."
                )
            if self.allow_all_origins:
                problems.append(
                    "CORS is wide open ('*') — set VERIFLOW_ORIGINS to an explicit allowlist in production."
                )
            if not os.environ.get("VERIFLOW_ORIGINS"):
                problems.append(
                    "VERIFLOW_ORIGINS is unset — production must declare its allowed web origins."
                )
        return problems


def load_settings() -> Settings:
    return Settings()
