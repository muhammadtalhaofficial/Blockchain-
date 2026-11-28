/**
 * VeriFlow InvoiceVault integration (Avalanche Fuji C-Chain).
 *
 * The on-chain InvoiceVault takes NATIVE AVAX via depositLiquidity() (payable),
 * so testnet AVAX is the liquidity asset on Fuji. Set NEXT_PUBLIC_VAULT_ADDRESS
 * (see .env.local.example) after deploying to enable real on-chain actions.
 */
import { ethers } from 'ethers';
import { getActiveProvider, hasActiveProvider } from './activeProvider';
import { sendTx } from './sendTx';

export const FUJI_CHAIN_ID = 43113;
export const FUJI_CHAIN_HEX = '0xa869';
export const RPC_URL = process.env.NEXT_PUBLIC_FUJI_RPC || 'https://api.avax-test.network/ext/bc/C/rpc';
// Defaults to the deployed native-AVAX vault on Fuji so the pool works without
// extra env config. Override with NEXT_PUBLIC_VAULT_ADDRESS.
export const VAULT_ADDRESS = process.env.NEXT_PUBLIC_VAULT_ADDRESS || '0x37Ce44ed2139e8730afe8a4aAa44f79B9Ee95DD2';
// Optional ERC-20 (USDC) vault — when set, the pool uses USDC instead of AVAX.
export const USDC_VAULT_ADDRESS = process.env.NEXT_PUBLIC_USDC_VAULT_ADDRESS || '';
export const USDC_ADDRESS = process.env.NEXT_PUBLIC_USDC_ADDRESS || '';
export const EXPLORER = 'https://testnet.snowtrace.io';

export const VAULT_ABI = [
  'function depositLiquidity() payable',
  'function withdrawLiquidity(uint256 amount)',
  'function claimYield() returns (uint256)',
  'function fundInvoice(bytes32 invoiceHash)',
  'function repayInvoice(bytes32 invoiceHash) payable',
  'function totalPoolLiquidity() view returns (uint256)',
  'function totalFinancedAmount() view returns (uint256)',
  'function providerBalances(address) view returns (uint256)',
  'function pendingYield(address) view returns (uint256)',
  'function fundedInvoiceAmounts(bytes32) view returns (uint256)',
  'function owner() view returns (address)',
];

export function isVaultConfigured() {
  try {
    return ethers.isAddress(VAULT_ADDRESS);
  } catch {
    return false;
  }
}

// True when a vault is deployed AND a wallet is connected (injected or WC).
export function canTransact() {
  return isVaultConfigured() && hasActiveProvider();
}

function readProvider() {
  return new ethers.JsonRpcProvider(RPC_URL);
}
// Use the wallet the user actually connected with, not a bare window.ethereum.
function browserProvider() {
  const eip1193 = getActiveProvider();
  if (!eip1193) return null;
  return new ethers.BrowserProvider(eip1193);
}

/** Ensure the wallet is on Fuji, then return a signer-bound vault contract. */
export async function ensureFujiAnd(address = VAULT_ADDRESS, abi = VAULT_ABI) {
  const eip1193 = getActiveProvider();
  if (!eip1193) throw new Error('No wallet connected. Connect a wallet first.');
  const bp = new ethers.BrowserProvider(eip1193);
  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await eip1193.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: FUJI_CHAIN_HEX }],
      });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet');
    }
  }
  const signer = await bp.getSigner();
  return new ethers.Contract(address, abi, signer);
}

const hash32 = (h) => (h.startsWith('0x') ? h : `0x${h}`);
const sent = async (tx) => {
  const receipt = await tx.wait();
  return receipt?.hash || tx.hash;
};

/** Read live pool figures straight from the contract (null if not configured). */
export async function readPool(userAddress) {
  if (!isVaultConfigured()) return null;
  const c = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, readProvider());
  const [tvl, financed] = await Promise.all([c.totalPoolLiquidity(), c.totalFinancedAmount()]);
  let mine = 0n;
  let pending = 0n;
  if (userAddress) {
    try {
      [mine, pending] = await Promise.all([c.providerBalances(userAddress), c.pendingYield(userAddress)]);
    } catch {
      /* ignore */
    }
  }
  return {
    totalPoolLiquidity: Number(ethers.formatEther(tvl)),
    totalFinanced: Number(ethers.formatEther(financed)),
    myBalance: Number(ethers.formatEther(mine)),
    pendingYield: Number(ethers.formatEther(pending)),
  };
}

// Encode a vault call once and submit it straight through the wallet.
const iface = new ethers.Interface(VAULT_ABI);
const toHex = (wei) => '0x' + BigInt(wei).toString(16);

/** Deposit liquidity (AVAX). Returns the transaction hash. */
export async function depositLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const data = iface.encodeFunctionData('depositLiquidity', []);
  return sendTx({ to: VAULT_ADDRESS, data, value: toHex(ethers.parseEther(String(amount))) });
}

/** Withdraw previously-deposited liquidity (AVAX). Returns the transaction hash. */
export async function withdrawLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const data = iface.encodeFunctionData('withdrawLiquidity', [ethers.parseEther(String(amount))]);
  return sendTx({ to: VAULT_ADDRESS, data });
}

/** Claim accrued yield to the connected wallet (real on-chain payout). */
export async function claimYield() {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const data = iface.encodeFunctionData('claimYield', []);
  return sendTx({ to: VAULT_ADDRESS, data });
}

/**
 * Fund a registered invoice from the pool (owner-only on-chain). The connected
 * wallet must be the vault owner, or the transaction reverts.
 */
export async function fundInvoice(invoiceHash) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const c = await ensureFujiAnd();
  return sent(await c.fundInvoice(hash32(invoiceHash)));
}

/**
 * Repay a funded invoice (principal + interest) in AVAX. `interestBps` is the
 * annual APY in basis points; monthly interest = principal * apy / 12.
 */
export async function repayInvoice(invoiceHash, apyPercent = 8.5) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const read = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, readProvider());
  const principal = await read.fundedInvoiceAmounts(hash32(invoiceHash));
  if (principal === 0n) throw new Error('Invoice is not funded on-chain');
  // monthly interest = principal * apy% / 12, in integer wei.
  const interest = (principal * BigInt(Math.round(apyPercent * 100))) / 120000n;
  const c = await ensureFujiAnd();
  return sent(await c.repayInvoice(hash32(invoiceHash), { value: principal + interest }));
}

/** The vault owner address (who may call fundInvoice). */
export async function vaultOwner() {
  if (!isVaultConfigured()) return null;
  try {
    const c = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, readProvider());
    return await c.owner();
  } catch {
    return null;
  }
}

export const txUrl = (hash) => `${EXPLORER}/tx/${hash}`;
