/**
 * VeriFlow InvoiceRegistry integration (Avalanche Fuji C-Chain).
 *
 * Registers a verified invoice fingerprint on-chain via registerInvoice(). Set
 * NEXT_PUBLIC_REGISTRY_ADDRESS (see .env.local.example) after deploying to make
 * the "Register on C-Chain" button send a real transaction.
 */
import { ethers } from 'ethers';
import { FUJI_CHAIN_ID, FUJI_CHAIN_HEX, RPC_URL, txUrl } from './vault';
import { getActiveProvider, hasActiveProvider } from './activeProvider';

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
// Turn an EVM/ethers error into a clear, actionable message. ethers v6 often
// surfaces reverts as the opaque "could not coalesce error" — we decode the real
// cause (duplicate, bad input, rejection, gas) instead.
function friendlyEvmError(e) {
  const code = e?.code ?? e?.info?.error?.code;
  const msg =
    e?.reason ||
    e?.shortMessage ||
    e?.info?.error?.message ||
    e?.data?.message ||
    e?.message ||
    '';
  if (/already registered|duplicate/i.test(msg)) return 'This invoice is already registered on-chain — it’s a duplicate.';
  if (/amount must be greater/i.test(msg)) return 'The invoice amount must be greater than zero.';
  if (/credit score/i.test(msg)) return 'The credit grade isn’t valid for on-chain registration.';
  if (code === 4001 || code === 'ACTION_REJECTED' || /user rejected|user denied/i.test(msg)) return 'You rejected the transaction in your wallet.';
  if (/insufficient funds/i.test(msg)) return 'Not enough test AVAX for gas — get some from the Fuji faucet (core.app/tools/testnet-faucet).';
  if (/could not coalesce|network|timeout|failed to fetch|missing revert data/i.test(msg))
    return 'Couldn’t complete the transaction. Make sure your wallet is on Avalanche Fuji with some test AVAX, then try again.';
  return msg || 'On-chain registration failed. Check your wallet is on Fuji with test AVAX and try again.';
}

export async function registerInvoice({ invoiceHash, taxId, amount, dueDays, grade }) {
  if (!isRegistryConfigured()) throw new Error('On-chain registry isn’t configured for this deployment.');
  const eip1193 = getActiveProvider();
  if (!eip1193) throw new Error('No wallet connected. Connect a wallet first, then register.');

  const bp = new ethers.BrowserProvider(eip1193);
  let net;
  try {
    net = await bp.getNetwork();
  } catch (e) {
    throw new Error(friendlyEvmError(e));
  }
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await eip1193.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet, then try again.');
    }
  }

  let signer;
  try {
    signer = await bp.getSigner();
  } catch (e) {
    throw new Error(friendlyEvmError(e));
  }
  const registry = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, signer);
  // Reads/simulation go through the PUBLIC Fuji RPC, not the wallet — some
  // wallets (Core especially) return malformed eth_call responses that ethers
  // can't parse ("could not coalesce error"). The wallet is used only to SEND.
  const roRegistry = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, new ethers.JsonRpcProvider(RPC_URL));

  const hash32 = invoiceHash?.startsWith('0x') ? invoiceHash : `0x${invoiceHash}`;
  const amt = Math.round(Number(amount) || 0);
  if (!(amt > 0)) throw new Error('The invoice amount must be greater than zero.');
  const taxIdHash = ethers.keccak256(ethers.toUtf8Bytes(taxId || 'anonymous'));
  const dueDate = Math.floor(Date.now() / 1000) + (Number(dueDays) || 30) * 86400;
  const score = GRADE_TO_SCORE[grade] || 1;
  const args = [hash32, taxIdHash, BigInt(amt), BigInt(dueDate), score];

  // Already on-chain? Surface it plainly instead of letting the contract revert.
  try {
    if (await roRegistry.isInvoiceRegistered(hash32)) {
      throw new Error('This invoice is already registered on-chain — it’s a duplicate.');
    }
  } catch (e) {
    if (/already registered|duplicate/i.test(e?.message || '')) throw e;
    // read failed for another reason — continue; the send will report it.
  }

  // Dry-run over the public RPC so a revert gives a clean reason.
  try {
    await roRegistry.registerInvoice.staticCall(...args, { from: await signer.getAddress() });
  } catch (e) {
    throw new Error(friendlyEvmError(e));
  }

  // Send with an explicit gas limit so ethers doesn't ask the wallet to estimate
  // gas (another source of "could not coalesce error" with some wallets).
  try {
    const tx = await registry.registerInvoice(...args, { gasLimit: 400000n });
    const receipt = await tx.wait();
    return receipt?.hash || tx.hash;
  } catch (e) {
    throw new Error(friendlyEvmError(e));
  }
}

export { txUrl };
