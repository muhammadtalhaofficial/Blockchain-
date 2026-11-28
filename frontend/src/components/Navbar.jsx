import React, { useState, useEffect } from 'react';
import NotificationBell from './NotificationBell';

const LINKS = [
  { label: 'Protocol', href: '#protocol', id: 'protocol' },
  { label: 'Chains', href: '#multichain', id: 'multichain' },
  { label: 'Subnet', href: '#subnet', id: 'subnet' },
  { label: 'Vaults', href: '#dapp', id: 'dapp' },
];

// VeriFlow hex mark — flat-top rounded hexagon frame (crisp white vector).
function HexLogo() {
  const outer = '23,12 17.5,21.5 6.5,21.5 1,12 6.5,2.5 17.5,2.5';
  const inner = '18.6,12 15.3,17.7 8.7,17.7 5.4,12 8.7,6.3 15.3,6.3';
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-label="VeriFlow">
      <polygon points={outer} stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
      <polygon points={inner} stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}

export default function Navbar({ walletAddress, walletName, onConnectWallet, user, onSignIn, onSignOut, onAccount }) {
  const [active, setActive] = useState('protocol');

  // Scrollspy — highlight the link whose section is in view.
  useEffect(() => {
    const ids = ['top', ...LINKS.map((l) => l.id)];
    const onScroll = () => {
      const mid = window.scrollY + window.innerHeight * 0.4;
      let current = 'protocol';
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.offsetTop <= mid) current = id === 'top' ? 'protocol' : id;
      }
      setActive(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const shortAddr = walletAddress
    ? `${walletAddress.slice(0, 6)} ${walletAddress.slice(-4)}`
    : null;

  return (
    <nav className="fixed top-0 left-0 w-full z-40 pointer-events-none">
      <div className="max-w-7xl mx-auto px-5 h-20 flex items-center justify-between">
        {/* Brand — clean, no punctuation */}
        <a href="#top" className="pointer-events-auto flex items-center gap-2.5">
          <HexLogo />
          <span className="text-[17px] font-semibold tracking-tight text-white">VeriFlow</span>
        </a>

        {/* Center: floating transparent glass pill — the 3D shows through it */}
        <div className="pointer-events-auto hidden md:flex items-center gap-1 rounded-full border border-white/15 bg-white/5 backdrop-blur-xl px-1.5 py-1.5 shadow-[0_8px_40px_rgba(0,0,0,0.4)]">
          {LINKS.map((l) => (
            <a
              key={l.id}
              href={l.href}
              className={`px-5 py-2 rounded-full text-[13px] font-medium transition-all duration-300 ${
                active === l.id
                  ? 'bg-white text-black'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              {l.label}
            </a>
          ))}
        </div>

        {/* Account + wallet */}
        <div className="pointer-events-auto flex items-center gap-2">
          {user && <NotificationBell user={user} />}
          {user ? (
            <button
              onClick={onAccount}
              title="Account & security"
              className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 backdrop-blur-xl px-2.5 sm:px-3.5 py-2.5 text-[13px] font-medium text-white hover:bg-white/10 transition-all"
            >
              <span className="w-5 h-5 rounded-full bg-white text-black text-[11px] font-bold flex items-center justify-center">
                {(user.name || user.email || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="capitalize hidden sm:inline">{user.role}</span>
              {!user.email_verified && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" title="Email not verified" />}
            </button>
          ) : (
            <button
              onClick={onSignIn}
              className="inline-flex rounded-full border border-white/15 bg-white/5 backdrop-blur-xl px-3 py-2.5 text-[13px] font-medium text-zinc-300 hover:text-white transition-all"
            >
              Sign in
            </button>
          )}
          <button
            onClick={onConnectWallet}
            title={
              walletAddress
                ? `${walletName || 'Wallet'} in use (${shortAddr}) — click to switch or disconnect`
                : 'Connect a wallet'
            }
            className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 backdrop-blur-xl px-4 py-2.5 text-[13px] font-medium text-white hover:bg-white hover:text-black transition-all duration-300"
          >
            {walletAddress && (
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400/60 animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </span>
            )}
            {shortAddr || 'Connect Wallet'}
          </button>
        </div>
      </div>
    </nav>
  );
}
