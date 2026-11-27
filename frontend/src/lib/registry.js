/**
 * VeriFlow InvoiceRegistry integration (Avalanche Fuji C-Chain).
 *
 * Registers a verified invoice fingerprint on-chain via registerInvoice(). Set
 * NEXT_PUBLIC_REGISTRY_ADDRESS (see .env.local.example) after deploying to make
 * the "Register on C-Chain" button send a real transaction.
 */
import { ethers } from 'ethers';
import { FUJI_CHAIN_ID, FUJI_CHAIN_HEX, txUrl } from './vault';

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

// True only when a real injected wallet exists AND a registry is deployed.
export function canRegister() {
  return isRegistryConfigured() && typeof window !== 'undefined' && !!window.ethereum;
}

const GRADE_TO_SCORE = { 'Grade A': 1, 'Grade B': 2, 'Grade C': 3, 'Grade D': 4 };

/**
 * Register a verified invoice on-chain. The user signs in their own wallet.
 * `invoiceHash` is the 0x-prefixed 32-byte SHA-256 fingerprint from the API.
 * The tax ID is hashed client-side (keccak256) so the raw value never goes on-chain.
 * Returns the transaction hash.
 */
export async function registerInvoice({ invoiceHash, taxId, amount, dueDays, grade }) {
  if (!isRegistryConfigured()) throw new Error('Registry address not configured');
  if (typeof window === 'undefined' || !window.ethereum) throw new Error('No wallet detected');

  const bp = new ethers.BrowserProvider(window.ethereum);
  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet');
    }
  }

  const signer = await bp.getSigner();
  const registry = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, signer);

  const hash32 = invoiceHash.startsWith('0x') ? invoiceHash : `0x${invoiceHash}`;
  const taxIdHash = ethers.keccak256(ethers.toUtf8Bytes(taxId || 'anonymous'));
  const dueDate = Math.floor(Date.now() / 1000) + (Number(dueDays) || 30) * 86400;
  const score = GRADE_TO_SCORE[grade] || 1;

  const tx = await registry.registerInvoice(hash32, taxIdHash, BigInt(Math.round(amount)), BigInt(dueDate), score);
  const receipt = await tx.wait();
  return receipt?.hash || tx.hash;
}

export { txUrl };
