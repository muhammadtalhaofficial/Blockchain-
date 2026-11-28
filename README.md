# VeriFlow v5.2 — Institutional RWA Financing Platform

VeriFlow combines a **Multi-Agent AI verification engine**, an **LLM credit
underwriter**, **Avalanche multi-chain architecture** (C-Chain contracts +
live P-Chain validator reads), and a **hardened, production-ready backend** to
turn verified business receivables into programmable financing opportunities.

---

## 🚀 Live Demo

| | URL |
| :--- | :--- |
| **App (frontend)** | https://veriflow-avax-chain.vercel.app |
| **API (backend)** | https://veriflow-project-backend.vercel.app |
| **Health check** | https://veriflow-project-backend.vercel.app/health |

The app is live on **Vercel** (frontend + Python serverless backend) with a
managed **Neon PostgreSQL** database, talking to the deployed **Avalanche Fuji**
contracts. Connect a wallet on desktop (extension) or mobile (wallet app /
WalletConnect), register an account (email verification included), and use the
Investor Pool, Business Portal, Marketplace and live P-Chain subnet panel.

---

## Deployment at a glance

- **Frontend** → Vercel (Next.js), env in the project's settings.
- **Backend** → Vercel Python serverless (zero-config FastAPI), `VERIFLOW_DATABASE_URL` → Neon.
- **Database** → Neon PostgreSQL (free tier, no card).
- **Wallet** → browser extensions on desktop; direct app deep-links + **WalletConnect v2** on mobile (Core connects via WalletConnect).

Full step-by-step: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## What's New

* **Deployed & live** on Vercel + Neon Postgres (see Live Demo above).
* **Mobile wallet support:** tapping MetaMask/Trust/Coinbase opens the app
  directly; **WalletConnect v2** powers Core and the stay-in-browser flow
  (`frontend/src/lib/walletconnect.js`). Set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`.
* **Signature-gated wallet auth (SIWE-style):** connecting proves account
  ownership with a gasless signature, re-asked after disconnect
  (`frontend/src/lib/walletAuth.js`).
* **Email-gated signup:** registration emails a code; login is blocked until the
  email is verified; verify/reset links in the email work too.
* **Cookie-backed session + response cache:** the login session survives storage
  resets, and GET responses are de-duplicated/cached client-side (`frontend/src/lib/api.js`).
* **Revenue model + "How It Works"** sections on the landing page, and an honest
  **live P-Chain subnet** panel (real validators; performance = 85% uptime + 15%
  stake weight, no fabricated "AI score").

## What's New in v5.2

* **Live Fuji deployment:** the C-Chain contracts (registry, vault, marketplace)
  and the **USDC ERC-20 stack** (MockUSDC token + `InvoiceVaultUSDC`) are
  **deployed to Avalanche Fuji** and wired to the frontend — real,
  Snowtrace-verifiable transactions, not a demo.
* **LLM credit underwriter (`backend/credit_llm.py`):** when an API key is set,
  an LLM refines the deterministic multi-factor credit model and returns a
  structured grade / APY / LTV assessment. Provider-agnostic (**Groq** or
  **Anthropic**), with a heuristic fallback so the app always works offline.
* **Real yield payouts + time-weighted accounting:** repaid funds are paid out
  to LPs by a reward-per-share accumulator divided by staked shares, so
  interest is distributed in proportion to time and size of stake.
* **Invoice-token secondary market:** on-chain `InvoiceMarketplace` with lockup
  rules, buy-with-fee + refund, and holder transfer; mirrored into the backend
  order book.
* **Hardened auth & ops:** email verification, password reset, TOTP 2FA with
  one-time recovery codes, transactional SMTP email, CORS allowlist, per-IP rate
  limiting, security headers, config validation, SQLite WAL, and a `/health`
  probe.
* **Dual-dialect persistence:** the same data layer runs on **SQLite or
  PostgreSQL** via `DATABASE_URL` — no code changes.
* **Live P-Chain reads:** validator/subnet status is read from a real Fuji
  P-Chain RPC (with a graceful fallback).

---

## Tech Stack Overview

| Layer | Component | Technology |
| :--- | :--- | :--- |
| **Frontend** | 3D WebGL landing page & dApp | Next.js 14, TailwindCSS, Three.js (`@react-three/fiber`), Framer Motion, Ethers.js v6 |
| **Smart Contracts** | C-Chain EVM vault, registry, marketplace, USDC vault | Solidity 0.8.20, Fuji Testnet (`Chain ID 43113`), Hardhat |
| **Backend** | Multi-agent AI engine, fraud registry, financing lifecycle | Python, FastAPI, SQLite / PostgreSQL |
| **AI Underwriting** | Deterministic multi-factor model + LLM refinement | `credit.py` (heuristic) + `credit_llm.py` (Groq / Anthropic) |
| **Email** | Verification / reset / 2FA delivery | stdlib SMTP (`email_service.py`), in-app fallback |
| **Multi-Chain** | Live P-Chain validator reads; X-Chain token rules | Avalanche P-Chain RPC; AVM native-token model |

> **Aspirational / simulated (not yet real on-chain):** X-Chain native-token
> broadcast, the production ZK-privacy (ZK-SNARKs) circuit integration, and a
> dedicated P-Chain L1 subnet are described in
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and currently run in simulation /
> ledger mode. See that doc for what is live vs. planned.

---

## Quick Start Guide

### 1. Backend
```bash
cd backend
cp .env.example .env            # then fill in real values (see PRODUCTION.md)
pip install -r requirements.txt
python -m uvicorn main:app --reload --port 8000
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. The frontend reads contract addresses from
`frontend/.env.local` (copy from `.env.local.example`); when they're set it runs
against the **live Fuji contracts** instead of ledger mode.

### 3. Optional integrations
* **LLM underwriter:** set `GROQ_API_KEY` (or `ANTHROPIC_API_KEY`) in
  `backend/.env`. See `.env.example`.
* **Email:** set the `VERIFLOW_SMTP_*` vars.
* **PostgreSQL:** set `VERIFLOW_DATABASE_URL`. See [`PRODUCTION.md`](PRODUCTION.md) §4.

---

## Testing & Continuous Integration

Three suites cover the stack, all runnable locally and wired into CI:

| Suite | Location | Run | Tests | What it covers |
| :--- | :--- | :--- | :--- | :--- |
| **Backend** (pytest) | `backend/` | `pytest -q` | 79 | Engine, SHA-256 fraud registry, ZK proofs, auth + 2FA + recovery codes, rate limiting / headers, time-weighted yield, order book, LLM underwriter (mocked), SQLite ↔ Postgres dialect |
| **Contracts** (Hardhat) | `contracts/C-Chain/` | `npm install && npm test` | 26 | Registry (duplicate rejection, auth), native + USDC vault (deposits, funding, yield claim, force-settle), marketplace (listing, lockup, buy + fee) |
| **E2E** (Playwright) | `frontend/` | `npx playwright test` | 9 | Landing, auth (register / login error / sign-out / reset), investor deposit, marketplace, subnet — against the real frontend + backend |

**CI pipeline:** `.github/workflows/ci.yml` runs four jobs (backend, contracts,
frontend build, E2E) on every push and pull request. The Playwright HTML report
is uploaded as a build artifact on each E2E run.

---

## Deployment & Production

* **Deploy the app (Vercel + Neon):** [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
  — frontend + serverless backend + managed Postgres, step by step. The backend
  also ships a Render blueprint (`render.yaml`) and a Hugging Face Space
  Dockerfile (`deploy/huggingface/`) as alternatives.
* **Deploy contracts to Fuji:** [`contracts/DEPLOY.md`](contracts/DEPLOY.md).
* **Harden & configure:** [`PRODUCTION.md`](PRODUCTION.md) — config,
  CORS/rate limiting, Postgres migration, and the ops checklist.
* **Architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
