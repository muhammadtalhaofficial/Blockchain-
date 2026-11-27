/**
 * VeriFlow InvoiceVault integration (Avalanche Fuji C-Chain).
 *
 * The on-chain InvoiceVault takes NATIVE AVAX via depositLiquidity() (payable),
 * so testnet AVAX is the liquidity asset on Fuji. Set NEXT_PUBLIC_VAULT_ADDRESS
 * (see .env.local.example) after deploying to enable real on-chain actions.
 */
import { ethers } from 'ethers';

export const FUJI_CHAIN_ID = 43113;
export const FUJI_CHAIN_HEX = '0xa869';
export const RPC_URL = process.env.NEXT_PUBLIC_FUJI_RPC || 'https://api.avax-test.network/ext/bc/C/rpc';
export const VAULT_ADDRESS = process.env.NEXT_PUBLIC_VAULT_ADDRESS || '';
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

// True only when a real injected wallet exists AND a vault is deployed/configured.
export function canTransact() {
  return isVaultConfigured() && typeof window !== 'undefined' && !!window.ethereum;
}

function readProvider() {
  return new ethers.JsonRpcProvider(RPC_URL);
}
function browserProvider() {
  if (typeof window === 'undefined' || !window.ethereum) return null;
  return new ethers.BrowserProvider(window.ethereum);
}

/** Ensure the wallet is on Fuji, then return a signer-bound vault contract. */
export async function ensureFujiAnd(address = VAULT_ADDRESS, abi = VAULT_ABI) {
  const bp = browserProvider();
  if (!bp) throw new Error('No wallet detected');
  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await window.ethereum.request({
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

/** Deposit liquidity (AVAX). Returns the transaction hash. */
export async function depositLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const c = await ensureFujiAnd();
  return sent(await c.depositLiquidity({ value: ethers.parseEther(String(amount)) }));
}

/** Withdraw previously-deposited liquidity (AVAX). Returns the transaction hash. */
export async function withdrawLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const c = await ensureFujiAnd();
  return sent(await c.withdrawLiquidity(ethers.parseEther(String(amount))));
}

/** Claim accrued yield to the connected wallet (real on-chain payout). */
export async function claimYield() {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const c = await ensureFujiAnd();
  return sent(await c.claimYield());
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
