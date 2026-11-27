import React, { useEffect, useState, useCallback } from 'react';
import { ShieldAlert, Loader2, RefreshCw, Users, Landmark, FileText, Ban, RotateCcw, Gavel } from 'lucide-react';
import { api } from '../lib/api';

const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

function StatTile({ label, value, accent }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/40 p-4">
      <span className="text-[11px] uppercase tracking-[0.15em] text-zinc-500">{label}</span>
      <h3 className={`text-xl font-semibold mt-1.5 tabular-nums ${accent || 'text-white'}`}>{value}</h3>
    </div>
  );
}

export default function AdminDashboard({ user }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.adminOverview());
    } catch (e) {
      setError(e?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (key, fn) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e?.message || 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const toggleSuspend = (u) =>
    act(`u:${u.email}`, () => api.adminSuspendUser(u.email, !u.suspended));
  const forceSettle = (inv) =>
    act(`i:${inv.invoice_hash}`, () => api.adminForceSettle(inv.invoice_hash));

  if (user?.role !== 'admin') {
    return (
      <div className="glass-mono rounded-2xl p-10 text-center">
        <ShieldAlert size={28} className="text-amber-400 mx-auto mb-3" />
        <h3 className="text-white font-semibold mb-1">Admin access required</h3>
        <p className="text-sm text-zinc-500">
          Sign in with an operator account to view the ops dashboard.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="glass-mono rounded-2xl p-10 flex items-center justify-center gap-3 text-zinc-500">
        <Loader2 size={16} className="animate-spin" /> Loading ops data…
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-mono rounded-2xl p-10 text-center text-zinc-300">
        {error}
        <button onClick={load} className="block mx-auto mt-4 text-sm text-white underline">Retry</button>
      </div>
    );
  }

  const { stats, pool, subnet, users, investors, invoices } = data;

  return (
    <div className="glass-mono rounded-2xl p-7">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2.5">
          <ShieldAlert size={20} strokeWidth={1.6} className="text-white" />
          <h2 className="text-lg font-semibold tracking-tight text-white">Operations Dashboard</h2>
        </div>
        <button
          onClick={load}
          className="flex items-center gap-1.5 text-[12px] text-zinc-400 hover:text-white transition-colors"
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error && (
        <p className="mb-4 text-[12px] text-rose-300 border border-rose-500/20 rounded-md px-3 py-2">{error}</p>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <StatTile label="Invoices" value={stats.total_invoices_registered} />
        <StatTile label="Financed" value={usd(stats.total_liquidity_financed_usd)} />
        <StatTile label="Fraud Blocked" value={stats.duplicate_financing_attempts_blocked} accent="text-amber-300" />
        <StatTile label="Pool TVL" value={usd(pool.tvl)} accent="text-emerald-300" />
        <StatTile label="Deployed" value={usd(pool.deployed)} />
        <StatTile label="Yield Generated" value={usd(pool.yield_total)} accent="text-emerald-300" />
        <StatTile label="Paid Out" value={usd(pool.yield_paid_out)} />
        <StatTile label="Subnet" value={subnet.consensus} accent={subnet.consensus === 'Healthy' ? 'text-emerald-300' : 'text-amber-300'} />
      </div>

      {/* Investors */}
      <SectionTable
        icon={<Landmark size={15} />}
        title={`Liquidity Providers (${investors.length})`}
        head={['Investor', 'Deposited', 'Yield Accrued', 'Claimed', 'Claimable']}
        rows={investors.map((i) => [
          i.investor,
          usd(i.deposited),
          usd(i.accrued),
          usd(i.claimed),
          usd(i.claimable),
        ])}
        empty="No liquidity providers yet."
      />

      {/* Invoices */}
      <SectionTable
        icon={<FileText size={15} />}
        title={`Invoices (${invoices.length})`}
        head={['Invoice', 'Issuer', 'Amount', 'Grade', 'Status']}
        rows={invoices.map((i) => [
          i.invoice_number || '—',
          i.issuer || '—',
          usd(i.amount),
          i.credit_grade || '—',
          i.status,
        ])}
        items={invoices}
        actionHeader="Action"
        renderAction={(inv) =>
          ['Repaid', 'Settled'].includes(inv.status) ? (
            <span className="text-[11px] text-zinc-600">—</span>
          ) : (
            <button
              onClick={() => forceSettle(inv)}
              disabled={busy === `i:${inv.invoice_hash}`}
              className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 border border-amber-500/30 rounded px-2 py-1 disabled:opacity-50"
            >
              {busy === `i:${inv.invoice_hash}` ? <Loader2 size={11} className="animate-spin" /> : <Gavel size={11} />}
              Force-settle
            </button>
          )
        }
        empty="No invoices registered."
      />

      {/* Users */}
      <SectionTable
        icon={<Users size={15} />}
        title={`Users (${users.length})`}
        head={['Email', 'Name', 'Role', 'Verified', '2FA']}
        rows={users.map((u) => [
          u.email,
          u.name || '—',
          u.suspended ? `${u.role} · suspended` : u.role,
          u.email_verified ? 'Yes' : 'No',
          u.totp_enabled ? 'On' : 'Off',
        ])}
        items={users}
        actionHeader="Action"
        renderAction={(u) =>
          u.role === 'admin' ? (
            <span className="text-[11px] text-zinc-600">—</span>
          ) : (
            <button
              onClick={() => toggleSuspend(u)}
              disabled={busy === `u:${u.email}`}
              className={`inline-flex items-center gap-1 text-[11px] border rounded px-2 py-1 disabled:opacity-50 ${
                u.suspended
                  ? 'text-emerald-300 hover:text-emerald-200 border-emerald-500/30'
                  : 'text-rose-300 hover:text-rose-200 border-rose-500/30'
              }`}
            >
              {busy === `u:${u.email}` ? (
                <Loader2 size={11} className="animate-spin" />
              ) : u.suspended ? (
                <RotateCcw size={11} />
              ) : (
                <Ban size={11} />
              )}
              {u.suspended ? 'Reinstate' : 'Suspend'}
            </button>
          )
        }
        empty="No users."
      />
    </div>
  );
}

function SectionTable({ icon, title, head, rows, empty, items, actionHeader, renderAction }) {
  const colCount = head.length + (actionHeader ? 1 : 0);
  return (
    <div className="mb-6 last:mb-0">
      <div className="flex items-center gap-2 mb-3 text-zinc-300">
        {icon}
        <h4 className="text-sm font-medium text-white m-0">{title}</h4>
      </div>
      <div className="rounded-lg border border-white/10 overflow-x-auto">
        <table className="w-full text-left min-w-[520px]">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-zinc-500 border-b border-white/10">
              {head.map((h, i) => (
                <th key={h} className={`px-4 py-2.5 font-medium ${i > 0 ? 'text-right' : ''}`}>{h}</th>
              ))}
              {actionHeader && <th className="px-4 py-2.5 font-medium text-right">{actionHeader}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-4 py-6 text-center text-sm text-zinc-600">{empty}</td>
              </tr>
            ) : (
              rows.map((r, ri) => (
                <tr key={ri} className="border-b border-white/5 last:border-0 text-sm">
                  {r.map((cell, ci) => (
                    <td
                      key={ci}
                      className={`px-4 py-2.5 ${ci > 0 ? 'text-right tabular-nums text-zinc-300' : 'text-white font-mono text-[12px] truncate max-w-[200px]'}`}
                    >
                      {cell}
                    </td>
                  ))}
                  {actionHeader && (
                    <td className="px-4 py-2.5 text-right">{renderAction && items ? renderAction(items[ri]) : null}</td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
