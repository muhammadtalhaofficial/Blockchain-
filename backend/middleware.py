"""
Production middleware for VeriFlow (stdlib + Starlette only).

- SecurityHeadersMiddleware: standard hardening response headers.
- BodySizeLimitMiddleware: reject oversized request bodies early.
- RateLimitMiddleware: per-client sliding-window rate limiting, with a stricter
  budget for auth endpoints to blunt credential brute-forcing.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-XSS-Protection": "0",  # modern browsers: rely on CSP, disable legacy auditor
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, hsts: bool = False) -> None:
        super().__init__(app)
        self._hsts = hsts

    async def dispatch(self, request: Request, call_next):
        response: Response = await call_next(request)
        for k, v in _SECURITY_HEADERS.items():
            response.headers.setdefault(k, v)
        if self._hsts:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=63072000; includeSubDomains"
            )
        return response


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, max_bytes: int) -> None:
        super().__init__(app)
        self._max = max_bytes

    async def dispatch(self, request: Request, call_next):
        cl = request.headers.get("content-length")
        if cl is not None:
            try:
                if int(cl) > self._max:
                    return JSONResponse(
                        {"detail": {"error": "REQUEST_TOO_LARGE", "max_bytes": self._max}},
                        status_code=413,
                    )
            except ValueError:
                return JSONResponse({"detail": {"error": "INVALID_CONTENT_LENGTH"}}, status_code=400)
        return await call_next(request)


def _client_ip(request: Request) -> str:
    # Honour the first hop of X-Forwarded-For when deployed behind a trusted proxy.
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(
        self,
        app,
        *,
        window: int = 60,
        max_requests: int = 120,
        auth_max_requests: int = 10,
        auth_prefix: str = "/api/v1/auth",
    ) -> None:
        super().__init__(app)
        self._window = window
        self._max = max_requests
        self._auth_max = auth_max_requests
        self._auth_prefix = auth_prefix
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def _limit_for(self, path: str) -> int:
        return self._auth_max if path.startswith(self._auth_prefix) else self._max

    def _check(self, key: str, limit: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - self._window
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= limit:
                retry = max(1, int(self._window - (now - q[0])))
                return False, retry
            q.append(now)
            return True, 0

    async def dispatch(self, request: Request, call_next):
        # Scope the counter per-IP and per auth/non-auth bucket.
        path = request.url.path
        bucket = "auth" if path.startswith(self._auth_prefix) else "api"
        key = f"{_client_ip(request)}:{bucket}"
        ok, retry = self._check(key, self._limit_for(path))
        if not ok:
            return JSONResponse(
                {"detail": {"error": "RATE_LIMITED", "retry_after_seconds": retry}},
                status_code=429,
                headers={"Retry-After": str(retry)},
            )
        return await call_next(request)
