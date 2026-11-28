import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Bell, Check, Loader2 } from 'lucide-react';
import { api } from '../lib/api';

const ICONS = {
  funded: '💸', repaid: '✅', yield: '🌱', payout: '🏦', deposit: '📥',
  sold: '🔁', bought: '🎟️', verify: '📧', verified: '🔓', reset: '🔑',
  security: '🛡️', subnet: '🧠', default: '🔔',
};

const timeAgo = (ts) => {
  const s = Math.floor(Date.now() / 1000 - ts);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

export default function NotificationBell({ user }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ unread: 0, items: [] });
  const [loading, setLoading] = useState(false);
  const ref = useRef(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setData(await api.notifications());
    } catch {
      /* ignore */
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setData({ unread: 0, items: [] });
      return;
    }
    load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 30000);
    return () => clearInterval(t);
  }, [user, load]);

  // Close on outside click.
  useEffect(() => {
    const onDoc = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next) await load();
  };

  const markAll = async () => {
    setLoading(true);
    try {
      await api.readNotifications();
      await load();
    } finally {
      setLoading(false);
    }
  };

  if (!user) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={toggle}
        aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ''}`}
        className="relative w-9 h-9 flex items-center justify-center rounded-full text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
      >
        <Bell size={17} strokeWidth={1.7} />
        {data.unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-emerald-500 text-black text-[10px] font-bold flex items-center justify-center">
            {data.unread > 9 ? '9+' : data.unread}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed left-3 right-3 top-16 mt-2 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:w-[340px] max-h-[460px] overflow-hidden rounded-xl border border-white/10 bg-[#0b0b0d]/95 backdrop-blur-xl shadow-2xl z-50 flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <span className="text-sm font-semibold text-white">Notifications</span>
            {data.items.some((n) => !n.read) && (
              <button
                onClick={markAll}
                disabled={loading}
                className="flex items-center gap-1 text-[12px] text-zinc-400 hover:text-white transition-colors"
              >
                {loading ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Mark all read
              </button>
            )}
          </div>
          <div className="overflow-y-auto">
            {data.items.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-zinc-500">No notifications yet.</div>
            ) : (
              data.items.map((n) => (
                <div
                  key={n.id}
                  className={`flex gap-3 px-4 py-3 border-b border-white/5 ${n.read ? 'opacity-60' : 'bg-white/[0.03]'}`}
                >
                  <span className="text-[15px] leading-none mt-0.5">{ICONS[n.kind] || ICONS.default}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-white truncate">{n.title}</span>
                      <span className="text-[10px] text-zinc-500 whitespace-nowrap">{timeAgo(n.created_at)}</span>
                    </div>
                    {n.body && <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug break-words">{n.body}</p>}
                  </div>
                  {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-1.5 shrink-0" />}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
