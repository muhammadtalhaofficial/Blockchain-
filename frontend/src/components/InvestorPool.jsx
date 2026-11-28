import React, { useEffect, useState, useCallback } from 'react';
import { Landmark, TrendingUp, Loader2, ExternalLink, CheckCircle, Sparkles, LogIn, Wallet } from 'lucide-react';
import { readPool, depositLiquidity, withdrawLiquidity, claimYield as claimYieldOnchain, canTransact, txUrl } from '../lib/vault';
import {
  readPoolUsdc, depositUsdc, withdrawUsdc, claimYieldUsdc, mintTestUsdc, canTransactUsdc,
} from '../lib/usdcVault';
import { api } from '../lib/api';

const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const avax = (n) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 })} AVAX`;

export default function InvestorPool({ walletAddress, onRequireWallet, user, onRequireAuth }) {
  const live = canTransact();            // native AVAX vault + wallet → on-chain AVAX (preferred)
  const usdc = !live && canTransactUsdc(); // fallback: USDC ERC-20 vault
  const onchain = live || usdc;
  const ledger = !onchain && !!user;     // signed-in investor → backend ledger (USD)
  const unit = live ? 'AVAX' : usdc ? 'USDC' : 'AVAX';

  const [amount, setAmount] = useState(live ? '0.1' : usdc ? '1000' : '0.1');
  const [wAmount, setWAmount] = useState(live ? '0.05' : usdc ? '500' : '0.05');
  const [minting, setMinting] = useState(false);
  const [chain, setChain] = useState(null);     // on-chain figures
  const [pool, setPool] = useState(null);       // backend pool snapshot
  const [position, setPosition] = useState(null); // investor position
  const [status, setStatus] = useState('idle');
  const [txHash, setTxHash] = useState(null);
  const [error, setError] = useState(null);
  const [claiming, setClaiming] = useState(false);
  const [claimRef, setClaimRef] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      if (usdc) {
        const d = await readPoolUsdc(walletAddress);
        if (d) setChain(d);
        return;
      }
      if (live) {
        const d = await readPool(walletAddress);
        if (d) setChain(d);
        return;
      }
      setPool(await api.poolStats());
      if (user) setPosition(await api.poolPosition());
    } catch (e) {
      setLoadError(e?.message || 'Could not refresh vault data.');
    }
  }, [usdc, live, walletAddress, user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const money = (n) => (usdc ? usd(n) : avax(n));
  const tiles = onchain
    ? [
        { label: 'Total Pool Liquidity', value: money(chain?.totalPoolLiquidity) },
        { label: 'Total Financed', value: money(chain?.totalFinanced) },
        { label: 'Your Deposited', value: money(chain?.myBalance) },
      ]
    : [
        { label: 'Total Liquidity', value: usd(pool?.tvl) },
        { label: 'Capital Deployed', value: usd(pool?.deployed) },
        { label: 'Pool APY', value: `${pool?.pool_apy ?? 0}%` },
      ];

  const run = async (kind, val) => {
    setError(null);
    setTxHash(null);
    if (!(val > 0)) return;

    // Guest: must sign in (or connect a wallet for on-chain).
    if (onchain && !walletAddress) return onRequireWallet?.();
    if (!onchain && !user) return onRequireAuth?.();

    setStatus(`${kind}-pending`);
    try {
      if (usdc) {
        const hash = kind === 'deposit' ? await depositUsdc(val) : await withdrawUsdc(val);
        setTxHash(hash);
      } else if (live) {
        const hash = kind === 'deposit' ? await depositLiquidity(val) : await withdrawLiquidity(val);
        setTxHash(hash);
      } else {
        const res = kind === 'deposit' ? await api.poolDeposit(val) : await api.poolWithdraw(val);
        setPool(res.pool);
        setPosition(res.position);
        setTxHash('ledger');
      }
      setStatus(`${kind}-success`);
      if (onchain) refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Transaction failed');
      setStatus('error');
    }
  };

  const claim = async () => {
    setError(null);
    setClaimRef(null);
    if (onchain) {
      // Real on-chain payout: vault.claimYield() → the connected wallet.
      setClaiming(true);
      try {
        const hash = usdc ? await claimYieldUsdc() : await claimYieldOnchain();
        setClaimRef(hash); // a 0x tx hash
        await refresh();
      } catch (e) {
        setError(e?.shortMessage || e?.message || 'Claim failed');
      } finally {
        setClaiming(false);
      }
      return;
    }
    if (!position || !(position.accrued_yield > 0)) return;
    setClaiming(true);
    try {
      const res = await api.poolClaim(position.accrued_yield);
      setPosition(res.position);
      setPool(await api.poolStats());
      setClaimRef(res.ref);
    } catch (e) {
      setError(e?.message || 'Payout failed');
    } finally {
      setClaiming(false);
    }
  };

  const mint = async () => {
    setError(null);
    setMinting(true);
    try {
      await mintTestUsdc(10000);
      await refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Mint failed');
    } finally {
      setMinting(false);
    }
  };

  const depositing = status === 'deposit-pending';
  const withdrawing = status === 'withdraw-pending';

  return (
    <div className="glass-mono glass-mono-hover rounded-2xl p-7">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2.5">
          <Landmark size={20} strokeWidth={1.6} className="text-white" />
          <h2 className="text-lg font-semibold tracking-tight text-white">{unit} Liquidity &amp; Real-Yield Pool</h2>
        </div>
        <span className={`text-[11px] uppercase tracking-[0.15em] ${onchain || ledger ? 'text-emerald-400' : 'text-zinc-500'}`}>
          {live ? 'Live AVAX Vault' : usdc ? 'Live USDC Vault' : ledger ? 'Live Ledger' : 'Read-only'}
        </span>
      </div>

      {loadError && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-amber-400/20 bg-amber-500/[0.04] px-4 py-3">
          <p className="text-sm text-zinc-300 m-0">{loadError}</p>
          <button onClick={refresh} className="shrink-0 text-sm text-white border border-white/15 rounded-md px-3 py-2">Retry</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg border border-white/10 bg-black/40 p-4">
            <span className="text-[11px] uppercase tracking-[0.15em] text-zinc-500">{t.label}</span>
            <h3 className="text-2xl font-semibold text-white mt-1.5 tabular-nums">{t.value}</h3>
          </div>
        ))}
      </div>

      {/* On-chain accrued yield + real claim (live vault) */}
      {onchain && chain && (
        <div className="mb-6 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-emerald-400" />
              <span className="text-sm font-medium text-white">On-chain yield</span>
              <span className="ml-2 text-emerald-300 font-semibold tabular-nums">{money(chain.pendingYield)}</span>
            </div>
            <button
              onClick={claim}
              disabled={claiming || !(chain.pendingYield > 0)}
              className="flex items-center gap-2 bg-emerald-500 text-black font-semibold text-[13px] px-4 py-2 rounded-md hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {claiming ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />}
              {claiming ? 'Claiming' : 'Claim yield'}
            </button>
          </div>
          {claimRef && claimRef.startsWith('0x') && (
            <div className="mt-3 flex items-center gap-2 text-[13px] text-emerald-300">
              <CheckCircle size={14} /> Claimed on Fuji.{' '}
              <a href={txUrl(claimRef)} target="_blank" rel="noreferrer" className="underline hover:text-emerald-200 inline-flex items-center gap-0.5">
                View transaction <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Investor position + accrued yield (backend ledger) */}
      {ledger && position && (
        <div className="mb-6 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles size={15} className="text-emerald-400" />
            <h4 className="text-sm font-medium text-white m-0">Your Position</h4>
          </div>
          <div className="grid grid-cols-4 gap-4 text-center">
            <div>
              <div className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Deposited</div>
              <div className="text-lg font-semibold text-white mt-1">{usd(position.deposited)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Pool Share</div>
              <div className="text-lg font-semibold text-white mt-1">{position.share_percent}%</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Claimable</div>
              <div className="text-lg font-semibold text-emerald-300 mt-1">+{usd(position.accrued_yield)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.12em] text-zinc-500">Paid Out</div>
              <div className="text-lg font-semibold text-zinc-300 mt-1">{usd(position.yield_claimed)}</div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-[12px] text-zinc-500">
              Lifetime yield earned {usd(position.lifetime_yield)} · time-weighted distribution
            </span>
            <button
              onClick={claim}
              disabled={claiming || !(position.accrued_yield > 0)}
              className="flex items-center gap-2 bg-emerald-500 text-black font-semibold text-[13px] px-4 py-2 rounded-md hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {claiming ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />}
              {claiming ? 'Paying out' : `Claim payout`}
            </button>
          </div>
          {claimRef && (
            <div className="mt-3 flex items-center gap-2 text-[13px] text-emerald-300">
              <CheckCircle size={14} /> Paid out to your account. Ref{' '}
              <span className="font-mono text-emerald-200">{claimRef.slice(0, 14)}…</span>
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-white/10 bg-black/40 p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <TrendingUp size={16} className="text-zinc-400" />
            <h4 className="text-sm font-medium text-white m-0">Deposit &amp; Withdraw Liquidity ({unit})</h4>
          </div>
          {usdc && walletAddress && (
            <button
              onClick={mint}
              disabled={minting}
              className="flex items-center gap-1.5 text-[11px] text-emerald-300 hover:text-emerald-200 border border-emerald-500/30 rounded px-2 py-1 disabled:opacity-50"
            >
              {minting ? <Loader2 size={11} className="animate-spin" /> : null}
              Get 10,000 test USDC{chain?.walletUsdc != null ? ` · bal ${usd(chain.walletUsdc)}` : ''}
            </button>
          )}
        </div>

        <div className="flex gap-3">
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            step={live ? '0.01' : '100'}
            className="flex-1 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40 transition-colors"
          />
          <button
            onClick={() => run('deposit', parseFloat(amount))}
            disabled={depositing}
            className="bg-white text-black font-semibold text-sm px-6 py-2.5 rounded-md hover:bg-zinc-200 transition-colors whitespace-nowrap disabled:opacity-60 flex items-center gap-2"
          >
            {depositing ? (
              <><Loader2 size={15} className="animate-spin" /> Confirming</>
            ) : !onchain && !user ? (
              <><LogIn size={14} /> Sign in</>
            ) : onchain && !walletAddress ? (
              'Connect'
            ) : (
              `Deposit ${unit}`
            )}
          </button>
        </div>

        <div className="flex gap-3 mt-3">
          <input
            type="number"
            value={wAmount}
            onChange={(e) => setWAmount(e.target.value)}
            step={live ? '0.01' : '100'}
            className="flex-1 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40 transition-colors"
          />
          <button
            onClick={() => run('withdraw', parseFloat(wAmount))}
            disabled={withdrawing}
            className="border border-white/20 text-white font-semibold text-sm px-6 py-2.5 rounded-md hover:bg-white/10 transition-colors whitespace-nowrap disabled:opacity-60 flex items-center gap-2"
          >
            {withdrawing ? <><Loader2 size={15} className="animate-spin" /> Confirming</> : `Withdraw ${unit}`}
          </button>
        </div>

        {status.endsWith('-success') && txHash && txHash !== 'ledger' && (
          <div className="mt-3 flex items-center gap-2 text-[13px] text-emerald-300">
            <CheckCircle size={14} /> Confirmed on Fuji.{' '}
            <a href={txUrl(txHash)} target="_blank" rel="noreferrer" className="underline hover:text-emerald-200 inline-flex items-center gap-0.5">
              View transaction <ExternalLink size={12} />
            </a>
          </div>
        )}
        {status.endsWith('-success') && txHash === 'ledger' && (
          <div className="mt-3 flex items-center gap-2 text-[13px] text-emerald-300">
            <CheckCircle size={14} /> Pool updated.
          </div>
        )}
        {status === 'error' && error && (
          <p className="mt-3 text-[13px] text-zinc-300">{error}</p>
        )}

        {!onchain && !user && (
          <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
            Sign in as an investor to supply liquidity and earn a share of invoice-repayment yield.
          </p>
        )}
      </div>
    </div>
  );
}
