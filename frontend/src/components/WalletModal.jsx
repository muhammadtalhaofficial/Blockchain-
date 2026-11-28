import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, ArrowUpRight, Loader2, LogOut, Wallet, Search, Globe, ShieldCheck, RefreshCw } from 'lucide-react';
import { requestAccounts, authenticate } from '../lib/walletAuth';
import { getWalletConnectProvider, isWalletConnectConfigured } from '../lib/walletconnect';

// Avalanche Fuji Testnet (chain id 43113 = 0xa869)
const FUJI = {
  chainId: '0xa869',
  chainName: 'Avalanche Fuji Testnet',
  nativeCurrency: { name: 'Avalanche', symbol: 'AVAX', decimals: 18 },
  rpcUrls: ['https://api.avax-test.network/ext/bc/C/rpc'],
  blockExplorerUrls: ['https://testnet.snowtrace.io/'],
};

function pick(flag) {
  if (typeof window === 'undefined') return null;
  const e = window.ethereum;
  if (!e) return null;
  if (Array.isArray(e.providers) && e.providers.length) return e.providers.find((p) => p && p[flag]) || null;
  return e[flag] ? e : null;
}
const legacy = (fn) => {
  if (typeof window === 'undefined') return null;
  try {
    return fn() || null;
  } catch {
    return null;
  }
};
const L = (id) => `/wallets/${id}.png`;

// The five the user asked for are `featured` (shown first). The rest cover
// wallets used around the world, plus a generic "Browser Wallet" catch-all.
const WALLETS = [
  { id: 'core', name: 'Core', featured: true, color: '#E84142', letter: 'C', logo: L('core'), url: 'https://core.app/', rdns: ['app.core.extension'], legacy: () => legacy(() => window.avalanche || (window.ethereum?.isAvalanche && window.ethereum)) },
  { id: 'metamask', name: 'MetaMask', featured: true, color: '#F6851B', letter: 'M', logo: L('metamask'), url: 'https://metamask.io/', rdns: ['io.metamask', 'io.metamask.flask'], legacy: () => legacy(() => pick('isMetaMask')) },
  { id: 'trust', name: 'Trust Wallet', featured: true, color: '#3375BB', letter: 'T', logo: L('trust'), url: 'https://trustwallet.com/', rdns: ['com.trustwallet.app'], legacy: () => legacy(() => window.trustwallet || pick('isTrust')) },
  { id: 'bitget', name: 'Bitget Wallet', featured: true, color: '#00E4C0', letter: 'B', logo: L('bitget'), url: 'https://web3.bitget.com/', rdns: ['com.bitget.web3'], legacy: () => legacy(() => window.bitkeep?.ethereum || window.bitgetWallet) },
  { id: 'walletconnect', name: 'WalletConnect', featured: true, color: '#3B99FC', letter: 'W', logo: L('walletconnect'), url: 'https://walletconnect.network/', wc: true, rdns: [], legacy: () => null },

  { id: 'injected', name: 'Browser Wallet', color: '#71717A', letter: 'B', globe: true, rdns: [], legacy: () => legacy(() => window.ethereum) },
  { id: 'coinbase', name: 'Coinbase Wallet', color: '#0052FF', letter: 'C', logo: L('coinbase'), url: 'https://www.coinbase.com/wallet', rdns: ['com.coinbase.wallet'], legacy: () => legacy(() => window.coinbaseWalletExtension || pick('isCoinbaseWallet')) },
  { id: 'okx', name: 'OKX Wallet', color: '#1A1A1A', letter: 'O', logo: L('okx'), url: 'https://www.okx.com/web3', rdns: ['com.okex.wallet'], legacy: () => legacy(() => window.okxwallet) },
  { id: 'rabby', name: 'Rabby', color: '#7084FF', letter: 'R', logo: L('rabby'), url: 'https://rabby.io/', rdns: ['io.rabby'], legacy: () => legacy(() => pick('isRabby')) },
  { id: 'rainbow', name: 'Rainbow', color: '#174299', letter: 'R', logo: L('rainbow'), url: 'https://rainbow.me/', rdns: ['me.rainbow'], legacy: () => legacy(() => pick('isRainbow')) },
  { id: 'phantom', name: 'Phantom', color: '#AB9FF2', letter: 'P', logo: L('phantom'), url: 'https://phantom.app/', rdns: ['app.phantom'], legacy: () => legacy(() => window.phantom?.ethereum) },
  { id: 'zerion', name: 'Zerion', color: '#2461ED', letter: 'Z', logo: L('zerion'), url: 'https://zerion.io/', rdns: ['io.zerion.wallet'], legacy: () => legacy(() => pick('isZerion')) },
  { id: 'okok', name: 'OneKey', color: '#00B812', letter: 'O', logo: L('onekey'), url: 'https://onekey.so/', rdns: ['so.onekey.app.wallet'], legacy: () => legacy(() => window.$onekey?.ethereum) },
  { id: 'brave', name: 'Brave Wallet', color: '#FB542B', letter: 'B', logo: L('brave'), url: 'https://brave.com/wallet/', rdns: ['com.brave.wallet'], legacy: () => legacy(() => pick('isBraveWallet')) },
  { id: 'exodus', name: 'Exodus', color: '#1F2033', letter: 'E', logo: L('exodus'), url: 'https://www.exodus.com/', rdns: ['com.exodus.web3-wallet'], legacy: () => legacy(() => window.exodus?.ethereum) },
  { id: 'ledger', name: 'Ledger', color: '#000000', letter: 'L', logo: L('ledger'), url: 'https://www.ledger.com/', rdns: ['com.ledger'], legacy: () => null },
  { id: 'safe', name: 'Safe', color: '#12FF80', letter: 'S', logo: L('safe'), url: 'https://safe.global/', rdns: ['global.safe'], legacy: () => null },
  { id: 'oneinch', name: '1inch Wallet', color: '#1B314F', letter: '1', logo: L('oneinch'), url: 'https://1inch.io/wallet/', rdns: ['io.1inch.wallet'], legacy: () => null },
  { id: 'imtoken', name: 'imToken', color: '#11C4D1', letter: 'i', logo: L('imtoken'), url: 'https://token.im/', rdns: ['im.token'], legacy: () => legacy(() => pick('isImToken')) },
  { id: 'argent', name: 'Argent', color: '#FF875B', letter: 'A', logo: L('argent'), url: 'https://www.argent.xyz/', rdns: ['xyz.argent'], legacy: () => null },
];

// ── Mobile wallet handling ──────────────────────────────────────────────────
// Phones have no browser extension. The standard flow is to deep-link into the
// wallet app's built-in browser, where the wallet IS injected — then the normal
// connect works and the connected state shows on the page (inside that browser).
const isMobile = () =>
  typeof navigator !== 'undefined' && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);

const hasInjected = () => typeof window !== 'undefined' && !!window.ethereum;

// Deep link that opens THIS page inside the given wallet app's in-app browser.
// Returns null for wallets without a reliable link (we show instructions instead).
function mobileDeepLink(walletId) {
  if (typeof window === 'undefined') return null;
  const host = window.location.host + window.location.pathname.replace(/\/$/, '');
  const full = encodeURIComponent(window.location.href);
  switch (walletId) {
    case 'metamask':
      return `https://metamask.app.link/dapp/${host}`;
    case 'coinbase':
      return `https://go.cb-w.com/dapp?cb_url=${full}`;
    case 'trust':
      return `https://link.trustwallet.com/open_url?coin_id=60&url=${full}`;
    case 'rainbow':
      return `https://rnbwapp.com/dapp?url=${full}`;
    default:
      return null; // Core, Bitget, etc. — open the page in the app's browser manually
  }
}

async function ensureFuji(provider) {
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: FUJI.chainId }] });
  } catch (e) {
    if (e && (e.code === 4902 || e.code === -32603)) {
      try {
        await provider.request({ method: 'wallet_addEthereumChain', params: [FUJI] });
      } catch {
        /* declined — connection still stands */
      }
    }
  }
}

function WalletIcon({ w, iconOverride }) {
  const [err, setErr] = useState(false);
  const src = iconOverride || w.logo;
  if (w.globe) {
    return (
      <span className="w-9 h-9 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-zinc-300 shrink-0">
        <Globe size={18} strokeWidth={1.6} />
      </span>
    );
  }
  if (src && !err) {
    return <img src={src} alt={w.name} className="w-9 h-9 rounded-lg object-contain bg-white/5 shrink-0" onError={() => setErr(true)} />;
  }
  return (
    <span
      className="w-9 h-9 rounded-lg flex items-center justify-center text-white text-sm font-bold shrink-0"
      style={{ background: `linear-gradient(135deg, ${w.color}, ${w.color}aa)` }}
    >
      {w.letter}
    </span>
  );
}

export default function WalletModal({ isOpen, onClose, onConnected, onDisconnect, onSwitch, walletAddress, walletName }) {
  const [connecting, setConnecting] = useState(null);
  const [step, setStep] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [, force] = useState(0);
  const discovered = useRef({}); // rdns -> { provider, icon }

  // EIP-6963: wallets announce themselves with their real icon + provider.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onAnnounce = (event) => {
      const { info, provider } = event.detail || {};
      if (info?.rdns) {
        discovered.current[info.rdns] = { provider, icon: info.icon };
        force((n) => n + 1);
      }
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, [isOpen]);

  const found = (w) => {
    for (const r of w.rdns) if (discovered.current[r]) return discovered.current[r];
    const l = w.legacy();
    return l ? { provider: l, icon: null } : null;
  };

  const connect = async (w) => {
    setConnecting(w.id);
    setError(null);
    setStep(null);
    // Plain local (NOT React state) so the catch reads the true current phase.
    let phase = 'init';
    let provider = null;
    try {
      const hit = found(w);
      // A named wallet must use ITS OWN provider. Only the generic "Browser
      // Wallet" (injected) may use the ambient window.ethereum — otherwise
      // clicking e.g. MetaMask would silently drive whatever wallet owns
      // window.ethereum (often Core), which looks broken.
      provider = hit?.provider || null;
      if (!provider && w.id === 'injected' && typeof window !== 'undefined') {
        provider = window.ethereum || null;
      }

      // No injected provider for this wallet — decide how to connect.
      if (!provider) {
        const onMobile = isMobile() && !hasInjected();
        const link = onMobile ? mobileDeepLink(w.id) : null;

        // 1. Mobile wallet with its OWN app deep link (MetaMask/Trust/Coinbase/
        //    Rainbow) → open that app directly. No WalletConnect needed.
        if (link) {
          setStep(`Opening ${w.name}…`);
          window.location.href = link;
          return;
        }

        // 2. The WalletConnect tile, or a mobile wallet with no direct deep link
        //    (Core, Bitget, …) → use WalletConnect when it's configured. Core
        //    mobile can ONLY connect this way.
        if (w.wc || onMobile) {
          if (isWalletConnectConfigured()) {
            setStep('Opening WalletConnect — choose your wallet and approve…');
            phase = 'walletconnect';
            provider = await getWalletConnectProvider();
          } else {
            setError(
              onMobile
                ? `${w.name} on mobile needs WalletConnect, which isn’t set up yet. For now use MetaMask, Trust or Coinbase — they open their app directly.`
                : 'WalletConnect isn’t set up yet. Connect with a browser-extension wallet (Core, MetaMask…).',
            );
            return;
          }
        }

        // 3. Desktop with no extension and not WalletConnect.
        if (!provider) {
          setError(`${w.name} isn’t detected. Install its browser extension, then refresh this page.`);
          return;
        }
      }

      setStep('Approve the connection in your wallet…');
      phase = 'eth_requestAccounts';
      const accounts = await requestAccounts(provider);
      if (!accounts || !accounts[0]) {
        setError(`${w.name}: no account was authorized. Open the wallet, unlock it, and try again.`);
        return;
      }
      // Sign while the account authorization is fresh (before any chain switch).
      // authenticate() is best-effort: it returns verified:false (not an error)
      // if the wallet refuses the signature, so a wallet quirk never blocks a
      // real connection. It throws only if the user actively rejects.
      setStep('Sign the authentication request to continue…');
      phase = 'personal_sign';
      const auth = await authenticate(provider, accounts[0]);
      // Move the wallet onto Fuji for the actual on-chain actions.
      phase = 'wallet_switchEthereumChain';
      setStep('Switching your wallet to Avalanche Fuji…');
      await ensureFuji(provider);
      onConnected(auth.address, w.name, provider);
      return;
    } catch (e) {
      // Log the full error + the accounts the provider reports, so a 4100 at
      // personal_sign reveals whether we're signing through the wrong provider.
      let reported = 'unknown';
      try {
        reported = await provider?.request({ method: 'eth_accounts' });
      } catch {
        /* ignore */
      }
      // eslint-disable-next-line no-console
      console.error(
        `[VeriFlow wallet connect] ${w.name} failed at phase "${phase}". provider.eth_accounts =`,
        reported,
        '| error:',
        e,
      );
      const rejected = e?.code === 4001 || e?.code === 'ACTION_REJECTED' || /user rejected|user denied/i.test(e?.message || '');
      const rawCode = e?.code ?? e?.info?.error?.code ?? e?.cause?.code;
      const code = rawCode !== undefined && rawCode !== null ? ` [code ${rawCode}]` : '';
      const msg = rejected ? 'request rejected in wallet' : e?.shortMessage || e?.reason || e?.message || 'connection failed';
      setError(`${w.name}: ${msg}${code} (at ${phase})`);
    } finally {
      setConnecting(null);
      setStep(null);
    }
  };

  const short = walletAddress ? `${walletAddress.slice(0, 6)} ${walletAddress.slice(-4)}` : '';
  const q = query.trim().toLowerCase();
  const matches = (w) => !q || w.name.toLowerCase().includes(q);
  const featured = WALLETS.filter((w) => w.featured && matches(w));
  const others = WALLETS.filter((w) => !w.featured && matches(w));

  const Row = (w) => {
    const hit = found(w);
    const det = !!hit || (w.globe && typeof window !== 'undefined' && !!window.ethereum);
    const busy = connecting === w.id;
    return (
      <button
        key={w.id}
        onClick={() => connect(w)}
        disabled={busy}
        className="group flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/25 p-3 transition-all text-left disabled:opacity-60 w-full"
      >
        <WalletIcon w={w} iconOverride={hit?.icon} />
        <span className="flex-1 text-sm font-medium text-white">{w.name}</span>
        {busy ? (
          <Loader2 size={15} className="animate-spin text-zinc-400" />
        ) : w.soon ? (
          <span className="text-[10px] font-medium uppercase tracking-wide text-amber-300/80 border border-amber-400/25 bg-amber-400/5 rounded px-1.5 py-0.5">Available soon</span>
        ) : det ? (
          <span className="flex items-center gap-1 text-[11px] text-emerald-400"><Check size={13} /> Detected</span>
        ) : isMobile() ? (
          <span className="flex items-center gap-0.5 text-[11px] text-zinc-500">Open app <ArrowUpRight size={12} /></span>
        ) : w.wc ? (
          <span className="text-[11px] text-zinc-500">Scan / app</span>
        ) : w.url ? (
          <a href={w.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="flex items-center gap-0.5 text-[11px] text-zinc-500 hover:text-white">
            Install <ArrowUpRight size={12} />
          </a>
        ) : null}
      </button>
    );
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="glass-mono rounded-2xl p-6 w-full max-w-md"
            initial={{ scale: 0.94, y: 12, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.94, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <Wallet size={18} strokeWidth={1.7} /> {walletAddress ? 'Wallet Connected' : 'Connect a Wallet'}
              </h3>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            {walletAddress ? (
              <div>
                <div className="flex items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.04] p-4">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400/60 animate-ping" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-white truncate">{walletName || 'Wallet'}</span>
                      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-emerald-300 border border-emerald-400/30 bg-emerald-400/10 rounded px-1.5 py-0.5">
                        In use
                      </span>
                    </div>
                    <div className="font-mono text-xs text-zinc-500">{short}</div>
                  </div>
                </div>

                <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
                  This wallet is authenticated and active. To use a different one, disconnect first — the next wallet must sign in
                  again before it can connect.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    onClick={() => onSwitch?.()}
                    className="flex items-center justify-center gap-2 rounded-md border border-white/15 py-2.5 text-sm font-medium text-white hover:bg-white/10 transition-colors"
                  >
                    <RefreshCw size={15} /> Switch wallet
                  </button>
                  <button
                    onClick={() => onDisconnect?.()}
                    className="flex items-center justify-center gap-2 rounded-md border border-white/15 py-2.5 text-sm font-medium text-white hover:bg-rose-500/10 hover:border-rose-400/40 hover:text-rose-200 transition-colors"
                  >
                    <LogOut size={15} /> Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Search any wallet */}
                <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/40 px-3 mb-4">
                  <Search size={15} className="text-zinc-500" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search 20+ wallets"
                    className="flex-1 bg-transparent py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2 max-h-[46vh] overflow-y-auto pr-1">
                  {featured.length > 0 && (
                    <>
                      {!q && <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-600 px-1 pt-1">Popular</p>}
                      {featured.map(Row)}
                    </>
                  )}
                  {others.length > 0 && (
                    <>
                      {!q && <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-600 px-1 pt-3">More wallets</p>}
                      {others.map(Row)}
                    </>
                  )}
                  {featured.length === 0 && others.length === 0 && (
                    <p className="text-sm text-zinc-500 text-center py-6">No wallet matches “{query}”.</p>
                  )}
                </div>

                {step && (
                  <p className="mt-3 flex items-center gap-2 text-[12px] text-zinc-200 border border-white/15 rounded-md px-3 py-2">
                    <Loader2 size={13} className="animate-spin text-zinc-400 shrink-0" /> {step}
                  </p>
                )}
                {error && <p className="mt-3 text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}

                <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-600">
                  <ShieldCheck size={13} className="mt-0.5 shrink-0 text-zinc-500" />
                  <span>
                    Connecting approves the site in your wallet and requests a one-time signature to prove you control the
                    account — it costs no gas. <span className="text-zinc-500">On a phone, tapping a wallet opens its app; approve
                    there and finish connecting inside the wallet's built-in browser.</span>
                  </span>
                </p>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
