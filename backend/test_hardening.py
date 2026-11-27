"""
Tests for the production hardening layer: config validation, security headers,
CORS allowlist, request-size limits, rate limiting, and the health probe.
"""
import importlib

import pytest
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

import config
from middleware import BodySizeLimitMiddleware, RateLimitMiddleware, SecurityHeadersMiddleware


# ── Config validation ─────────────────────────────────────────────────────
def test_dev_config_has_no_fatal_problems(monkeypatch):
    monkeypatch.setenv("VERIFLOW_ENV", "development")
    monkeypatch.delenv("VERIFLOW_SECRET", raising=False)
    s = config.Settings()
    assert s.is_production is False
    assert s.validate() == []


def test_production_rejects_default_secret(monkeypatch):
    monkeypatch.setenv("VERIFLOW_ENV", "production")
    monkeypatch.delenv("VERIFLOW_SECRET", raising=False)
    monkeypatch.setenv("VERIFLOW_ORIGINS", "https://app.veriflow.io")
    problems = config.Settings().validate()
    assert any("SECRET" in p for p in problems)


def test_production_rejects_wildcard_origin(monkeypatch):
    monkeypatch.setenv("VERIFLOW_ENV", "production")
    monkeypatch.setenv("VERIFLOW_SECRET", "a-strong-random-secret")
    monkeypatch.setenv("VERIFLOW_ORIGINS", "*")
    problems = config.Settings().validate()
    assert any("CORS" in p or "origins" in p.lower() for p in problems)


def test_production_valid_config_passes(monkeypatch):
    monkeypatch.setenv("VERIFLOW_ENV", "production")
    monkeypatch.setenv("VERIFLOW_SECRET", "a-strong-random-secret-value")
    monkeypatch.setenv("VERIFLOW_ORIGINS", "https://app.veriflow.io,https://www.veriflow.io")
    s = config.Settings()
    assert s.validate() == []
    assert s.origins == ["https://app.veriflow.io", "https://www.veriflow.io"]
    assert s.allow_all_origins is False


# ── Middleware (isolated minimal apps) ────────────────────────────────────
def _mini_app(*middleware):
    async def ok(request):
        return PlainTextResponse("ok")

    app = Starlette(routes=[Route("/", ok), Route("/api/v1/auth/login", ok, methods=["POST", "GET"])])
    for mw, kwargs in middleware:
        app.add_middleware(mw, **kwargs)
    return app


def test_security_headers_present():
    client = TestClient(_mini_app((SecurityHeadersMiddleware, {"hsts": True})))
    r = client.get("/")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "strict-transport-security" in r.headers


def test_body_size_limit_rejects_large():
    client = TestClient(_mini_app((BodySizeLimitMiddleware, {"max_bytes": 100})))
    r = client.post("/api/v1/auth/login", content=b"x" * 500)
    assert r.status_code == 413
    assert r.json()["detail"]["error"] == "REQUEST_TOO_LARGE"


def test_rate_limit_blocks_after_budget():
    client = TestClient(
        _mini_app((RateLimitMiddleware, {"window": 60, "max_requests": 100, "auth_max_requests": 3}))
    )
    # Auth bucket budget is 3 per window.
    codes = [client.post("/api/v1/auth/login").status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200]
    assert 429 in codes[3:]


def test_rate_limit_separate_buckets():
    client = TestClient(
        _mini_app((RateLimitMiddleware, {"window": 60, "max_requests": 100, "auth_max_requests": 2}))
    )
    # Exhaust the auth bucket…
    for _ in range(3):
        client.post("/api/v1/auth/login")
    # …the general API bucket is still fine.
    assert client.get("/").status_code == 200


# ── Full app surface (health, headers, CORS allowlist) ────────────────────
@pytest.fixture
def app_client(tmp_path, monkeypatch):
    monkeypatch.setenv("VERIFLOW_DB", str(tmp_path / "hard.db"))
    monkeypatch.setenv("VERIFLOW_ENV", "development")
    monkeypatch.setenv("VERIFLOW_ORIGINS", "http://localhost:3000")
    monkeypatch.setenv("VERIFLOW_AUTH_RATE_MAX", "1000")
    import main

    importlib.reload(main)
    return TestClient(main.app)


def test_health_endpoint(app_client):
    r = app_client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert body["version"] == "5.2.0"


def test_app_sets_security_headers(app_client):
    r = app_client.get("/")
    assert r.headers.get("x-content-type-options") == "nosniff"
    assert r.headers.get("x-frame-options") == "DENY"


def test_cors_allows_listed_origin(app_client):
    r = app_client.get("/", headers={"Origin": "http://localhost:3000"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_cors_blocks_unlisted_origin(app_client):
    r = app_client.get("/", headers={"Origin": "https://evil.example.com"})
    assert r.headers.get("access-control-allow-origin") != "https://evil.example.com"
