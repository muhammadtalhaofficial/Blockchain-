"""
VeriFlow Backend FastAPI Server.

Multi-agent AI verification, persisted SHA-256 fraud registry, computed stats,
real ZK-privacy (ZK-SNARKs), the invoice financing lifecycle (register → fund →
repay), X-Chain native-token registration, invoice OCR, and user accounts.
"""
from __future__ import annotations

from typing import Annotated, Optional

import logging
import os

from fastapi import Depends, FastAPI, File, HTTPException, Path, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field

# Load backend/.env into the environment before app config and the DB engine are
# read. Skipped under pytest so the test suite stays hermetic.
if "PYTEST_CURRENT_TEST" not in os.environ:
    from envfile import load_env

    load_env()

from config import load_settings
from middleware import BodySizeLimitMiddleware, RateLimitMiddleware, SecurityHeadersMiddleware
import email_service
from ai_agent import engine
from auth import (
    AdminUser,
    CurrentUser,
    OptionalUser,
    generate_recovery_codes,
    generate_totp_secret,
    hash_password,
    hash_recovery_code,
    resolve_role,
    sign_token,
    totp_uri,
    verify_password,
    verify_totp,
)
from ocr import extract_invoice
from xchain import mint_invoice_token
from zk import SCHEME as ZK_SCHEME
from zk import verify_proof

logger = logging.getLogger("veriflow")
settings = load_settings()
MAX_UPLOAD_BYTES = settings.max_upload_bytes

app = FastAPI(
    title="VeriFlow AI & Multi-Chain API",
    description="Multi-agent AI engine, persisted fraud registry, ZK-privacy, financing lifecycle, "
    "time-weighted yield + real payouts, invoice-token secondary market, P-Chain AI subnet, "
    "notifications, and hardened auth (email verification, reset, TOTP 2FA).",
    version="5.2.0",
)

# Fail fast (in production) or warn (in development) on misconfiguration.
_config_problems = settings.validate()
if _config_problems:
    if settings.is_production:
        raise RuntimeError("Insecure production configuration: " + "; ".join(_config_problems))
    for _p in _config_problems:
        logger.warning("CONFIG WARNING: %s", _p)

# Middleware stack — added inner→outer, so execution is CORS → RateLimit →
# BodySize → SecurityHeaders → app.
app.add_middleware(SecurityHeadersMiddleware, hsts=settings.is_production)
app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.max_body_bytes)
app.add_middleware(
    RateLimitMiddleware,
    window=settings.rate_limit_window,
    max_requests=settings.rate_limit_max,
    auth_max_requests=settings.auth_rate_limit_max,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.origins,
    # Bearer-token auth (not cookies): credentials stay off so an explicit
    # origin allowlist is enforced without the invalid '*' + credentials combo.
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


# ── Models ────────────────────────────────────────────────────────────────
class InvoiceRequest(BaseModel):
    tax_id: str
    invoice_number: str
    amount: float = Field(gt=0)
    client_name: str
    due_days: int = 30


class RootResponse(BaseModel):
    system: str
    status: str
    avalanche_network: str
    version: str


class StatsResponse(BaseModel):
    total_invoices_registered: int
    duplicate_financing_attempts_blocked: int
    total_liquidity_financed_usd: float
    total_disbursed_usd: float
    active_liquidity_pool_usd: float
    average_pool_yield_apy: float


class ZKVerifyRequest(BaseModel):
    commitment: str
    t: str
    s: str
    context: str = ""


class ZKVerifyResponse(BaseModel):
    valid: bool
    scheme: str


class PoolSnapshot(BaseModel):
    total_deposits: float
    yield_total: float
    yield_paid_out: float = 0
    deployed: float
    available: float
    tvl: float
    pool_apy: float


class InvestorPosition(BaseModel):
    deposited: float
    share_percent: float
    accrued_yield: float
    lifetime_yield: float = 0
    yield_claimed: float = 0
    position_value: float


class PoolAmount(BaseModel):
    amount: float = Field(gt=0)


class PoolActionResponse(BaseModel):
    pool: PoolSnapshot
    position: InvestorPosition


class RegisterRequest(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1)
    password: str = Field(min_length=6)
    role: str = "business"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    totp: Optional[str] = None


class UserOut(BaseModel):
    id: int
    email: str
    name: str
    role: str
    email_verified: bool = False
    totp_enabled: bool = False


class AuthResponse(BaseModel):
    token: str
    user: UserOut


class SignupResult(BaseModel):
    # Registration no longer logs the user in — they must verify their email
    # first. No token is issued here.
    sent: bool
    email: str
    requires_verification: bool = True


class TokenOnly(BaseModel):
    token: str


class EmailOnly(BaseModel):
    email: EmailStr


class ResetRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=6)


class TotpCode(BaseModel):
    code: str


class ClaimRequest(BaseModel):
    amount: float = Field(gt=0)


class ListTokenRequest(BaseModel):
    invoice_hash: str
    price: float = Field(gt=0)


class BuyTokenRequest(BaseModel):
    listing_id: int


class ListingIdRequest(BaseModel):
    listing_id: int


class AddValidatorRequest(BaseModel):
    name: str = Field(min_length=1)
    stake: float = Field(gt=0)


def _user_out(u: dict) -> "UserOut":
    return UserOut(
        id=u["id"], email=u["email"], name=u.get("name") or "", role=u["role"],
        email_verified=bool(u.get("email_verified")), totp_enabled=bool(u.get("totp_enabled")),
    )


# ── Core API ──────────────────────────────────────────────────────────────
@app.get("/")
def read_root() -> RootResponse:
    return RootResponse(
        system="VeriFlow Decentralized RWA Financing API",
        status="Online",
        avalanche_network="Fuji Testnet (Chain ID 43113)",
        version="5.2.0",
    )


class HealthResponse(BaseModel):
    status: str
    version: str
    environment: str
    database: str
    dialect: str


@app.get("/health")
def health() -> HealthResponse:
    """Liveness + readiness probe (checks the DB is reachable)."""
    try:
        engine.db.stats()
        db_status = "ok"
    except Exception:  # pragma: no cover - defensive
        db_status = "error"
    return HealthResponse(
        status="ok" if db_status == "ok" else "degraded",
        version="5.2.0",
        environment=settings.env,
        database=db_status,
        dialect=getattr(engine.db, "dialect", "sqlite"),
    )


@app.post("/api/v1/verify-invoice")
def verify_invoice(req: InvoiceRequest, user: OptionalUser) -> dict:
    result = engine.evaluate_invoice(
        tax_id=req.tax_id,
        invoice_number=req.invoice_number,
        amount=req.amount,
        client_name=req.client_name,
        due_days=req.due_days,
        issuer=(user or {}).get("email"),
    )
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/verify-zk")
def verify_zk(req: ZKVerifyRequest) -> ZKVerifyResponse:
    ok = verify_proof({"commitment": req.commitment, "t": req.t, "s": req.s}, context=req.context)
    return ZKVerifyResponse(valid=ok, scheme=ZK_SCHEME)


@app.get("/api/v1/stats")
def get_stats() -> StatsResponse:
    s = engine.db.stats()
    financed = s["total_liquidity_financed_usd"]
    return StatsResponse(
        total_invoices_registered=s["total_invoices_registered"],
        duplicate_financing_attempts_blocked=s["duplicate_financing_attempts_blocked"],
        total_liquidity_financed_usd=financed,
        total_disbursed_usd=s["total_disbursed_usd"],
        active_liquidity_pool_usd=financed,
        average_pool_yield_apy=s["average_pool_yield_apy"] or 8.75,
    )


# ── Liquidity pool (economic loop) ────────────────────────────────────────
@app.get("/api/v1/pool")
def get_pool() -> PoolSnapshot:
    return PoolSnapshot(**engine.db.pool_snapshot())


@app.get("/api/v1/pool/position")
def pool_position(user: CurrentUser) -> InvestorPosition:
    return InvestorPosition(**engine.db.investor_position(user["email"]))


@app.post("/api/v1/pool/deposit")
def pool_deposit(req: PoolAmount, user: CurrentUser) -> PoolActionResponse:
    engine.db.add_deposit(user["email"], req.amount)
    engine.db.add_notification(
        user["email"], "deposit", "Liquidity supplied",
        f"You deposited ${req.amount:,.0f} into the real-yield pool.",
    )
    return PoolActionResponse(
        pool=PoolSnapshot(**engine.db.pool_snapshot()),
        position=InvestorPosition(**engine.db.investor_position(user["email"])),
    )


@app.post("/api/v1/pool/withdraw")
def pool_withdraw(req: PoolAmount, user: CurrentUser) -> PoolActionResponse:
    pos = engine.db.investor_position(user["email"])
    if req.amount > pos["deposited"]:
        raise HTTPException(status_code=400, detail={"error": "INSUFFICIENT_BALANCE", "deposited": pos["deposited"]})
    engine.db.add_deposit(user["email"], -req.amount)
    return PoolActionResponse(
        pool=PoolSnapshot(**engine.db.pool_snapshot()),
        position=InvestorPosition(**engine.db.investor_position(user["email"])),
    )


class ClaimResponse(BaseModel):
    success: bool
    amount: float
    ref: str
    position: InvestorPosition


@app.post("/api/v1/pool/claim")
def pool_claim(req: ClaimRequest, user: CurrentUser) -> ClaimResponse:
    """Pay out (disburse) accrued yield to the investor — closes the payout loop."""
    result = engine.db.claim_yield(user["email"], req.amount)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    engine.db.add_notification(
        user["email"], "payout", "Yield paid out",
        f"${result['amount']:,.2f} disbursed to your account. Ref {result['ref'][:12]}…",
    )
    return ClaimResponse(
        success=True, amount=result["amount"], ref=result["ref"],
        position=InvestorPosition(**engine.db.investor_position(user["email"])),
    )


# ── Financing lifecycle (F1) ──────────────────────────────────────────────
HashParam = Annotated[str, Path(min_length=64, max_length=66)]


def _norm_hash(h: str) -> str:
    return h[2:] if h.startswith("0x") else h


@app.get("/api/v1/invoices")
def list_invoices(user: CurrentUser) -> list[dict]:
    # Businesses see their own invoices; investors see the whole book.
    issuer = user["email"] if user["role"] == "business" else None
    return engine.db.list_invoices(issuer=issuer)


@app.post("/api/v1/invoices/{invoice_hash}/fund")
def fund_invoice(invoice_hash: HashParam, user: CurrentUser) -> dict:
    result = engine.fund_invoice(_norm_hash(invoice_hash), issuer=user["email"])
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/invoices/{invoice_hash}/repay")
def repay_invoice(invoice_hash: HashParam, user: CurrentUser) -> dict:
    result = engine.repay_invoice(_norm_hash(invoice_hash), issuer=user["email"])
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


# ── X-Chain native token registration (F3) ────────────────────────────────
@app.post("/api/v1/invoices/{invoice_hash}/mint-xchain")
def mint_xchain(invoice_hash: HashParam) -> dict:
    h = _norm_hash(invoice_hash)
    inv = engine.db.get_invoice(h)
    if not inv:
        raise HTTPException(status_code=404, detail={"error": "INVOICE_NOT_FOUND"})
    asset = mint_invoice_token(inv.get("masked_tax_id") or "", inv["invoice_number"] or "", inv["amount"], h)
    engine.attach_xchain_asset(h, asset["asset_id"])
    return asset


# ── Invoice OCR (F4) ──────────────────────────────────────────────────────
@app.post("/api/v1/ocr-invoice")
async def ocr_invoice(file: Annotated[UploadFile, File()]) -> dict:
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail={"error": "FILE_TOO_LARGE"})
    return extract_invoice(file.filename or "upload", data)


# ── Auth (F5) ─────────────────────────────────────────────────────────────
@app.post("/api/v1/auth/register")
def register(req: RegisterRequest) -> SignupResult:
    """Create the account and email a verification code. The user is NOT logged
    in here — they must verify the emailed code before they can sign in."""
    email = str(req.email).lower()
    role = resolve_role(email, req.role)
    pw_hash, salt = hash_password(req.password)
    uid = engine.db.create_user(email, req.name, pw_hash, salt, role)
    if uid is None:
        raise HTTPException(status_code=409, detail={"error": "EMAIL_TAKEN"})
    # Email a verification code. The code is never returned to the client; if it
    # can't be sent the user retries with "Resend".
    vtoken = engine.db.create_email_token(email, "verify", ttl=24 * 3600)
    try:
        sent = email_service.send_verification(email, vtoken)
    except email_service.EmailSendError:
        sent = False
    engine.db.add_notification(
        email, "verify", "Verify your email",
        "We've emailed you a verification code." if sent
        else "Use “Resend” to get your verification code by email.",
    )
    return SignupResult(sent=sent, email=email)


@app.post("/api/v1/auth/login")
def login(req: LoginRequest) -> AuthResponse:
    u = engine.db.get_user_by_email(str(req.email))
    if not u or not verify_password(req.password, u["password_hash"], u["salt"]):
        raise HTTPException(status_code=401, detail={"error": "INVALID_CREDENTIALS"})
    if u.get("suspended"):
        raise HTTPException(status_code=403, detail={"error": "ACCOUNT_SUSPENDED"})
    if not u.get("email_verified"):
        # Must verify the emailed code before signing in.
        raise HTTPException(status_code=403, detail={"error": "EMAIL_NOT_VERIFIED"})
    if u.get("totp_enabled"):
        code = req.totp
        if not code:
            raise HTTPException(status_code=401, detail={"error": "TOTP_REQUIRED"})
        # Accept a TOTP code OR a one-time recovery/backup code.
        ok = verify_totp(u.get("totp_secret") or "", code) or engine.db.consume_recovery_code(
            u["email"], hash_recovery_code(code)
        )
        if not ok:
            raise HTTPException(status_code=401, detail={"error": "INVALID_TOTP"})
    token = sign_token(u["id"], u["email"], u["role"])
    return AuthResponse(token=token, user=_user_out(u))


@app.get("/api/v1/auth/me")
def me(user: CurrentUser) -> UserOut:
    u = engine.db.get_user_by_id(user["uid"])
    if not u:
        raise HTTPException(status_code=404, detail={"error": "USER_NOT_FOUND"})
    return _user_out(u)


# ── Email verification + password reset ───────────────────────────────────
class TokenIssued(BaseModel):
    sent: bool
    token: str = ""  # always empty: the code is emailed, never returned to the client


class OkResponse(BaseModel):
    ok: bool
    message: str = ""


@app.post("/api/v1/auth/request-verification")
def request_verification(user: CurrentUser) -> TokenIssued:
    if not email_service.is_configured():
        raise HTTPException(status_code=503, detail={"error": "EMAIL_NOT_CONFIGURED"})
    token = engine.db.create_email_token(user["email"], "verify", ttl=24 * 3600)
    try:
        email_service.send_verification(user["email"], token)
    except email_service.EmailSendError:
        raise HTTPException(status_code=502, detail={"error": "EMAIL_SEND_FAILED"})
    return TokenIssued(sent=True, token="")


@app.post("/api/v1/auth/verify-email")
def verify_email(req: TokenOnly) -> AuthResponse:
    """Verify the emailed code and sign the user in. Used both for the signup
    gate (not yet logged in) and for re-verification from the account screen."""
    email = engine.db.consume_email_token(req.token, "verify")
    if not email:
        raise HTTPException(status_code=400, detail={"error": "INVALID_OR_EXPIRED_TOKEN"})
    engine.db.set_user_verified(email)
    engine.db.add_notification(email, "verified", "Email verified", "Your account is now fully verified.")
    u = engine.db.get_user_by_email(email)
    if not u:
        raise HTTPException(status_code=404, detail={"error": "USER_NOT_FOUND"})
    token = sign_token(u["id"], u["email"], u["role"])
    return AuthResponse(token=token, user=_user_out(u))


@app.post("/api/v1/auth/resend-verification")
def resend_verification(req: EmailOnly) -> TokenIssued:
    """Public resend of the signup verification code (no auth — the user isn't
    signed in yet). Anti-enumeration: always reports sent."""
    if not email_service.is_configured():
        raise HTTPException(status_code=503, detail={"error": "EMAIL_NOT_CONFIGURED"})
    email = str(req.email).lower()
    u = engine.db.get_user_by_email(email)
    if u and not u.get("email_verified"):
        token = engine.db.create_email_token(email, "verify", ttl=24 * 3600)
        try:
            email_service.send_verification(email, token)
        except email_service.EmailSendError:
            raise HTTPException(status_code=502, detail={"error": "EMAIL_SEND_FAILED"})
    return TokenIssued(sent=True, token="")


@app.post("/api/v1/auth/request-reset")
def request_reset(req: EmailOnly) -> TokenIssued:
    if not email_service.is_configured():
        raise HTTPException(status_code=503, detail={"error": "EMAIL_NOT_CONFIGURED"})
    email = str(req.email).lower()
    u = engine.db.get_user_by_email(email)
    # Always respond the same way to avoid leaking which emails exist — only
    # actually send when the account exists. The code is emailed, never returned.
    if u:
        token = engine.db.create_email_token(email, "reset", ttl=3600)
        try:
            email_service.send_password_reset(email, token)
            engine.db.add_notification(email, "reset", "Password reset requested", "We've emailed you a reset link.")
        except email_service.EmailSendError:
            raise HTTPException(status_code=502, detail={"error": "EMAIL_SEND_FAILED"})
    return TokenIssued(sent=True, token="")


@app.post("/api/v1/auth/reset-password")
def reset_password(req: ResetRequest) -> OkResponse:
    email = engine.db.consume_email_token(req.token, "reset")
    if not email:
        raise HTTPException(status_code=400, detail={"error": "INVALID_OR_EXPIRED_TOKEN"})
    pw_hash, salt = hash_password(req.new_password)
    engine.db.set_user_password(email, pw_hash, salt)
    engine.db.add_notification(email, "security", "Password changed", "Your password was reset successfully.")
    return OkResponse(ok=True, message="Password updated")


# ── Two-factor authentication (TOTP) ──────────────────────────────────────
class TotpSetup(BaseModel):
    secret: str
    otpauth_uri: str


@app.post("/api/v1/auth/2fa/setup")
def totp_setup(user: CurrentUser) -> TotpSetup:
    secret = generate_totp_secret()
    engine.db.set_user_totp(user["email"], secret, enabled=False)  # staged until confirmed
    return TotpSetup(secret=secret, otpauth_uri=totp_uri(secret, user["email"]))


class TotpEnableResponse(BaseModel):
    ok: bool
    recovery_codes: list[str]


class RecoveryStatus(BaseModel):
    remaining: int


@app.post("/api/v1/auth/2fa/enable")
def totp_enable(req: TotpCode, user: CurrentUser) -> TotpEnableResponse:
    u = engine.db.get_user_by_email(user["email"])
    if not u or not u.get("totp_secret"):
        raise HTTPException(status_code=400, detail={"error": "NO_PENDING_SECRET"})
    if not verify_totp(u["totp_secret"], req.code):
        raise HTTPException(status_code=400, detail={"error": "INVALID_TOTP"})
    engine.db.set_user_totp(user["email"], u["totp_secret"], enabled=True)
    # Issue one-time recovery codes — shown once, stored only as hashes.
    codes = generate_recovery_codes()
    engine.db.set_recovery_codes(user["email"], [hash_recovery_code(c) for c in codes])
    engine.db.add_notification(
        user["email"], "security", "2FA enabled",
        "Two-factor authentication is active. Save your recovery codes somewhere safe.",
    )
    return TotpEnableResponse(ok=True, recovery_codes=codes)


@app.post("/api/v1/auth/2fa/disable")
def totp_disable(req: TotpCode, user: CurrentUser) -> OkResponse:
    u = engine.db.get_user_by_email(user["email"])
    if not u or not u.get("totp_enabled") or not verify_totp(u.get("totp_secret") or "", req.code):
        raise HTTPException(status_code=400, detail={"error": "INVALID_TOTP"})
    engine.db.set_user_totp(user["email"], None, enabled=False)
    engine.db.clear_recovery_codes(user["email"])
    engine.db.add_notification(user["email"], "security", "2FA disabled", "Two-factor authentication was turned off.")
    return OkResponse(ok=True, message="2FA disabled")


@app.get("/api/v1/auth/2fa/recovery-status")
def recovery_status(user: CurrentUser) -> RecoveryStatus:
    return RecoveryStatus(remaining=engine.db.recovery_codes_remaining(user["email"]))


@app.post("/api/v1/auth/2fa/recovery/regenerate")
def regenerate_recovery(req: TotpCode, user: CurrentUser) -> TotpEnableResponse:
    u = engine.db.get_user_by_email(user["email"])
    if not u or not u.get("totp_enabled") or not verify_totp(u.get("totp_secret") or "", req.code):
        raise HTTPException(status_code=400, detail={"error": "INVALID_TOTP"})
    codes = generate_recovery_codes()
    engine.db.set_recovery_codes(user["email"], [hash_recovery_code(c) for c in codes])
    engine.db.add_notification(user["email"], "security", "Recovery codes regenerated", "Your old backup codes no longer work.")
    return TotpEnableResponse(ok=True, recovery_codes=codes)


# ── Notifications ──────────────────────────────────────────────────────────
class NotificationOut(BaseModel):
    id: int
    kind: str
    title: str
    body: str = ""
    read: bool
    created_at: float


class NotificationsResponse(BaseModel):
    unread: int
    items: list[NotificationOut]


class ReadRequest(BaseModel):
    id: Optional[int] = None


@app.get("/api/v1/notifications")
def get_notifications(user: CurrentUser) -> NotificationsResponse:
    rows = engine.db.list_notifications(user["email"])
    items = [
        NotificationOut(
            id=r["id"], kind=r["kind"], title=r["title"], body=r["body"] or "",
            read=bool(r["read"]), created_at=r["created_at"],
        )
        for r in rows
    ]
    return NotificationsResponse(unread=engine.db.unread_count(user["email"]), items=items)


@app.post("/api/v1/notifications/read")
def read_notifications(req: ReadRequest, user: CurrentUser) -> OkResponse:
    engine.db.mark_notifications_read(user["email"], req.id)
    return OkResponse(ok=True)


# ── Secondary market (invoice-token trading) ───────────────────────────────
@app.get("/api/v1/market")
def get_market() -> list[dict]:
    return engine.db.list_market(status="Open")


@app.post("/api/v1/market/list")
def market_list(req: ListTokenRequest, user: CurrentUser) -> dict:
    result = engine.list_invoice_token(_norm_hash(req.invoice_hash), seller=user["email"], price=req.price)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/market/buy")
def market_buy(req: BuyTokenRequest, user: CurrentUser) -> dict:
    result = engine.buy_invoice_token(req.listing_id, buyer=user["email"])
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/market/cancel")
def market_cancel(req: ListingIdRequest, user: CurrentUser) -> OkResponse:
    if not engine.db.cancel_listing(req.listing_id, user["email"]):
        raise HTTPException(status_code=400, detail={"error": "CANNOT_CANCEL"})
    return OkResponse(ok=True)


class BidRequest(BaseModel):
    invoice_hash: str
    price: float = Field(gt=0)


class BidIdRequest(BaseModel):
    bid_id: int


@app.get("/api/v1/market/book/{invoice_hash}")
def market_book(invoice_hash: HashParam) -> dict:
    return engine.order_book(_norm_hash(invoice_hash))


@app.post("/api/v1/market/bid")
def market_bid(req: BidRequest, user: CurrentUser) -> dict:
    result = engine.place_bid(_norm_hash(req.invoice_hash), bidder=user["email"], price=req.price)
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/market/bid/accept")
def market_bid_accept(req: BidIdRequest, user: CurrentUser) -> dict:
    result = engine.accept_bid(req.bid_id, seller=user["email"])
    if not result["success"]:
        raise HTTPException(status_code=400, detail=result)
    return result


@app.post("/api/v1/market/bid/cancel")
def market_bid_cancel(req: BidIdRequest, user: CurrentUser) -> OkResponse:
    if not engine.db.cancel_bid(req.bid_id, user["email"]):
        raise HTTPException(status_code=400, detail={"error": "CANNOT_CANCEL"})
    return OkResponse(ok=True)


# ── P-Chain validator subnet ───────────────────────────────────────────────
@app.get("/api/v1/subnet")
def get_subnet() -> dict:
    return engine.subnet_status()


@app.post("/api/v1/subnet/validators")
def add_validator(req: AddValidatorRequest, user: CurrentUser) -> dict:
    import secrets as _s

    node_id = "NodeID-VF" + _s.token_hex(6)
    # Performance is derived from real uptime + stake in subnet_status, so no
    # score is fabricated here; store 0 as the legacy placeholder.
    vid = engine.db.add_validator(node_id, req.name, user["email"], req.stake, 0.0)
    if vid is None:
        raise HTTPException(status_code=409, detail={"error": "NODE_EXISTS"})
    engine.db.add_notification(
        user["email"], "subnet", "Validator registered",
        f"{req.name} joined the AI subnet with {req.stake:,.0f} AVAX staked.",
    )
    return engine.subnet_status()


# ── Admin / ops dashboard ───────────────────────────────────────────────────
class AdminOverview(BaseModel):
    stats: StatsResponse
    pool: PoolSnapshot
    subnet: dict
    users: list[dict]
    investors: list[dict]
    invoices: list[dict]


@app.get("/api/v1/admin/overview")
def admin_overview(admin: AdminUser) -> AdminOverview:
    s = engine.db.stats()
    financed = s["total_liquidity_financed_usd"]
    return AdminOverview(
        stats=StatsResponse(
            total_invoices_registered=s["total_invoices_registered"],
            duplicate_financing_attempts_blocked=s["duplicate_financing_attempts_blocked"],
            total_liquidity_financed_usd=financed,
            total_disbursed_usd=s["total_disbursed_usd"],
            active_liquidity_pool_usd=financed,
            average_pool_yield_apy=s["average_pool_yield_apy"] or 8.75,
        ),
        pool=PoolSnapshot(**engine.db.pool_snapshot()),
        subnet=engine.subnet_status(),
        users=engine.db.list_users(),
        investors=engine.db.all_investors(),
        invoices=engine.db.list_invoices(limit=100),
    )


class SuspendRequest(BaseModel):
    email: EmailStr
    suspended: bool = True


@app.post("/api/v1/admin/users/suspend")
def admin_suspend_user(req: SuspendRequest, admin: AdminUser) -> OkResponse:
    email = str(req.email).lower()
    target = engine.db.get_user_by_email(email)
    if not target:
        raise HTTPException(status_code=404, detail={"error": "USER_NOT_FOUND"})
    if target["role"] == "admin":
        raise HTTPException(status_code=400, detail={"error": "CANNOT_SUSPEND_ADMIN"})
    engine.db.set_user_suspended(email, req.suspended)
    engine.db.add_notification(
        email, "security",
        "Account suspended" if req.suspended else "Account reinstated",
        "Contact support for details." if req.suspended else "Your account access has been restored.",
    )
    return OkResponse(ok=True, message="suspended" if req.suspended else "reinstated")


@app.post("/api/v1/admin/invoices/{invoice_hash}/force-settle")
def admin_force_settle(invoice_hash: HashParam, admin: AdminUser) -> dict:
    result = engine.admin_force_settle(_norm_hash(invoice_hash))
    if not result["success"]:
        raise HTTPException(status_code=404, detail=result)
    return result


@app.post("/api/v1/admin/listings/{listing_id}/cancel")
def admin_cancel_listing(listing_id: int, admin: AdminUser) -> OkResponse:
    if not engine.db.admin_cancel_listing(listing_id):
        raise HTTPException(status_code=400, detail={"error": "CANNOT_CANCEL"})
    return OkResponse(ok=True)


if __name__ == "__main__":
    import uvicorn

    # reload only in development; production deploys run multiple workers behind
    # a TLS-terminating reverse proxy (see PRODUCTION.md).
    uvicorn.run(
        "main:app",
        host=os.environ.get("VERIFLOW_HOST", "0.0.0.0"),
        port=int(os.environ.get("VERIFLOW_PORT", "8000")),
        reload=not settings.is_production,
    )
