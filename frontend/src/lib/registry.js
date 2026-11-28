/**
 * VeriFlow InvoiceRegistry integration (Avalanche Fuji C-Chain).
 *
 * Registers a verified invoice fingerprint on-chain via registerInvoice(). Set
 * NEXT_PUBLIC_REGISTRY_ADDRESS (see .env.local.example) after deploying to make
 * the "Register on C-Chain" button send a real transaction.
 */
import { ethers } from 'ethers';
import { RPC_URL, txUrl } from './vault';
import { hasActiveProvider } from './activeProvider';
import { sendTx } from './sendTx';

export const REGISTRY_ADDRESS = process.env.NEXT_PUBLIC_REGISTRY_ADDRESS || '';

export const REGISTRY_ABI = [
  'function registerInvoice(bytes32 _invoiceHash, bytes32 _taxIdHash, uint256 _amount, uint256 _dueDate, uint8 _creditScore) returns (bool)',
  'function isInvoiceRegistered(bytes32 _invoiceHash) view returns (bool)',
];

export function isRegistryConfigured() {
  try {
    return ethers.isAddress(REGISTRY_ADDRESS);
  } catch {
    return false;
  }
}

// True when a registry is deployed AND a wallet is connected (injected or WC).
export function canRegister() {
  return isRegistryConfigured() && hasActiveProvider();
}

const GRADE_TO_SCORE = { 'Grade A': 1, 'Grade B': 2, 'Grade C': 3, 'Grade D': 4 };

/**
 * Register a verified invoice on-chain. The user signs in their own wallet.
 * `invoiceHash` is the 0x-prefixed 32-byte SHA-256 fingerprint from the API.
 * The tax ID is hashed client-side (keccak256) so the raw value never goes on-chain.
 * Returns the transaction hash.
 */
export async function registerInvoice({ invoiceHash, taxId, amount, dueDays, grade }) {
  if (!isRegistryConfigured()) throw new Error('On-chain registry isn’t configured for this deployment.');
  if (!hasActiveProvider()) throw new Error('No wallet connected. Connect a wallet first, then register.');

  const hash32 = invoiceHash?.startsWith('0x') ? invoiceHash : `0x${invoiceHash}`;
  const amt = Math.round(Number(amount) || 0);
  if (!(amt > 0)) throw new Error('The invoice amount must be greater than zero.');
  const taxIdHash = ethers.keccak256(ethers.toUtf8Bytes(taxId || 'anonymous'));
  const dueDate = Math.floor(Date.now() / 1000) + (Number(dueDays) || 30) * 86400;
  const score = GRADE_TO_SCORE[grade] || 1;

  // Best-effort duplicate check via the public RPC. If the RPC is unreachable/
  // rate-limited, don't block — the wallet will still submit the tx.
  try {
    const ro = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, new ethers.JsonRpcProvider(RPC_URL));
    if (await ro.isInvoiceRegistered(hash32)) {
      throw new Error('This invoice is already registered on-chain — it’s a duplicate. Change the Tax ID, Invoice # or Amount.');
    }
  } catch (e) {
    if (/already registered|duplicate/i.test(e?.message || '')) throw e;
    // read failed (RPC) — ignore and let the wallet handle it.
  }

  // Encode the call and send it straight through the wallet (no ethers estimate).
  const data = new ethers.Interface(REGISTRY_ABI).encodeFunctionData('registerInvoice', [
    hash32, taxIdHash, BigInt(amt), BigInt(dueDate), score,
  ]);
  return sendTx({ to: REGISTRY_ADDRESS, data });
}

export { txUrl };
