# Deploy VeriFlow to Avalanche Fuji

> **Current status: already deployed to Fuji.** Both the native-AVAX stack and the
> USDC stack are live, and `frontend/.env.local` points at them — the app runs in
> on-chain mode today. This guide is for **redeploying** (a new key, fresh
> addresses, or a clean environment).

The Investor Pool deposit runs in **ledger (demo) mode** only when no vault
address is set in the frontend. With an address set, the vault takes **native
testnet AVAX** via `depositLiquidity()` (or USDC via the ERC-20 vault), so a
connected wallet performs a real, Snowtrace-verifiable deposit.

## 1. Get a funded Fuji key
- Create/import a wallet (Core or MetaMask), copy its private key.
- Request test AVAX for that address: https://core.app/tools/testnet-faucet/

## 2. Test the contracts first (no key needed)
```bash
cd contracts/C-Chain
npm install
npm test        # Hardhat: 26 unit tests on a local EVM
```
Covers the registry (duplicate rejection, auth), the vault (deposits, funding,
time-weighted yield accrual + claim, force-settle) and the marketplace (listing,
lockup, buy with fee + refund, holder transfer). Source in `contracts/C-Chain/test/`.

## 3. Deploy
```bash
PRIVATE_KEY=0xYOUR_FUNDED_FUJI_KEY node deploy_fuji.js
```
It compiles `InvoiceRegistry.sol`, `InvoiceVault.sol` and `InvoiceMarketplace.sol`,
deploys all three, authorizes the vault on the registry (`setVault`), and prints:
```
NEXT_PUBLIC_REGISTRY_ADDRESS=0x...
NEXT_PUBLIC_VAULT_ADDRESS=0x...
NEXT_PUBLIC_MARKETPLACE_ADDRESS=0x...
```

> No-setup alternative: paste the `.sol` files from `contracts/C-Chain/contracts/`
> into https://remix.ethereum.org, compile with 0.8.20+, deploy `InvoiceRegistry`,
> then `InvoiceVault` (constructor = the registry address), call
> `registry.setVault(vault)`, and deploy `InvoiceMarketplace(registry, feeRecipient, 50)` —
> using "Injected Provider" on the Fuji network.

## 3. Point the frontend at it
```bash
cd ../../frontend
cp .env.local.example .env.local      # if you haven't already
# set NEXT_PUBLIC_REGISTRY_ADDRESS=0x... and NEXT_PUBLIC_VAULT_ADDRESS=0x... in .env.local
npm run dev
```

## Optional: deploy the USDC (ERC-20) stack

The default vault uses **native AVAX**. For the real-stablecoin flow (deposits
via `approve` + `transferFrom`), deploy the USDC stack — a test `MockUSDC` token,
a fresh registry, and `InvoiceVaultUSDC`:

```bash
cd contracts/C-Chain
npm test                       # 26 tests incl. the USDC vault
node deploy_usdc.js            # reads deployer.key; mints 1,000,000 mUSDC to you
```

It prints:
```
NEXT_PUBLIC_REGISTRY_ADDRESS=0x...        # the USDC-stack registry
NEXT_PUBLIC_USDC_ADDRESS=0x...            # the mUSDC token
NEXT_PUBLIC_USDC_VAULT_ADDRESS=0x...      # the ERC-20 vault
```
Put these in `frontend/.env.local`; when `NEXT_PUBLIC_USDC_VAULT_ADDRESS` is set,
the Investor Pool uses the USDC vault (approve → deposit) instead of native AVAX.

---

Open `http://localhost:3000` in a browser with your wallet extension and connect:
- **Register on C-Chain** (Business Portal) sends a real `registerInvoice()` transaction.
- The **Investor Pool** switches to **Live Vault** — deposits become real on-chain
  transactions and the pool figures are read straight from the contract.

Keep your private key out of git. Never commit `.env.local`.
