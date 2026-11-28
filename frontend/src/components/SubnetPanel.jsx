import React, { useEffect, useState, useCallback } from 'react';
import { Cpu, Activity, ShieldCheck, Loader2, Plus, LogIn } from 'lucide-react';
import { api, getUser } from '../lib/api';

const avax = (n) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} AVAX`;

export default function SubnetPanel({ user, onRequireAuth }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [name, setName] = useState('');
  const [stake, setStake] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const me = (user || getUser())?.email;

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await api.subnet());
    } catch (e) {
      setLoadError(e?.message || 'Could not load subnet data.');
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const addNode = async () => {
    setError(null);
    if (!me) return onRequireAuth?.();
    if (!name.trim() || !(parseFloat(stake) > 0)) return;
    setBusy(true);
    try {
      setData(await api.addValidator(name.trim(), parseFloat(stake)));
      setName('');
      setStake('');
    } catch (e) {
      setError(e?.message || 'Could not register validator');
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <div className="glass-mono rounded-2xl p-7 flex items-center justify-between gap-3">
        {loadError ? (
          <>
            <p className="text-sm text-zinc-400 m-0">{loadError}</p>
            <button onClick={refresh} className="text-sm text-white border border-white/15 rounded-md px-3 py-2">Retry</button>
          </>
        ) : (
          <span className="flex items-center gap-3 text-zinc-500"><Loader2 size={16} className="animate-spin" /> Loading subnet…</span>
        )}
      </div>
    );
  }

  const healthy = data.consensus === 'Healthy';

  return (
    <div className="glass-mono glass-mono-hover rounded-2xl p-7">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2.5">
          <Cpu size={20} strokeWidth={1.6} className="text-white" />
          <h2 className="text-lg font-semibold tracking-tight text-white">P-Chain AI Validator Subnet</h2>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.15em] ${
            healthy ? 'text-emerald-400' : 'text-amber-400'
          }`}
        >
          <ShieldCheck size={13} /> {data.consensus}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Validators', value: `${data.active_count}/${data.validator_count}` },
          { label: 'Total Stake', value: avax(data.total_stake_avax) },
          { label: 'Avg Performance', value: data.avg_performance ?? data.avg_ai_score },
          { label: 'Avg Uptime', value: `${data.avg_uptime}%` },
        ].map((t) => (
          <div key={t.label} className="rounded-lg border border-white/10 bg-black/40 p-4">
            <span className="text-[11px] uppercase tracking-[0.15em] text-zinc-500">{t.label}</span>
            <h3 className="text-xl font-semibold text-white mt-1.5 tabular-nums">{t.value}</h3>
          </div>
        ))}
      </div>

      <div className="text-[11px] uppercase tracking-[0.15em] text-zinc-500 mb-2 flex flex-wrap items-center gap-2">
        <span>Subnet {data.subnet_id} · quorum {data.quorum_threshold}</span>
        <span className={`px-1.5 py-0.5 rounded ${data.source === 'live-pchain' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/5 text-zinc-400'}`}>
          {data.source === 'live-pchain' ? 'live P-Chain' : 'simulated'}
        </span>
      </div>

      <div className="rounded-lg border border-white/10 overflow-x-auto mb-6">
        <table className="w-full text-left">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-zinc-500 border-b border-white/10">
              <th className="px-4 py-2.5 font-medium">Node</th>
              <th className="px-4 py-2.5 font-medium">Operator</th>
              <th className="px-4 py-2.5 font-medium text-right">Stake</th>
              <th className="px-4 py-2.5 font-medium text-right">Performance</th>
              <th className="px-4 py-2.5 font-medium text-right">Uptime</th>
              <th className="px-4 py-2.5 font-medium text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.validators.map((v) => (
              <tr key={v.node_id} className="border-b border-white/5 last:border-0 text-sm">
                <td className="px-4 py-2.5">
                  <div className="text-white font-medium">{v.name}</div>
                  <div className="text-[11px] text-zinc-600 font-mono truncate max-w-[160px]">{v.node_id}</div>
                </td>
                <td className="px-4 py-2.5 text-zinc-400 text-[13px]">{v.operator || '—'}</td>
                <td className="px-4 py-2.5 text-right text-white tabular-nums">{avax(v.stake)}</td>
                <td className="px-4 py-2.5 text-right text-emerald-300 tabular-nums">{v.performance ?? v.ai_score}</td>
                <td className="px-4 py-2.5 text-right text-zinc-300 tabular-nums">{v.uptime}%</td>
                <td className="px-4 py-2.5 text-right">
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <Activity size={11} /> {v.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] text-zinc-500 mb-6">
        {data.source === 'live-pchain'
          ? 'Validator set, stake, uptime and status are read live from the Avalanche Fuji P-Chain. Performance = 85% uptime + 15% stake weight (both on-chain).'
          : 'Showing the local registry (no P-Chain RPC configured). Performance = 85% uptime + 15% stake weight.'}
      </p>

      {/* Register a validator */}
      <div className="rounded-lg border border-white/10 bg-black/40 p-5">
        <div className="flex items-center gap-2 mb-3">
          <Plus size={16} className="text-zinc-400" />
          <h4 className="text-sm font-medium text-white m-0">Register a validator node</h4>
        </div>
        {data.source === 'live-pchain' ? (
          <p className="text-[13px] leading-relaxed text-zinc-400">
            These validators are read live from Avalanche Fuji. Joining the real validator set isn't done from a web
            form — it requires running an Avalanche node and submitting a P-Chain <code className="text-zinc-300">addValidator</code> staking
            transaction. This panel reflects the live network.
          </p>
        ) : !me ? (
          <button
            onClick={onRequireAuth}
            className="flex items-center gap-2 text-sm bg-white text-black font-semibold px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors"
          >
            <LogIn size={14} /> Sign in to stake
          </button>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Node name"
              className="flex-1 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40"
            />
            <input
              type="number"
              value={stake}
              onChange={(e) => setStake(e.target.value)}
              placeholder="Stake (AVAX)"
              className="sm:w-40 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40"
            />
            <button
              onClick={addNode}
              disabled={busy || !name.trim() || !(parseFloat(stake) > 0)}
              className="bg-white text-black font-semibold text-sm px-5 py-2.5 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-40 flex items-center gap-2 whitespace-nowrap"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add node
            </button>
          </div>
        )}
        {error && <p className="mt-3 text-[13px] text-zinc-300">{error}</p>}
      </div>
    </div>
  );
}
