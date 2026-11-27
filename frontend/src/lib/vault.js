/**
 * VeriFlow InvoiceVault integration (Avalanche Fuji C-Chain).
 *
 * The on-chain InvoiceVault takes NATIVE AVAX via depositLiquidity() (payable),
 * so testnet AVAX is the liquidity asset on Fuji. Set NEXT_PUBLIC_VAULT_ADDRESS
 * (see .env.local.example) after deploying to enable real on-chain deposits.
 */
import { ethers } from 'ethers';

export const FUJI_CHAIN_ID = 43113;
export const FUJI_CHAIN_HEX = '0xa869';
export const RPC_URL = process.env.NEXT_PUBLIC_FUJI_RPC || 'https://api.avax-test.network/ext/bc/C/rpc';
export const VAULT_ADDRESS = process.env.NEXT_PUBLIC_VAULT_ADDRESS || '';
export const EXPLORER = 'https://testnet.snowtrace.io';

export const VAULT_ABI = [
  'function depositLiquidity() payable',
  'function withdrawLiquidity(uint256 amount)',
  'function totalPoolLiquidity() view returns (uint256)',
  'function totalFinancedAmount() view returns (uint256)',
  'function providerBalances(address) view returns (uint256)',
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

/** Read live pool figures straight from the contract (null if not configured). */
export async function readPool(userAddress) {
  if (!isVaultConfigured()) return null;
  const c = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, readProvider());
  const [tvl, financed] = await Promise.all([c.totalPoolLiquidity(), c.totalFinancedAmount()]);
  let mine = 0n;
  if (userAddress) {
    try {
      mine = await c.providerBalances(userAddress);
    } catch {
      /* ignore */
    }
  }
  return {
    totalPoolLiquidity: Number(ethers.formatEther(tvl)),
    totalFinanced: Number(ethers.formatEther(financed)),
    myBalance: Number(ethers.formatEther(mine)),
  };
}

/**
 * Send a real on-chain liquidity deposit. The user signs in their own wallet.
 * `amount` is in AVAX. Returns the transaction hash.
 */
export async function depositLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const bp = browserProvider();
  if (!bp) throw new Error('No wallet detected');

  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    // Ask the wallet to switch to Fuji before depositing.
    try {
      await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet');
    }
  }

  const signer = await bp.getSigner();
  const c = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, signer);
  const tx = await c.depositLiquidity({ value: ethers.parseEther(String(amount)) });
  const receipt = await tx.wait();
  return receipt?.hash || tx.hash;
}

/** Withdraw previously-deposited liquidity (AVAX). Returns the transaction hash. */
export async function withdrawLiquidity(amount) {
  if (!isVaultConfigured()) throw new Error('Vault address not configured');
  const bp = browserProvider();
  if (!bp) throw new Error('No wallet detected');

  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet');
    }
  }

  const signer = await bp.getSigner();
  const c = new ethers.Contract(VAULT_ADDRESS, VAULT_ABI, signer);
  const tx = await c.withdrawLiquidity(ethers.parseEther(String(amount)));
  const receipt = await tx.wait();
  return receipt?.hash || tx.hash;
}

export const txUrl = (hash) => `${EXPLORER}/tx/${hash}`;
