# VeriFlow Architecture & Technology Integration

> **Legend:** ✅ live (deployed / running) · 🟡 simulated or ledger-mode ·
> 🔭 planned / aspirational.

## 1. Avalanche Multi-Chain Infrastructure
VeriFlow leverages the **Avalanche Primary Network** heterogeneous architecture:

* **Contract Chain (C-Chain):** ✅ **live on Fuji**
  * EVM smart contracts: `InvoiceRegistry.sol`, `InvoiceVault.sol`,
    `InvoiceMarketplace.sol`, plus the USDC stack (`MockUSDC.sol`,
    `InvoiceVaultUSDC.sol`).
  * Deployed on Fuji Testnet (`https://api.avax-test.network/ext/bc/C/rpc`, Chain ID `43113`).
  * Manages AVAX/USDC deposits, liquidity shares, loan funding, time-weighted
    yield payouts, force-settle, and the invoice-token secondary market.

* **Exchange Chain (X-Chain):** 🟡 **simulated**
  * Avalanche Virtual Machine (AVM) native tokens (`VFINV-XXXX`) with lockup /
    transfer rules. Currently modeled in the backend ledger and the on-chain
    marketplace; real AVM token broadcast is not yet wired.

* **Platform Chain (P-Chain) & Subnets:**
  * ✅ **live validator reads** — subnet/validator status is read from a real
    Fuji P-Chain RPC (`backend/pchain.py`), with a graceful fallback.
  * 🔭 **planned** — transitioning AI validator nodes onto a dedicated Avalanche
    L1 subnet.

## 2. Multi-Agent AI Engine & Duplicate Detection ✅
To stop duplicate financing fraud (double-dipping):
* `SHA256(TaxID + InvoiceNumber + Amount)` creates a deterministic cryptographic fingerprint.
* Any duplicate upload attempt triggers immediate rejection at the API and smart contract level.

## 3. AI Credit Underwriting ✅
* A deterministic multi-factor model (`backend/credit.py`) scores each receivable
  into a grade / APY / LTV with weighted factors.
* When an API key is configured, an **LLM underwriter** (`backend/credit_llm.py`)
  refines that assessment. It is provider-agnostic — **Groq**
  (OpenAI-compatible) or **Anthropic** — and falls back to the heuristic on any
  error, so the pipeline always produces a result.

## 4. ZK-Privacy Integration 🔭
* Uses **ZK-SNARKs** (zero-knowledge proofs) to mask corporate tax IDs,
  supplier margins, and client names before publishing transaction hashes to
  the public C-Chain ledger. A real Schnorr NIZK proof (`backend/zk.py`) is
  generated and verified today; the production ZK-SNARK circuit integration is
  not yet wired.
