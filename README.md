# VeriFlow v4.0 — Institutional RWA Financing Platform

VeriFlow combines **Multi-Agent Artificial Intelligence**, **Avalanche Multi-Chain Architecture (C-Chain, X-Chain, P-Chain)**, and **Beldex ZK-Privacy** to transform verified business receivables into programmable financing opportunities.

---

## What's New in v4.0

* **Interactive 3D Glass Crystal WebGL Scene (`CrystalScene.jsx`):** Translucent faceted crystal responding smoothly to cursor magnetic parallax and vertical scroll progress.
* **Cinematic Monochrome Aesthetics:** Strict black (`#050505`), charcoal, white, and muted zinc palette with subtle film grain texture, volumetric light effects, and floating particle fields.
* **Scroll-Driven Typography & Perspective Shifts:** Headlines physical transition, scale, and pass behind 3D geometric depth layers as the user navigates down the landing page.
* **Ondo Finance–Inspired UI Cards (`glass-mono`):** Clean, high-density technical cards with subtle borders, monochrome badge indicators, and zero bright colors.

---

## Tech Stack Overview

| Layer | Component | Technology |
| :--- | :--- | :--- |
| **Frontend** | 3D WebGL Landing Page & DApp | Next.js 14, TailwindCSS, Three.js (`@react-three/fiber`), Framer Motion, Ethers.js |
| **Smart Contracts** | C-Chain EVM Vault & Fraud Registry | Solidity 0.8.20, Fuji Testnet (`Chain ID 43113`), Core Wallet |
| **Asset Engine** | X-Chain Native Token Registration | Avalanche Virtual Machine (AVM) API, Avalanche Native Tokens |
| **AI Verification** | Multi-Agent Duplicate Hash Engine | Python 3.12, FastAPI, SHA-256 Hashing (`SHA256(TaxID+Inv#+Amount)`) |
| **Privacy Layer** | Confidential Corporate Proofs | Beldex Web3.js SDK, ZK-Privacy Token Standards |

---

## Quick Start Guide

### 1. Install Backend Dependencies
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 2. Install Frontend Dependencies & Start Dev Server
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.


## Testing & Continuous Integration

Three test suites cover the stack, all runnable locally and wired into CI:

| Suite | Location | Run | What it covers |
| :--- | :--- | :--- | :--- |
| **Backend** (pytest) | `backend/` | `pytest -q` | Engine, SHA-256 fraud registry, real ZK proofs, auth + 2FA, rate limiting / headers, time-weighted yield, order book, SQLite ↔ Postgres dialect |
| **Contracts** (Hardhat) | `contracts/C-Chain/` | `npm install && npm test` | Registry (duplicate rejection, auth), vault (deposits, funding, yield claim, force-settle), marketplace (listing, lockup, buy + fee) |
| **E2E** (Playwright) | `frontend/` | `npx playwright test` | Landing, auth (register / login error / sign-out / reset), investor deposit, marketplace, subnet — against the real frontend + backend |

**CI pipeline:** `.github/workflows/ci.yml` runs all four jobs (backend, contracts,
frontend build, E2E) on every push and pull request. To activate it, push the
repo to GitHub — Actions runs automatically; the Playwright HTML report is
uploaded as a build artifact on each E2E run.


## Fast Python Package Management with `uv`

VeriFlow's Python backend integration is optimized with **`uv`**, the ultra-fast Rust-based Python package installer and resolver.

### Quick Commands using `uv`:
```bash
# 1. Install uv (if not installed)
curl -LsSf https://astral.sh/uv/install.sh | sh

# 2. Initialize virtual environment in /backend
cd backend
uv venv

# 3. Activate virtual environment
source .venv/bin/activate  # On macOS/Linux
# or .venv\Scripts\activate on Windows

# 4. Install backend dependencies in seconds
uv pip install -r requirements.txt

# 5. Run FastAPI server using uv
uv run uvicorn main:app --reload --port 8000

# 6. Run duplicate detection unit tests using uv
uv run pytest test_duplicate_detection.py
```
