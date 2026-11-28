// Submit a transaction straight through the connected wallet (raw EIP-1193),
// bypassing ethers' BrowserProvider / getSigner / gas-estimation — those are the
// exact steps that fail with "could not coalesce error" on some wallets (Core)
// and when the public RPC is rate-limited. The wallet uses its own RPC to
// estimate, sign and broadcast, so this just works.
import { getActiveProvider } from './activeProvider';

const FUJI_CHAIN_ID = 43113;
const FUJI_CHAIN_HEX = '0xa869';

async function ensureFujiRaw(p) {
  let cid = null;
  try {
    cid = await p.request({ method: 'eth_chainId' });
  } catch {
    /* some wallets don't answer eth_chainId cleanly — assume it's fine */
  }
  if (cid && parseInt(cid, 16) !== FUJI_CHAIN_ID) {
    try {
      await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI_CHAIN_HEX }] });
    } catch {
      throw new Error('Switch your wallet to Avalanche Fuji Testnet, then try again.');
    }
  }
}

function friendlyTxError(e) {
  const code = e?.code ?? e?.info?.error?.code ?? e?.cause?.code;
  const msg = e?.message || e?.info?.error?.message || e?.data?.message || e?.reason || '';
  if (code === 4001 || /user rejected|user denied|rejected the request/i.test(msg)) return 'You rejected the request in your wallet.';
  if (/insufficient funds/i.test(msg)) return 'Not enough test AVAX for gas. Get some from the Fuji faucet (core.app/tools/testnet-faucet).';
  if (/already registered|duplicate/i.test(msg)) return 'This invoice is already registered on-chain — it’s a duplicate.';
  if (/execution reverted|revert|VeriFlow:/i.test(msg)) return (msg.match(/VeriFlow:[^"]*/)?.[0]) || 'The contract rejected this transaction — check the inputs and try again.';
  return msg || 'Transaction failed. Make sure your wallet is on Avalanche Fuji with test AVAX.';
}

/**
 * Send a contract call via the wallet. `gas` defaults to 500,000 (plenty for
 * these simple writes) so the wallet doesn't have to estimate. Returns the tx hash.
 */
export async function sendTx({ to, data, value = '0x0', gas = '0x7A120' }) {
  const p = getActiveProvider();
  if (!p) throw new Error('No wallet connected. Connect a wallet first.');

  await ensureFujiRaw(p);

  let from;
  try {
    const accts = await p.request({ method: 'eth_requestAccounts' });
    from = accts && accts[0];
  } catch (e) {
    throw new Error(friendlyTxError(e));
  }
  if (!from) throw new Error('No wallet account found. Unlock your wallet and try again.');

  try {
    return await p.request({
      method: 'eth_sendTransaction',
      params: [{ from, to, data, value, gas }],
    });
  } catch (e) {
    throw new Error(friendlyTxError(e));
  }
}
