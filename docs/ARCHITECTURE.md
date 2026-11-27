# VeriFlow Architecture & Technology Integration

## 1. Avalanche Multi-Chain Infrastructure
VeriFlow leverages the **Avalanche Primary Network** heterogeneous architecture:

* **Contract Chain (C-Chain):**
  * EVM Smart Contracts (`InvoiceRegistry.sol` and `InvoiceVault.sol`).
  * Deployed on Fuji Testnet (`https://api.avax-test.network/ext/bc/C/rpc`, Chain ID `43113`).
  * Manages USDC deposits, liquidity shares, loan distribution, and automated repayment triggers.

* **Exchange Chain (X-Chain):**
  * Avalanche Virtual Machine (AVM) Native Tokens (`VFINV-XXXX`).
  * Native transfer rules enforce lockup periods and trading restrictions on smart assets without smart contract gas overhead.

* **Platform Chain (P-Chain) & Subnets:**
  * Scaling path to transition AI validator nodes onto dedicated Avalanche L1 Subnets.

## 2. Multi-Agent AI Engine & Duplicate Detection
To stop duplicate financing fraud (double-dipping):
* `SHA256(TaxID + InvoiceNumber + Amount)` creates a deterministic cryptographic fingerprint.
* Any duplicate upload attempt triggers immediate rejection at the API and smart contract level.

## 3. Beldex Privacy Integration
* Integrates **Beldex ZK-SNARK** framework to mask corporate tax IDs, supplier margins, and client names prior to publishing transaction hashes to public C-Chain ledgers.
