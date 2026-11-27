import React, { useEffect, useState, useCallback } from 'react';
import { Banknote, Loader2, RefreshCw, Boxes, CheckCircle2, LogIn, ExternalLink } from 'lucide-react';
import { api } from '../lib/api';
import { fundInvoice as fundOnchain, repayInvoice as repayOnchain, canTransact, txUrl } from '../lib/vault';

const STATUS_STYLE = {
  Registered: 'text-zinc-300 border-white/15',
  Funded: 'text-emerald-300 border-emerald-500/30',
  Repaid: 'text-zinc-400 border-white/10',
};

const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

export default function FinancingPanel({ user, onRequireAuth, reloadSignal = 0 }) {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [txHash, setTxHash] = useState(null);
  const live = canTransact(); // vault deployed + wallet → real on-chain fund/repay

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      setInvoices(await api.listInvoices());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh, reloadSignal]);

  const act = async (hash, fn, key) => {
    setBusyId(`${hash}:${key}`);
    setError(null);
    try {
      await fn(hash);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  // Fund / repay: real on-chain transaction when a wallet is connected, then
  // mirror the result into the ledger so the UI status stays in sync. Falls back
  // to the ledger-only flow when no wallet/vault is available.
  const fundRepay = async (inv, kind) => {
    const hash = inv.invoice_hash;
    setBusyId(`${hash}:${kind}`);
    setError(null);
    setTxHash(null);
    try {
      if (live) {
        const h =
          kind === 'fund'
            ? await fundOnchain(hash)
            : await repayOnchain(hash, inv.recommended_apy || 8.5);
        setTxHash(h);
        // Keep the backend ledger consistent with the on-chain state.
        try {
          await (kind === 'fund' ? api.fund(hash) : api.repay(hash));
        } catch {
          /* ledger already in sync or mirror not needed */
        }
      } else {
        await (kind === 'fund' ? api.fund(hash) : api.repay(hash));
      }
      await refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Transaction failed');
    } finally {
      setBusyId(null);
    }
  };

  if (!user) {
    return (
      <div className="glass-mono rounded-2xl p-7 text-center">
        <Banknote size={26} className="mx-auto text-zinc-500 mb-3" />
        <h3 className="text-white font-semibold mb-1">Invoice Financing</h3>
        <p className="text-sm text-zinc-500 mb-5">Sign in as a business to request financing and repay funded invoices.</p>
        <button onClick={onRequireAuth} className="inline-flex items-center gap-2 bg-white text-black font-semibold text-sm px-5 py-2.5 rounded-md hover:bg-zinc-200 transition-colors">
          <LogIn size={15} /> Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="glass-mono rounded-2xl p-7">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2.5">
          <Banknote size={20} strokeWidth={1.6} className="text-white" />
          <h2 className="text-lg font-semibold tracking-tight text-white">Your Invoice Financing</h2>
          {live && <span className="text-[10px] uppercase tracking-[0.15em] text-emerald-400">On-chain</span>}
        </div>
        <button onClick={refresh} className="text-zinc-500 hover:text-white transition-colors" title="Refresh">
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {error && <p className="mb-4 text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}
      {txHash && (
        <div className="mb-4 flex items-center gap-2 text-[12px] text-emerald-300">
          <CheckCircle2 size={14} /> Confirmed on Fuji.{' '}
          <a href={txUrl(txHash)} target="_blank" rel="noreferrer" className="underline hover:text-emerald-200 inline-flex items-center gap-0.5">
            View transaction <ExternalLink size={12} />
          </a>
        </div>
      )}

      {invoices.length === 0 ? (
        <p className="text-sm text-zinc-500 py-6 text-center">
          No invoices yet. Verify one in the portal above and it appears here for financing.
        </p>
      ) : (
        <div className="space-y-3">
          {invoices.map((inv) => {
            const hash = inv.invoice_hash;
            const funding = busyId === `${hash}:fund`;
            const repaying = busyId === `${hash}:repay`;
            const minting = busyId === `${hash}:mint`;
            return (
              <div key={hash} className="rounded-xl border border-white/10 bg-black/40 p-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">{inv.invoice_number}</span>
                      <span className={`text-[10px] uppercase tracking-[0.15em] border rounded-full px-2 py-0.5 ${STATUS_STYLE[inv.status] || 'text-zinc-400 border-white/10'}`}>
                        {inv.status}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-500 mt-1">
                      {inv.client_name} · {usd(inv.amount)} · {inv.credit_grade}
                      {inv.funded_amount > 0 && <> · disbursed {usd(inv.funded_amount)}</>}
                    </div>
                    {inv.x_asset_id && (
                      <div className="text-[11px] text-zinc-500 mt-1 font-mono truncate">X-Chain: {inv.x_asset_id}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {inv.status === 'Registered' && (
                      <button
                        onClick={() => fundRepay(inv, 'fund')}
                        disabled={funding}
                        className="flex items-center gap-1.5 bg-white text-black text-[13px] font-semibold px-3.5 py-2 rounded-md hover:bg-zinc-200 disabled:opacity-60 transition-colors"
                      >
                        {funding ? <Loader2 size={14} className="animate-spin" /> : <Banknote size={14} />} Request Financing
                      </button>
                    )}
                    {inv.status === 'Funded' && (
                      <button
                        onClick={() => fundRepay(inv, 'repay')}
                        disabled={repaying}
                        className="flex items-center gap-1.5 border border-white/20 text-white text-[13px] font-semibold px-3.5 py-2 rounded-md hover:bg-white/10 disabled:opacity-60 transition-all"
                      >
                        {repaying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Repay
                      </button>
                    )}
                    {inv.status === 'Repaid' && (
                      <span className="flex items-center gap-1.5 text-[13px] text-zinc-400"><CheckCircle2 size={14} /> Settled</span>
                    )}
                    {!inv.x_asset_id && (
                      <button
                        onClick={() => act(hash, api.mintXChain, 'mint')}
                        disabled={minting}
                        className="flex items-center gap-1.5 border border-white/15 text-zinc-300 text-[13px] px-3 py-2 rounded-md hover:bg-white/5 disabled:opacity-60 transition-all"
                        title="Register as an Avalanche X-Chain native token"
                      >
                        {minting ? <Loader2 size={14} className="animate-spin" /> : <Boxes size={14} />} X-Chain
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
