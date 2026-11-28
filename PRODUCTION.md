# VeriFlow — Production Hardening & Deployment

This guide covers taking VeriFlow from the local testnet demo to a hardened
deployment. The app is split into a FastAPI backend and a Next.js frontend.

## What's already hardened (in code)

| Area | Implementation |
|------|----------------|
| **Config** | All secrets/limits are env-driven (`backend/config.py`). `Settings.validate()` **fails startup** in production on a default secret, a `*` CORS origin, or unset origins. |
| **CORS** | Explicit origin allowlist (`VERIFLOW_ORIGINS`). Credentials are off (Bearer-token auth), so the insecure `*` + credentials combo is impossible. Methods/headers are restricted. |
| **Rate limiting** | Per-IP sliding window (`middleware.py`). A **stricter budget** applies to `/api/v1/auth/*` to blunt credential brute-forcing. Returns `429` + `Retry-After`. |
| **Security headers** | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, and `HSTS` (production only). |
| **Request limits** | Body-size cap middleware (`413` on oversize) and an 8 MB upload cap on OCR. |
| **Passwords** | PBKDF2-HMAC-SHA256, 200k rounds, per-user salt. |
| **2FA** | RFC 6238 TOTP, enforced at login when enabled. |
| **Tokens** | One-time, TTL-bound email verification / password-reset tokens. |
| **DB concurrency** | SQLite in WAL mode with `busy_timeout`, `synchronous=NORMAL`, and `foreign_keys=ON`. |
| **DB portability** | Dual-dialect data layer — the same code runs on SQLite or PostgreSQL via `DATABASE_URL` (see §4). |
| **Health** | `GET /health` liveness + DB-readiness probe. |

## 1. Backend configuration

```bash
cd backend
cp .env.example .env
# Generate a real secret:
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Set at minimum in production:

```bash
VERIFLOW_ENV=production
VERIFLOW_SECRET=<the generated secret>
VERIFLOW_ORIGINS=https://app.yourdomain.com
VERIFLOW_ADMINS=you@yourdomain.com
VERIFLOW_DB=/data/veriflow.db      # on a persistent volume
```

If any of these are missing/insecure, the server **will not start** — that's intentional.

## 2. Running the backend

Development:

```bash
python -m uvicorn main:app --port 8000 --reload
```

Production (multiple workers, no reload, behind a TLS-terminating proxy):

```bash
VERIFLOW_ENV=production python -m uvicorn main:app \
  --host 0.0.0.0 --port 8000 --workers 4 --proxy-headers
```

> **Note on rate limiting & workers:** the limiter is in-process, so each worker
> keeps its own counters. For a single box that's fine. For multi-host or exact
> global limits, enforce rate limits at the reverse proxy / API gateway (nginx
> `limit_req`, Cloudflare, or an API gateway) in addition to the app layer.

Put **nginx/Caddy** in front for TLS, HTTP/2, and to set `X-Forwarded-For`
(the limiter reads the first hop). Example nginx:

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:8000;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Host $host;
}
```

## 3. Frontend

```bash
cd frontend
npm ci
NEXT_PUBLIC_API_BASE=https://api.yourdomain.com npm run build
npm run start   # or deploy the build to Vercel / a static+node host
```

Set `NEXT_PUBLIC_API_BASE`, `NEXT_PUBLIC_FUJI_RPC`, and the contract addresses
in the frontend environment (`frontend/.env.local`).

## 4. Database: SQLite ↔ PostgreSQL

The data layer is **dual-dialect** (`backend/storage.py` + `backend/db.py`). It
runs on SQLite by default and on PostgreSQL when a connection URL is set — no
code changes. The dialect layer handles placeholders (`?`/`:name` → `%s`/`%(name)s`),
`AUTOINCREMENT` → `GENERATED ALWAYS AS IDENTITY`, `INSERT OR IGNORE` →
`ON CONFLICT DO NOTHING`, `REAL` → `DOUBLE PRECISION`, and `RETURNING id`.

To run on PostgreSQL:

1. Provision Postgres (RDS, Cloud SQL, Neon, Supabase…).
2. Install the driver (already in `requirements.txt`):
   ```bash
   pip install "psycopg[binary]>=3.1"
   ```
   > If `psycopg[binary]` can't load (some locked-down Windows/Application-Control
   > environments block the compiled DLL), the data layer falls back to the
   > pure-Python **`pg8000`** driver automatically — no action needed.
3. Point the app at it — the schema is created automatically on first start:
   ```bash
   export VERIFLOW_DATABASE_URL="postgresql://user:pass@host:5432/veriflow"
   ```
   (`DATABASE_URL` is also honored.) `GET /health` reports `"dialect": "postgres"`.
4. Nothing else changes — the `Database` method surface is identical, and all
   application code is dialect-agnostic.

### Quick start: wire up a managed Postgres

The repo ships three helpers so this is turnkey once you have a connection string.

**1. Create the database** at a provider and copy its connection URL:

| Provider | Where to get the URL | Notes |
|----------|----------------------|-------|
| **Neon** | Dashboard → Connection Details → "Connection string" | Already includes `?sslmode=require`. Use the **pooled** host for the app, the **direct** host for migrations. |
| **Supabase** | Project → Settings → Database → "Connection string" (URI) | Use the **Session**/direct URI for migration; the **Transaction** pooler (port 6543) for the app. Append `?sslmode=require`. |
| **AWS RDS** | RDS console → your instance → "Endpoint" | Build `postgresql://user:pass@endpoint:5432/dbname?sslmode=require`. Open the security group to your app. |

Managed Postgres almost always requires TLS — keep `?sslmode=require` on the URL.

**2. Put it in `backend/.env`** (loaded automatically; never commit this file):

```bash
VERIFLOW_DATABASE_URL=postgresql://user:pass@host:5432/dbname?sslmode=require
```

**3. Install the driver and verify connectivity:**

```bash
pip install "psycopg[binary]>=3.1"
python check_db.py          # connects, creates the schema, prints row counts
```

Expected: `Connected. dialect = postgres` followed by a table list.

**4. (Optional) Copy your existing SQLite data over:**

```bash
python migrate_to_postgres.py --from veriflow.db   # --to taken from .env
```

Idempotent — safe to re-run. Copies invoices, users, deposits, the yield ledger,
notifications, listings, validators, and the fraud counter.

**5. Start the server** — it now runs on Postgres; confirm via the probe:

```bash
python -m uvicorn main:app --port 8000
curl -s http://localhost:8000/health    # -> "dialect": "postgres"
```

### Verify against your instance (test suite)

```bash
VERIFLOW_TEST_PG_URL="postgresql://user:pass@host:5432/veriflow_test" \
  pytest test_postgres.py::test_postgres_integration -q
```

This runs the real end-to-end suite (duplicate detection, the economic loop,
time-weighted payouts, unique-constraint handling, identity PKs) against live
Postgres. Without `VERIFLOW_TEST_PG_URL` it's skipped; the dialect translation
itself is covered unconditionally by the other `test_postgres.py` tests.

**Notes:**
- Postgres connections run in **autocommit** mode (per-statement durability, no
  idle-in-transaction). The few multi-statement sequences (e.g. yield
  distribution) are serialized by the process lock.
- Money uses `DOUBLE PRECISION` to preserve identical float behavior with the
  SQLite path. If you require exact decimal accounting, switch those columns to
  `NUMERIC(18,2)` and adapt the `round(float(...))` calls to `Decimal`.
- For many workers/hosts, front Postgres with **PgBouncer** (the app opens one
  connection per process).

Until you migrate, back up the SQLite file (and its `-wal`/`-shm`) on a schedule.

## 5. Smart contracts (Fuji / mainnet)

**Status: deployed to Fuji.** The native stack (registry, vault, marketplace)
and the USDC ERC-20 stack (MockUSDC + `InvoiceVaultUSDC`) are live on Avalanche
Fuji and wired into the frontend via `frontend/.env.local`; the app runs in
on-chain mode. Deployment steps and the current addresses are in
[`contracts/DEPLOY.md`](contracts/DEPLOY.md). The Hardhat suite (26 tests) covers
the registry, both vaults, and the marketplace — run `npm test` in
`contracts/C-Chain/`.

To redeploy (new key / fresh addresses):

1. Fund a deployer key with testnet AVAX (Fuji faucet).
2. `cd contracts/C-Chain && npm install && node deploy_fuji.js` (native) or
   `node deploy_usdc.js` (USDC stack) with your key in `deployer.key` / the
   environment — it prints the `NEXT_PUBLIC_*` addresses.
3. Add those to `frontend/.env.local`; the app auto-switches to the new deploy.

**Remaining before mainnet:** a third-party security **audit** of the contracts
(the unit tests exist; the audit does not). Never commit private keys — use a KMS
or hardware signer for production deploys. `deployer.key` and `.env.local` are
gitignored.

## 6. Observability & ops checklist

Code-ready (implemented in the app, just needs to be wired up when you host):

- [x] `GET /health` liveness + DB-readiness probe exists — point your
      load-balancer health check at it.
- [x] Config validation fails startup on insecure production settings.

Ops work, still **to do** (the app currently runs locally, not hosted):

- [ ] Deploy somewhere real (backend host + Vercel/static host for the frontend).
- [ ] TLS everywhere (proxy-terminated) via nginx/Caddy.
- [ ] Structured logs shipped to a collector; alert on `5xx` and `429` spikes.
- [ ] DB backups + restore drills (and a stable managed Postgres + PgBouncer).
- [ ] Secrets in a manager (not `.env` on disk) — AWS Secrets Manager, Doppler, Vault.
- [ ] Rotate `VERIFLOW_SECRET` on a schedule (invalidates existing sessions).
- [ ] Dependabot / `pip-audit` + `npm audit` in CI.
- [ ] Third-party smart-contract audit before mainnet (see §5).
