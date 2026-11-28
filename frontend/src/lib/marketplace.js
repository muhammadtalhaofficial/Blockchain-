/**
 * VeriFlow InvoiceMarketplace integration (Avalanche Fuji C-Chain).
 *
 * On-chain secondary market for tokenized receivables. Set
 * NEXT_PUBLIC_MARKETPLACE_ADDRESS after deploying to enable real trades.
 * Only invoices that are Funded on-chain (registry status) are tradable.
 */
import { ethers } from 'ethers';
import { RPC_URL, EXPLORER, ensureFujiAnd, txUrl } from './vault';
import { hasActiveProvider } from './activeProvider';

export const MARKETPLACE_ADDRESS = process.env.NEXT_PUBLIC_MARKETPLACE_ADDRESS || '';

export const MARKETPLACE_ABI = [
  'function list(bytes32 invoiceHash, uint256 price) returns (uint256)',
  'function buy(uint256 id) payable',
  'function cancel(uint256 id)',
  'function nextListingId() view returns (uint256)',
  'function listings(uint256) view returns (uint256 id, bytes32 invoiceHash, address seller, uint256 price, uint8 status, address buyer)',
  'function tokenHolder(bytes32) view returns (address)',
  'function openListingOf(bytes32) view returns (uint256)',
];

export function isMarketplaceConfigured() {
  try {
    return ethers.isAddress(MARKETPLACE_ADDRESS);
  } catch {
    return false;
  }
}

// True when a marketplace is deployed AND a wallet is connected.
export function canTradeOnchain() {
  return isMarketplaceConfigured() && hasActiveProvider();
}

const readProvider = () => new ethers.JsonRpcProvider(RPC_URL);
const hash32 = (h) => (h.startsWith('0x') ? h : `0x${h}`);
const market = (signerOrProvider) => new ethers.Contract(MARKETPLACE_ADDRESS, MARKETPLACE_ABI, signerOrProvider);
const sent = async (tx) => {
  const r = await tx.wait();
  return r?.hash || tx.hash;
};

/** List a funded receivable token at `priceAvax` (AVAX). Returns the tx hash. */
export async function listToken(invoiceHash, priceAvax) {
  if (!isMarketplaceConfigured()) throw new Error('Marketplace not configured');
  const c = await ensureFujiAnd(MARKETPLACE_ADDRESS, MARKETPLACE_ABI);
  return sent(await c.list(hash32(invoiceHash), ethers.parseEther(String(priceAvax))));
}

/** Buy an open listing, paying its on-chain price. Returns the tx hash. */
export async function buyListing(id) {
  if (!isMarketplaceConfigured()) throw new Error('Marketplace not configured');
  const price = (await market(readProvider()).listings(id)).price;
  const c = await ensureFujiAnd(MARKETPLACE_ADDRESS, MARKETPLACE_ABI);
  return sent(await c.buy(id, { value: price }));
}

/** Cancel one of your open listings. Returns the tx hash. */
export async function cancelListing(id) {
  if (!isMarketplaceConfigured()) throw new Error('Marketplace not configured');
  const c = await ensureFujiAnd(MARKETPLACE_ADDRESS, MARKETPLACE_ABI);
  return sent(await c.cancel(id));
}

/** Resolve the open on-chain listing id for an invoice hash (0 if none). */
export async function openListingId(invoiceHash) {
  if (!isMarketplaceConfigured()) return 0;
  const id = await market(readProvider()).openListingOf(hash32(invoiceHash));
  return Number(id);
}

/** Buy the open listing for a given invoice hash (ledger ids differ from chain ids). */
export async function buyByHash(invoiceHash) {
  const id = await openListingId(invoiceHash);
  if (!id) throw new Error('No open on-chain listing for this token');
  return buyListing(id);
}

/** Cancel the open listing for a given invoice hash. */
export async function cancelByHash(invoiceHash) {
  const id = await openListingId(invoiceHash);
  if (!id) throw new Error('No open on-chain listing for this token');
  return cancelListing(id);
}

/** Read all open listings straight from the contract. */
export async function readOpenListings() {
  if (!isMarketplaceConfigured()) return [];
  const c = market(readProvider());
  const next = Number(await c.nextListingId());
  const out = [];
  for (let id = 1; id < next; id += 1) {
    try {
      const l = await c.listings(id);
      if (Number(l.status) === 0) {
        // 0 = Open
        out.push({
          id,
          invoice_hash: l.invoiceHash,
          seller: l.seller,
          price: Number(ethers.formatEther(l.price)),
        });
      }
    } catch {
      /* skip */
    }
  }
  return out;
}

export { txUrl, EXPLORER };
