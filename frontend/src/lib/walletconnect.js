// WalletConnect v2 — the connection method mobile wallets (Core included) use.
//
// Core mobile does NOT inject a provider, so it can only connect over
// WalletConnect. This also gives every mobile wallet the "stay in your browser,
// pop out to the wallet to approve, come back connected" flow.
//
// Needs a free project id from https://reown.com (formerly WalletConnect Cloud),
// set as NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID. No card required.
//
// The SDK is lazy-loaded (dynamic import) only when someone actually connects,
// so it never weighs down the initial page load.
const FUJI_ID = 43113;
let wcProvider = null;

function projectId() {
  return (process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || '').trim();
}

export function isWalletConnectConfigured() {
  return !!projectId();
}

// Initialise (once) and open the WalletConnect modal: a QR on desktop, a wallet
// picker that deep-links into the chosen app on mobile. Resolves with the
// connected EIP-1193 provider (works with eth_requestAccounts / personal_sign).
export async function getWalletConnectProvider() {
  const pid = projectId();
  if (!pid) throw new Error('WalletConnect is not configured (missing project id).');

  if (!wcProvider) {
    const { EthereumProvider } = await import('@walletconnect/ethereum-provider');
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://veriflow-avax-chain.vercel.app';
    wcProvider = await EthereumProvider.init({
      projectId: pid,
      chains: [FUJI_ID],
      optionalChains: [FUJI_ID],
      showQrModal: true,
      rpcMap: { [FUJI_ID]: 'https://api.avax-test.network/ext/bc/C/rpc' },
      metadata: {
        name: 'VeriFlow',
        description: 'Institutional RWA Financing on Avalanche',
        url: origin,
        icons: [`${origin}/favicon.ico`],
      },
    });
  }

  await wcProvider.connect(); // opens the modal and establishes the session
  return wcProvider;
}

export async function disconnectWalletConnect() {
  if (wcProvider) {
    try {
      await wcProvider.disconnect();
    } catch {
      /* ignore */
    }
  }
}
