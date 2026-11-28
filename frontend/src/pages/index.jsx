import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { motion, useScroll, useTransform } from 'framer-motion';
import {
  Fingerprint, Boxes, EyeOff, Lock, ArrowDown,
  Cpu, Link2, Layers, ArrowUpRight, Compass,
  Percent, Coins, Repeat,
} from 'lucide-react';

import Navbar from '../components/Navbar';
import InvoiceUpload from '../components/InvoiceUpload';
import InvestorPool from '../components/InvestorPool';
import FinancingPanel from '../components/FinancingPanel';
import Marketplace from '../components/Marketplace';
import SubnetPanel from '../components/SubnetPanel';
import AdminDashboard from '../components/AdminDashboard';
import ZKPrivacyModal from '../components/ZKPrivacyModal';
import HowItWorksModal from '../components/HowItWorksModal';
import WalletModal from '../components/WalletModal';
import AuthModal from '../components/AuthModal';
import AccountModal from '../components/AccountModal';
import { useMouseParallax } from '../hooks/useMouseParallax';
import { api, getUser, clearSession, setSession } from '../lib/api';
import { revoke } from '../lib/walletAuth';
import { setActiveProvider } from '../lib/activeProvider';

// r3f Canvas must only run in the browser.
const CrystalScene = dynamic(() => import('../components/CrystalScene'), {
  ssr: false,
});

export default function Home() {
  const router = useRouter();
  const [wallet, setWallet] = useState(null);
  const [walletName, setWalletName] = useState(null);
  const [showWallet, setShowWallet] = useState(false);
  const [user, setUser] = useState(null);
  const [showAuth, setShowAuth] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [financeReload, setFinanceReload] = useState(0);
  const [activeTab, setActiveTab] = useState('business');
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [flash, setFlash] = useState(null); // { kind: 'ok'|'err', text }
  const [resetLinkToken, setResetLinkToken] = useState('');
  const linkHandled = useRef(false); // one-shot guard for email-link handling

  // Restore session on load and validate the token.
  useEffect(() => {
    const u = getUser();
    if (!u) return;
    setUser(u);
    api.me().then(setUser).catch(() => {
      clearSession();
      setUser(null);
    });
  }, []);

  // Handle the email action links: /?verify=<code> and /?reset=<code>.
  // Use Next's router (not window.history) to strip the query, so the token
  // doesn't linger in the address bar / history after we've consumed it.
  // A one-shot ref guards against double-execution (React StrictMode in dev
  // runs effects twice, which would consume a single-use token twice).
  useEffect(() => {
    if (!router.isReady || linkHandled.current) return;
    const verify = router.query.verify;
    const reset = router.query.reset;
    const clean = () => router.replace('/', undefined, { shallow: true });
    if (typeof verify === 'string' && verify) {
      linkHandled.current = true;
      // Clicking the verification link verifies AND signs the user in.
      api
        .verifyEmail(verify)
        .then((res) => {
          if (res?.token) {
            setSession(res.token, res.user);
            setUser(res.user);
          }
          setFlash({ kind: 'ok', text: 'Your email is verified — you are signed in.' });
        })
        .catch(() => {
          setFlash({ kind: 'err', text: 'That verification link is invalid or has expired. Sign in and request a new code.' });
          setShowAuth(true);
        })
        .finally(clean);
    } else if (typeof reset === 'string' && reset) {
      linkHandled.current = true;
      // Clicking the reset link opens the "set a new password" step with the code filled in.
      setResetLinkToken(reset);
      setShowAuth(true);
      clean();
    }
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-dismiss the flash banner.
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [flash]);

  const handleAuth = (u) => setUser(u);
  const handleSignOut = () => {
    clearSession();
    setUser(null);
  };

  const mouse = useMouseParallax(0.04);
  const heroRef = useRef(null);
  const dappRef = useRef(null);

  // Global scroll progress (0 → 1) that drives the 3D crystal.
  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setScrollProgress(max > 0 ? window.scrollY / max : 0);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Scroll-driven hero typography — headline scales up, lifts, and fades
  // so it physically passes behind the 3D crystal depth layer.
  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const heroScale = useTransform(heroProgress, [0, 1], [1, 1.6]);
  const heroY = useTransform(heroProgress, [0, 1], [0, -160]);
  const heroOpacity = useTransform(heroProgress, [0, 0.7], [1, 0]);
  const subOpacity = useTransform(heroProgress, [0, 0.4], [1, 0]);

  // The exact EIP-1193 provider of the connected wallet, kept so we can revoke
  // its permission on disconnect and watch it for lock / account-switch events.
  const walletProvider = useRef(null);

  const openWallet = () => setShowWallet(true);
  const handleConnected = (address, name, provider) => {
    walletProvider.current = provider || null;
    // On-chain actions (register, deposit, …) use this exact provider.
    setActiveProvider(provider || null);
    setWallet(address);
    setWalletName(name);
    setShowWallet(false);
  };
  const handleDisconnect = () => {
    // Tell the wallet to forget this site so even the account dialog reappears
    // next time (best-effort — the signature gate re-authenticates regardless).
    revoke(walletProvider.current);
    walletProvider.current = null;
    setActiveProvider(null);
    setWallet(null);
    setWalletName(null);
    setShowWallet(false);
  };

  // "Switch wallet" — disconnect the active wallet but keep the modal open so it
  // falls back to the picker, letting a different wallet sign in cleanly.
  const handleSwitch = () => {
    revoke(walletProvider.current);
    walletProvider.current = null;
    setActiveProvider(null);
    setWallet(null);
    setWalletName(null);
    // modal stays open → WalletModal shows the wallet list again
  };

  // Drop the wallet session the moment control is lost — the wallet locks,
  // disconnects, or switches to a different account. Re-connecting then forces
  // a fresh signature. Chain switches are tolerated (the app re-asks for Fuji
  // at transaction time) so they don't nuke the session.
  useEffect(() => {
    const provider = walletProvider.current;
    if (!wallet || !provider || typeof provider.on !== 'function') return undefined;
    const current = wallet.toLowerCase();
    const onAccountsChanged = (accounts) => {
      const next = accounts && accounts[0];
      if (!next || next.toLowerCase() !== current) handleDisconnect();
    };
    const onDisconnected = () => handleDisconnect();
    provider.on('accountsChanged', onAccountsChanged);
    provider.on('disconnect', onDisconnected);
    return () => {
      provider.removeListener?.('accountsChanged', onAccountsChanged);
      provider.removeListener?.('disconnect', onDisconnected);
    };
  }, [wallet]);

  const scrollToDapp = () =>
    dappRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div id="top" className="relative min-h-screen bg-ink text-white font-sans overflow-x-hidden">
      {/* Cinematic layers */}
      <div className="volumetric-light" />
      <CrystalScene scrollProgress={scrollProgress} mouse={mouse} />
      <div className="vignette" />
      <div className="film-grain" />

      {flash && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[1100] max-w-md w-[calc(100%-2rem)] px-2">
          <div
            className={`rounded-lg border px-4 py-3 text-sm backdrop-blur-xl shadow-lg ${flash.kind === 'ok'
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
              }`}
          >
            {flash.text}
          </div>
        </div>
      )}

      <Navbar
        walletAddress={wallet}
        walletName={walletName}
        onConnectWallet={openWallet}
        user={user}
        onSignIn={() => setShowAuth(true)}
        onSignOut={handleSignOut}
        onAccount={() => setShowAccount(true)}
      />

      {/* ───────────────────────── HERO ───────────────────────── */}
      <section
        ref={heroRef}
        className="snap-start relative z-10 min-h-screen flex flex-col items-center justify-center text-center px-6"
      >
        <div className="hero-scrim" />
        <motion.div style={{ scale: heroScale, y: heroY, opacity: heroOpacity }} className="pointer-events-none">
          <div className="pointer-events-auto mb-7 flex justify-center">
            <span className="badge-mono">
              <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
              Institutional RWA Financing
            </span>
          </div>
          <h1 className="hero-legible text-5xl sm:text-7xl md:text-8xl font-semibold tracking-tightest leading-[0.95]">
            Verified receivables,
            <br />
            <span className="text-zinc-400">programmable liquidity.</span>
          </h1>
        </motion.div>

        <motion.p
          style={{ opacity: subOpacity }}
          className="hero-legible relative z-20 mt-8 max-w-2xl text-base sm:text-lg text-zinc-300 leading-relaxed"
        >
          VeriFlow turns real business invoices into on-chain financing. Upload an invoice and a
          multi-agent AI engine verifies it, fingerprints it with SHA-256 to block duplicate-financing
          fraud, scores its credit risk, and settles it across Avalanche&apos;s C-Chain, X-Chain, and
          P-Chain, with ZK-privacy masking your corporate identity.
        </motion.p>

        {/* What VeriFlow can do — at a glance */}
        <motion.div
          style={{ opacity: subOpacity }}
          className="relative z-20 mt-6 flex flex-wrap items-center justify-center gap-2.5"
        >
          {[
            'SHA-256 Fraud Detection',
            'AI Credit Scoring',
            'Multi-Chain Settlement',
            'ZK-Privacy',
          ].map((cap) => (
            <span key={cap} className="badge-mono !text-zinc-300 bg-black/40 backdrop-blur-sm">
              {cap}
            </span>
          ))}
        </motion.div>

        <motion.div style={{ opacity: subOpacity }} className="relative z-20 mt-10 flex flex-wrap items-center justify-center gap-4">
          <button
            onClick={scrollToDapp}
            className="font-mono text-[12px] uppercase tracking-[0.14em] bg-white text-black px-7 py-3 rounded-[6px] hover:bg-zinc-200 transition-colors"
          >
            Enter App
          </button>
          <button
            onClick={() => setShowHowItWorks(true)}
            className="font-mono text-[12px] uppercase tracking-[0.14em] flex items-center gap-2 border border-white/25 text-white px-7 py-3 rounded-[6px] hover:bg-white/10 hover:border-white/40 transition-all"
          >
            <Compass size={14} /> How It Works
          </button>
          <button
            onClick={() => setShowPrivacy(true)}
            className="font-mono text-[12px] uppercase tracking-[0.14em] flex items-center gap-2 border border-white/25 text-white px-7 py-3 rounded-[6px] hover:bg-white/10 hover:border-white/40 transition-all"
          >
            <Lock size={14} /> ZK Privacy
          </button>
        </motion.div>

        <motion.div
          style={{ opacity: subOpacity }}
          className="absolute bottom-10 flex flex-col items-center gap-2 text-zinc-600"
        >
          <span className="text-[10px] uppercase tracking-[0.3em]">Scroll</span>
          <ArrowDown size={16} className="animate-bounce" />
        </motion.div>
      </section>

      {/* ───────────────────── FEATURE PILLARS ───────────────────── */}
      <Section id="protocol">
        <SectionHeader
          eyebrow="The Protocol"
          title="Three verification layers, one settlement rail."
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <FeatureCard
            icon={<Fingerprint size={22} strokeWidth={1.5} />}
            title="SHA-256 Fraud Registry"
            body="Every invoice is fingerprinted from its tax ID, invoice number and amount. Duplicate financing attempts are rejected at both the API and the smart contract level."
          />
          <FeatureCard
            icon={<Cpu size={22} strokeWidth={1.5} />}
            title="Multi-Agent AI Engine"
            body="A pipeline of agents handles OCR input validation, duplicate detection, credit risk scoring, and privacy masking before any capital is committed."
          />
          <FeatureCard
            icon={<EyeOff size={22} strokeWidth={1.5} />}
            title="ZK-Privacy"
            body="ZK-SNARK proofs mask corporate tax IDs, supplier margins, and client names before transaction hashes ever reach the public C-Chain ledger."
          />
        </div>
      </Section>

      {/* ───────────────────────── REVENUE MODEL ───────────────────────── */}
      <Section id="revenue">
        <SectionHeader
          eyebrow="Revenue Model"
          title="How VeriFlow earns a thin slice, aligned with your success."
        />
        <p className="-mt-6 mb-10 text-base text-zinc-400 max-w-2xl leading-relaxed">
          VeriFlow takes a small, transparent fee at each step of the lifecycle. We only earn when capital actually
          moves, so our incentives stay aligned with businesses raising liquidity and investors funding it.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[
            {
              icon: <Percent size={22} strokeWidth={1.5} />,
              pct: '1%',
              title: 'Origination fee',
              body: 'A one-time fee on the invoice value when it is financed, charged to the business raising capital and deducted at funding.',
            },
            {
              icon: <Cpu size={22} strokeWidth={1.5} />,
              pct: '$99/mo',
              title: 'API & verification fee',
              body: 'A monthly subscription for businesses using VeriFlow\'s AI verification engine. Includes OCR, credit scoring, and fraud-detection API calls.',
            },
            {
              icon: <Repeat size={22} strokeWidth={1.5} />,
              pct: '0.5%',
              title: 'Marketplace fee',
              body: 'A small fee on each secondary-market trade of invoice tokens, collected on-chain by the marketplace contract.',
            },
          ].map((r) => (
            <motion.div
              key={r.title}
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
              className="glass-mono glass-mono-hover rounded-2xl p-6"
            >
              <div className="flex items-center justify-between mb-5">
                <div className="w-11 h-11 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-white">
                  {r.icon}
                </div>
                <span className="font-mono text-3xl font-semibold tracking-tight text-white tabular-nums">{r.pct}</span>
              </div>
              <h3 className="text-lg font-semibold tracking-tight text-white mb-2">{r.title}</h3>
              <p className="text-sm text-zinc-400 leading-relaxed">{r.body}</p>
            </motion.div>
          ))}
        </div>
        <p className="mt-6 text-[12px] text-zinc-600">
          Illustrative rates. Fees are configurable per market and shown to both sides before any transaction is signed.
        </p>
      </Section>

      {/* ─────────────── AVALANCHE MULTI-CHAIN ARCHITECTURE ─────────────── */}
      <Section id="multichain">
        <SectionHeader
          eyebrow="Avalanche Multi-Chain"
          title="Heterogeneous by design: C-Chain, X-Chain, P-Chain."
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <ChainCard
            icon={<Link2 size={20} strokeWidth={1.5} />}
            tag="C-Chain"
            title="Contract Chain"
            body="EVM vaults on Fuji Testnet manage USDC deposits, liquidity shares, loan distribution, and automated repayment triggers."
          />
          <ChainCard
            icon={<Boxes size={20} strokeWidth={1.5} />}
            tag="X-Chain"
            title="Exchange Chain"
            body="AVM native tokens enforce lockup periods and trading restrictions on smart assets with no smart contract gas overhead."
          />
          <ChainCard
            icon={<Layers size={20} strokeWidth={1.5} />}
            tag="P-Chain"
            title="Platform Chain"
            body="A scaling path to migrate AI validator nodes onto dedicated Avalanche L1 subnets as throughput demand grows."
          />
        </div>
      </Section>

      {/* ──────────────────── P-CHAIN AI VALIDATOR SUBNET ──────────────────── */}
      <section id="subnet" className="snap-start relative z-20 min-h-screen flex flex-col justify-center max-w-5xl mx-auto px-6 py-28">
        <SectionHeader
          eyebrow="P-Chain · AI L1 Subnet"
          title="AI underwriters, staked and validating."
        />
        <SubnetPanel user={user} onRequireAuth={() => setShowAuth(true)} />
      </section>

      {/* ───────────────────────── LIVE dAPP ───────────────────────── */}
      <section id="dapp" ref={dappRef} className="snap-start relative z-20 min-h-screen flex flex-col justify-center max-w-5xl mx-auto px-6 py-28">
        <SectionHeader
          eyebrow="Live Protocol"
          title="Verify an invoice or supply liquidity."
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">
          <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg border border-white/10 bg-white/5">
            <TabButton active={activeTab === 'business'} onClick={() => setActiveTab('business')}>
              Business Portal
            </TabButton>
            <TabButton active={activeTab === 'investor'} onClick={() => setActiveTab('investor')}>
              Investor Vaults
            </TabButton>
            <TabButton active={activeTab === 'market'} onClick={() => setActiveTab('market')}>
              Marketplace
            </TabButton>
            {user?.role === 'admin' && (
              <TabButton active={activeTab === 'admin'} onClick={() => setActiveTab('admin')}>
                Ops Dashboard
              </TabButton>
            )}
          </div>
          <button
            onClick={() => setShowPrivacy(true)}
            className="flex items-center gap-2 text-sm text-zinc-400 hover:text-white transition-colors self-start sm:self-auto"
          >
            <Lock size={14} /> ZK Privacy Settings
          </button>
        </div>

        {activeTab === 'business' && (
          <div className="space-y-6">
            <InvoiceUpload
              walletAddress={wallet}
              onRequireWallet={openWallet}
              onRegisterSuccess={() => setFinanceReload((n) => n + 1)}
              onVerified={() => setFinanceReload((n) => n + 1)}
            />
            <FinancingPanel
              user={user}
              onRequireAuth={() => setShowAuth(true)}
              reloadSignal={financeReload}
            />
          </div>
        )}
        {activeTab === 'investor' && (
          <InvestorPool
            walletAddress={wallet}
            onRequireWallet={openWallet}
            user={user}
            onRequireAuth={() => setShowAuth(true)}
          />
        )}
        {activeTab === 'market' && (
          <Marketplace user={user} onRequireAuth={() => setShowAuth(true)} />
        )}
        {activeTab === 'admin' && user?.role === 'admin' && <AdminDashboard user={user} />}
      </section>

      {/* ───────────────────────── FOOTER ───────────────────────── */}
      <footer className="relative z-20 border-t border-white/10 bg-black/50 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-6 py-16">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
            {/* Brand */}
            <div className="col-span-2">
              <div className="flex items-center gap-2.5 mb-4">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                  <polygon points="23,12 17.5,21.5 6.5,21.5 1,12 6.5,2.5 17.5,2.5" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
                  <polygon points="18.6,12 15.3,17.7 8.7,17.7 5.4,12 8.7,6.3 15.3,6.3" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1.1" strokeLinejoin="round" />
                </svg>
                <span className="text-[17px] font-semibold tracking-tight text-white">VeriFlow</span>
              </div>
              <p className="text-sm text-zinc-500 leading-relaxed max-w-xs">
                Institutional RWA financing on Avalanche. Verified receivables turned into programmable, on-chain liquidity.
              </p>
              <span className="badge-mono mt-5">Avalanche Fuji Testnet</span>
            </div>

            <FooterCol
              title="Protocol"
              links={[
                { label: 'Fraud Registry', href: '#protocol' },
                { label: 'Multi-Chain', href: '#multichain' },
                { label: 'Investor Vaults', href: '#dapp' },
              ]}
            />
            <FooterCol
              title="Resources"
              links={[
                { label: 'Documentation', href: '#protocol' },
                { label: 'Security', href: '#protocol' },
                { label: 'Snowtrace Explorer', href: 'https://testnet.snowtrace.io/', external: true },
              ]}
            />
          </div>

          <div className="hairline my-10" />

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <span className="text-sm text-zinc-500">© 2026 VeriFlow Labs</span>
            <div className="flex items-center gap-7 text-sm text-zinc-500">
              <a href="#top" className="hover:text-white transition-colors">Terms</a>
              <a href="#top" className="hover:text-white transition-colors">Privacy</a>
              <a href="#top" className="hover:text-white transition-colors">Status</a>
            </div>
          </div>
        </div>
      </footer>

      <ZKPrivacyModal isOpen={showPrivacy} onClose={() => setShowPrivacy(false)} />
      <HowItWorksModal isOpen={showHowItWorks} onClose={() => setShowHowItWorks(false)} />
      <WalletModal
        isOpen={showWallet}
        onClose={() => setShowWallet(false)}
        onConnected={handleConnected}
        onDisconnect={handleDisconnect}
        onSwitch={handleSwitch}
        walletAddress={wallet}
        walletName={walletName}
      />
      <AuthModal
        isOpen={showAuth}
        onClose={() => {
          setShowAuth(false);
          setResetLinkToken('');
        }}
        onAuth={handleAuth}
        initialResetToken={resetLinkToken}
      />
      <AccountModal
        isOpen={showAccount}
        onClose={() => setShowAccount(false)}
        user={user}
        onUpdated={setUser}
        onSignOut={handleSignOut}
      />
    </div>
  );
}

/* ───────────────────────── Building blocks ───────────────────────── */

function Section({ children, id }) {
  return (
    <section
      id={id}
      className="snap-start relative z-20 min-h-screen flex items-center px-6 py-28 scroll-mt-0"
    >
      <div className="max-w-6xl mx-auto w-full">{children}</div>
    </section>
  );
}

function SectionHeader({ eyebrow, title }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      className="mb-12"
    >
      <span className="badge-mono mb-5">{eyebrow}</span>
      <h2 className="mt-5 text-3xl sm:text-5xl font-semibold tracking-tightest leading-tight max-w-3xl">
        {title}
      </h2>
    </motion.div>
  );
}

function FeatureCard({ icon, title, body }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
      className="glass-mono glass-mono-hover rounded-2xl p-6"
    >
      <div className="w-11 h-11 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-white mb-5">
        {icon}
      </div>
      <h3 className="text-lg font-semibold tracking-tight text-white mb-2">{title}</h3>
      <p className="text-[14px] leading-relaxed text-zinc-400">{body}</p>
    </motion.div>
  );
}

function ChainCard({ icon, tag, title, body }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
      className="glass-mono glass-mono-hover rounded-2xl p-6"
    >
      <div className="flex items-center justify-between mb-5">
        <div className="w-11 h-11 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-white">
          {icon}
        </div>
        <span className="badge-mono">{tag}</span>
      </div>
      <h3 className="text-lg font-semibold tracking-tight text-white mb-2">{title}</h3>
      <p className="text-[14px] leading-relaxed text-zinc-400">{body}</p>
    </motion.div>
  );
}

function FooterCol({ title, links }) {
  return (
    <div>
      <h4 className="text-[11px] uppercase tracking-[0.18em] text-zinc-500 mb-4">{title}</h4>
      <ul className="space-y-3">
        {links.map((l) => (
          <li key={l.label}>
            <a
              href={l.href}
              {...(l.external ? { target: '_blank', rel: 'noreferrer' } : {})}
              className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-white transition-colors"
            >
              {l.label}
              {l.external && <ArrowUpRight size={13} className="opacity-60" />}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TabButton({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`px-5 py-2 rounded-md text-sm font-medium transition-all ${active ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
        }`}
    >
      {children}
    </button>
  );
}
