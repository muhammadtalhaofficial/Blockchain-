import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, ArrowUpRight, Loader2, LogOut, Wallet, Search, Globe } from 'lucide-react';

const DEMO = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';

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

export default function WalletModal({ isOpen, onClose, onConnected, onDisconnect, walletAddress, walletName }) {
  const [connecting, setConnecting] = useState(null);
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
    try {
      if (w.wc) {
        await new Promise((r) => setTimeout(r, 400));
        onConnected(DEMO, `${w.name} (demo)`);
        return;
      }
      const hit = found(w);
      const provider = hit?.provider || (typeof window !== 'undefined' ? window.ethereum : null);
      if (provider) {
        const accounts = await provider.request({ method: 'eth_requestAccounts' });
        if (accounts && accounts[0]) {
          await ensureFuji(provider);
          onConnected(accounts[0], w.name);
          return;
        }
      }
      onConnected(DEMO, `${w.name} (demo)`);
    } catch (e) {
      const msg = e?.code === 4001 ? 'request rejected in wallet' : e?.shortMessage || e?.message || 'connection failed';
      setError(`${w.name}: ${msg}`);
    } finally {
      setConnecting(null);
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
        ) : det ? (
          <span className="flex items-center gap-1 text-[11px] text-emerald-400"><Check size={13} /> Detected</span>
        ) : w.wc ? (
          <span className="text-[11px] text-zinc-500">QR</span>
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
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/40 p-4">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <div className="min-w-0">
                    <div className="text-sm text-white truncate">{walletName || 'Wallet'}</div>
                    <div className="font-mono text-xs text-zinc-500">{short}</div>
                  </div>
                </div>
                <button
                  onClick={() => onDisconnect?.()}
                  className="mt-4 w-full flex items-center justify-center gap-2 rounded-md border border-white/15 py-2.5 text-sm font-medium text-white hover:bg-white/10 transition-colors"
                >
                  <LogOut size={15} /> Disconnect
                </button>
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

                {error && <p className="mt-3 text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}

                <p className="mt-4 text-[11px] leading-relaxed text-zinc-600">
                  Real wallets connect only in a browser with the extension installed. Not detected? It connects in demo mode on Avalanche Fuji Testnet.
                </p>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
