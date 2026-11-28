/**
 * VeriFlow InvoiceVaultUSDC integration (Avalanche Fuji C-Chain).
 *
 * The ERC-20 variant of the pool: liquidity is a 6-decimal USDC token. Deposits
 * are a two-step approve + depositLiquidity flow. Set NEXT_PUBLIC_USDC_VAULT_ADDRESS
 * and NEXT_PUBLIC_USDC_ADDRESS to enable it (see .env.local.example).
 */
import { ethers } from 'ethers';
import {
  FUJI_CHAIN_ID, FUJI_CHAIN_HEX, RPC_URL, USDC_VAULT_ADDRESS, USDC_ADDRESS, txUrl,
} from './vault';
import { getActiveProvider, hasActiveProvider } from './activeProvider';

const DECIMALS = 6;
const toUnits = (n) => ethers.parseUnits(String(n), DECIMALS);
const fromUnits = (n) => Number(ethers.formatUnits(n, DECIMALS));

export const USDC_VAULT_ABI = [
  'function depositLiquidity(uint256 amount)',
  'function withdrawLiquidity(uint256 amount)',
  'function claimYield() returns (uint256)',
  'function totalPoolLiquidity() view returns (uint256)',
  'function totalFinancedAmount() view returns (uint256)',
  'function providerBalances(address) view returns (uint256)',
  'function pendingYield(address) view returns (uint256)',
];

export const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function mint(address to, uint256 amount)',
];

export function isUsdcVaultConfigured() {
  try {
    return ethers.isAddress(USDC_VAULT_ADDRESS) && ethers.isAddress(USDC_ADDRESS);
  } catch {
    return false;
  }
}

export function canTransactUsdc() {
  return isUsdcVaultConfigured() && hasActiveProvider();
}

const readProvider = () => new ethers.JsonRpcProvider(RPC_URL);
const sent = async (tx) => {
  const r = await tx.wait();
  return r?.hash || tx.hash;
};

async function signerContracts() {
  const eip1193 = getActiveProvider();
  if (!eip1193) throw new Error('No wallet connected. Connect a wallet first.');
  const bp = new ethers.BrowserProvider(eip1193);
  const net = await bp.getNetwork();
  if (Number(net.chainId) !== FUJI_CHAIN_ID) {
    try {
      await eip1193.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet');
    }
  }
  const signer = await bp.getSigner();
  return {
    signer,
    vault: new ethers.Contract(USDC_VAULT_ADDRESS, USDC_VAULT_ABI, signer),
    token: new ethers.Contract(USDC_ADDRESS, ERC20_ABI, signer),
  };
}

/** Read live USDC pool figures (null if not configured). */
export async function readPoolUsdc(userAddress) {
  if (!isUsdcVaultConfigured()) return null;
  const vault = new ethers.Contract(USDC_VAULT_ADDRESS, USDC_VAULT_ABI, readProvider());
  const token = new ethers.Contract(USDC_ADDRESS, ERC20_ABI, readProvider());
  const [tvl, financed] = await Promise.all([vault.totalPoolLiquidity(), vault.totalFinancedAmount()]);
  let mine = 0n;
  let pending = 0n;
  let wallet = 0n;
  if (userAddress) {
    try {
      [mine, pending, wallet] = await Promise.all([
        vault.providerBalances(userAddress),
        vault.pendingYield(userAddress),
        token.balanceOf(userAddress),
      ]);
    } catch {
      /* ignore */
    }
  }
  return {
    totalPoolLiquidity: fromUnits(tvl),
    totalFinanced: fromUnits(financed),
    myBalance: fromUnits(mine),
    pendingYield: fromUnits(pending),
    walletUsdc: fromUnits(wallet),
  };
}

/** Deposit USDC: approve (if needed) then depositLiquidity. Returns the deposit tx hash. */
export async function depositUsdc(amount) {
  const { signer, vault, token } = await signerContracts();
  const want = toUnits(amount);
  const me = await signer.getAddress();
  const allowance = await token.allowance(me, USDC_VAULT_ADDRESS);
  if (allowance < want) {
    await (await token.approve(USDC_VAULT_ADDRESS, want)).wait();
  }
  return sent(await vault.depositLiquidity(want));
}

export async function withdrawUsdc(amount) {
  const { vault } = await signerContracts();
  return sent(await vault.withdrawLiquidity(toUnits(amount)));
}

export async function claimYieldUsdc() {
  const { vault } = await signerContracts();
  return sent(await vault.claimYield());
}

/** Mint test mUSDC to the connected wallet (test faucet). */
export async function mintTestUsdc(amount) {
  const { signer, token } = await signerContracts();
  const me = await signer.getAddress();
  return sent(await token.mint(me, toUnits(amount)));
}

export { txUrl };
