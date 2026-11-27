import React, { useEffect, useState, useCallback } from 'react';
import {
  Store, Tag, Loader2, CheckCircle, Lock, LogIn, ShoppingCart, X,
  BarChart3, ArrowUp, ArrowDown, Check, Gavel,
} from 'lucide-react';
import { api, getUser } from '../lib/api';
import { listToken, buyByHash, cancelByHash, canTradeOnchain } from '../lib/marketplace';
import { txUrl } from '../lib/vault';

const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const mask = (e) => (e ? e.replace(/(.{2}).*(@.*)/, '$1***$2') : '—');

function OrderBook({ book, me, seller, busy, bidPrice, setBidPrice, onBid, onAccept, onCancelBid, onRequireAuth }) {
  const isSeller = me && me === seller;
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-black/50 p-3">
      <div className="grid grid-cols-3 gap-2 text-center mb-3">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">Best Bid</div>
          <div className="text-[13px] font-semibold text-emerald-300">{book.best_bid != null ? usd(book.best_bid) : '—'}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">Best Ask</div>
          <div className="text-[13px] font-semibold text-white">{book.best_ask != null ? usd(book.best_ask) : '—'}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-zinc-500">Spread</div>
          <div className="text-[13px] font-semibold text-zinc-300">{book.spread != null ? usd(book.spread) : '—'}</div>
        </div>
      </div>

      {/* Asks */}
      <div className="flex items-center gap-1 text-[11px] text-zinc-500 mb-1">
        <ArrowUp size={11} /> Asks ({book.depth.asks})
      </div>
      {book.asks.length === 0 ? (
        <div className="text-[11px] text-zinc-600 mb-2">No asks.</div>
      ) : (
        book.asks.map((a) => (
          <div key={a.id} className="flex justify-between text-[12px] text-zinc-300 py-0.5">
            <span>{mask(a.seller)}</span>
            <span className="tabular-nums text-white">{usd(a.price)}</span>
          </div>
        ))
      )}

      {/* Bids */}
      <div className="flex items-center gap-1 text-[11px] text-zinc-500 mt-2 mb-1">
        <ArrowDown size={11} /> Bids ({book.depth.bids})
      </div>
      {book.bids.length === 0 ? (
        <div className="text-[11px] text-zinc-600 mb-2">No bids yet.</div>
      ) : (
        book.bids.map((b) => (
          <div key={b.id} className="flex items-center justify-between text-[12px] py-0.5">
            <span className="text-zinc-300">{mask(b.bidder)}</span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums text-emerald-300">{usd(b.price)}</span>
              {isSeller && (
                <button
                  onClick={() => onAccept(b.id)}
                  disabled={busy === `accept:${b.id}`}
                  className="inline-flex items-center gap-1 text-[10px] text-black bg-emerald-400 hover:bg-emerald-300 rounded px-1.5 py-0.5 disabled:opacity-50"
                >
                  {busy === `accept:${b.id}` ? <Loader2 size={9} className="animate-spin" /> : <Check size={9} />} Accept
                </button>
              )}
              {me === b.bidder && (
                <button
                  onClick={() => onCancelBid(b.id)}
                  disabled={busy === `cbid:${b.id}`}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-white border border-white/15 rounded px-1.5 py-0.5 disabled:opacity-50"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        ))
      )}

      {/* Place a bid */}
      {!isSeller && (
        <div className="flex gap-2 mt-3">
          <input
            type="number"
            placeholder="Your bid (USD)"
            value={bidPrice}
            onChange={(e) => setBidPrice(e.target.value)}
            className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-md text-[12px] text-white focus:outline-none focus:border-white/40"
          />
          <button
            onClick={me ? onBid : onRequireAuth}
            disabled={busy === `bid:${book.invoice_hash?.slice(2)}` || (me && !(parseFloat(bidPrice) > 0))}
            className="bg-white text-black font-semibold text-[12px] px-3 py-1.5 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-40 flex items-center gap-1 whitespace-nowrap"
          >
            <Gavel size={12} /> {me ? 'Place bid' : 'Sign in'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Marketplace({ user, onRequireAuth }) {
  const [listings, setListings] = useState([]);
  const [mine, setMine] = useState([]);
  const [price, setPrice] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(null); // listing id or 'list'
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [bookFor, setBookFor] = useState(null); // invoice_hash of expanded order book
  const [book, setBook] = useState(null);
  const [bidPrice, setBidPrice] = useState('');
  const [txHash, setTxHash] = useState(null);
  const chain = canTradeOnchain(); // marketplace deployed + wallet → on-chain trades
  const me = (user || getUser())?.email;

  const refresh = useCallback(async () => {
    try {
      setListings(await api.market());
    } catch {
      /* ignore */
    }
    if (me) {
      try {
        const invoices = await api.listInvoices();
        // Tradable: funded + unlocked token held by me, not already listed here.
        const listedHashes = new Set((await api.market()).map((l) => l.invoice_hash));
        setMine(
          invoices.filter(
            (i) =>
              i.status === 'Funded' &&
              !i.locked &&
              (i.token_holder || i.issuer) === me &&
              !listedHashes.has(i.invoice_hash)
          )
        );
      } catch {
        setMine([]);
      }
    } else {
      setMine([]);
    }
  }, [me]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const list = async () => {
    setError(null);
    setMsg(null);
    setTxHash(null);
    if (!me) return onRequireAuth?.();
    if (!selected || !(parseFloat(price) > 0)) return;
    setBusy('list');
    try {
      if (chain) {
        const h = await listToken(selected, parseFloat(price)); // on-chain
        setTxHash(h);
      }
      await api.marketList(selected, parseFloat(price)); // ledger (keeps the UI in sync)
      setMsg(chain ? 'Token listed on-chain.' : 'Token listed on the secondary market.');
      setSelected('');
      setPrice('');
      await refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Could not list token');
    } finally {
      setBusy(null);
    }
  };

  const buy = async (l) => {
    setError(null);
    setMsg(null);
    setTxHash(null);
    if (!me) return onRequireAuth?.();
    setBusy(l.id);
    try {
      if (chain) {
        const h = await buyByHash(l.invoice_hash); // on-chain settlement in AVAX
        setTxHash(h);
      }
      const res = await api.marketBuy(l.id); // ledger mirror
      setMsg(`Acquired ${res.invoice_number} for ${usd(res.price)}.`);
      await refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Purchase failed');
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (l) => {
    setBusy(l.id);
    setError(null);
    setTxHash(null);
    try {
      if (chain) {
        const h = await cancelByHash(l.invoice_hash);
        setTxHash(h);
      }
      await api.marketCancel(l.id);
      await refresh();
    } catch (e) {
      setError(e?.shortMessage || e?.message || 'Could not cancel');
    } finally {
      setBusy(null);
    }
  };

  const loadBook = async (hash) => {
    try {
      setBook(await api.marketBook(hash));
    } catch {
      setBook(null);
    }
  };

  const toggleBook = async (hash) => {
    if (bookFor === hash) {
      setBookFor(null);
      setBook(null);
      return;
    }
    setBookFor(hash);
    setBidPrice('');
    await loadBook(hash);
  };

  const placeBid = async (hash) => {
    setError(null);
    setMsg(null);
    if (!me) return onRequireAuth?.();
    if (!(parseFloat(bidPrice) > 0)) return;
    setBusy(`bid:${hash}`);
    try {
      const res = await api.placeBid(hash, parseFloat(bidPrice));
      setMsg(res.matched ? `Bid matched — acquired for ${usd(res.price)}.` : 'Bid placed on the order book.');
      setBidPrice('');
      await loadBook(hash);
      await refresh();
    } catch (e) {
      setError(e?.message || 'Could not place bid');
    } finally {
      setBusy(null);
    }
  };

  const acceptBid = async (bidId, hash) => {
    setBusy(`accept:${bidId}`);
    try {
      const res = await api.acceptBid(bidId);
      setMsg(`Bid accepted — sold for ${usd(res.price)}.`);
      await loadBook(hash);
      await refresh();
    } catch (e) {
      setError(e?.message || 'Could not accept bid');
    } finally {
      setBusy(null);
    }
  };

  const cancelBid = async (bidId, hash) => {
    setBusy(`cbid:${bidId}`);
    try {
      await api.cancelBid(bidId);
      await loadBook(hash);
    } catch (e) {
      setError(e?.message || 'Could not cancel bid');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="glass-mono glass-mono-hover rounded-2xl p-7">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2.5">
          <Store size={20} strokeWidth={1.6} className="text-white" />
          <h2 className="text-lg font-semibold tracking-tight text-white">Invoice-Token Secondary Market</h2>
        </div>
        <span className={`text-[11px] uppercase tracking-[0.15em] ${chain ? 'text-emerald-400' : 'text-zinc-500'}`}>
          {chain ? 'On-chain · Fuji' : 'X-Chain · lockup enforced'}
        </span>
      </div>

      <p className="text-[13px] text-zinc-500 mb-6 leading-relaxed">
        Funded receivables are tokenized on the X-Chain and unlock for trading. Buying a token transfers the
        claim on repayment. Tokens re-lock and settle automatically on repayment.
      </p>

      {/* List a token */}
      <div className="rounded-lg border border-white/10 bg-black/40 p-5 mb-6">
        <div className="flex items-center gap-2 mb-3">
          <Tag size={16} className="text-zinc-400" />
          <h4 className="text-sm font-medium text-white m-0">List one of your receivable tokens</h4>
        </div>
        {!me ? (
          <button
            onClick={onRequireAuth}
            className="flex items-center gap-2 text-sm bg-white text-black font-semibold px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors"
          >
            <LogIn size={14} /> Sign in to trade
          </button>
        ) : mine.length === 0 ? (
          <p className="text-[13px] text-zinc-600">
            No tradable tokens. Fund an invoice in the Business Portal to unlock its token for trading.
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="flex-1 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40"
            >
              <option value="">Select a funded token…</option>
              {mine.map((i) => (
                <option key={i.invoice_hash} value={i.invoice_hash}>
                  {i.invoice_number} · {i.credit_grade} · face {usd(i.amount)}
                </option>
              ))}
            </select>
            <input
              type="number"
              placeholder="Ask price (USD)"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="sm:w-40 px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white focus:outline-none focus:border-white/40"
            />
            <button
              onClick={list}
              disabled={busy === 'list' || !selected || !(parseFloat(price) > 0)}
              className="bg-white text-black font-semibold text-sm px-5 py-2.5 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-40 flex items-center gap-2 whitespace-nowrap"
            >
              {busy === 'list' ? <Loader2 size={14} className="animate-spin" /> : <Tag size={14} />} List token
            </button>
          </div>
        )}
      </div>

      {/* Open listings */}
      <div className="flex items-center gap-2 mb-3">
        <ShoppingCart size={16} className="text-zinc-400" />
        <h4 className="text-sm font-medium text-white m-0">Open listings ({listings.length})</h4>
      </div>
      {listings.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 p-8 text-center text-sm text-zinc-600">
          No tokens listed yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {listings.map((l) => {
            const own = l.seller === me;
            const discount = l.amount > 0 ? Math.round((1 - l.price / l.amount) * 100) : 0;
            return (
              <div key={l.id} className="rounded-lg border border-white/10 bg-black/40 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-semibold text-white">{l.invoice_number}</span>
                  <span className="badge-mono">{l.credit_grade}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center my-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-zinc-500">Face</div>
                    <div className="text-sm font-semibold text-white">{usd(l.amount)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-zinc-500">Ask</div>
                    <div className="text-sm font-semibold text-emerald-300">{usd(l.price)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-zinc-500">APY</div>
                    <div className="text-sm font-semibold text-white">{l.recommended_apy}%</div>
                  </div>
                </div>
                {discount > 0 && (
                  <div className="text-[11px] text-zinc-500 mb-3">{discount}% below face value</div>
                )}
                {own ? (
                  <button
                    onClick={() => cancel(l)}
                    disabled={busy === l.id}
                    className="w-full flex items-center justify-center gap-2 border border-white/20 text-white text-[13px] font-medium px-4 py-2 rounded-md hover:bg-white/10 transition-colors disabled:opacity-40"
                  >
                    {busy === l.id ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />} Cancel listing
                  </button>
                ) : (
                  <button
                    onClick={() => buy(l)}
                    disabled={busy === l.id}
                    className="w-full flex items-center justify-center gap-2 bg-white text-black text-[13px] font-semibold px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-40"
                  >
                    {busy === l.id ? <Loader2 size={14} className="animate-spin" /> : <ShoppingCart size={14} />}
                    Buy for {usd(l.price)}
                  </button>
                )}

                <button
                  onClick={() => toggleBook(l.invoice_hash)}
                  className="mt-2 w-full flex items-center justify-center gap-1.5 text-[12px] text-zinc-400 hover:text-white transition-colors"
                >
                  <BarChart3 size={13} /> {bookFor === l.invoice_hash ? 'Hide' : 'Order book & bids'}
                </button>

                {bookFor === l.invoice_hash && book && (
                  <OrderBook
                    book={book}
                    me={me}
                    seller={l.seller}
                    busy={busy}
                    bidPrice={bidPrice}
                    setBidPrice={setBidPrice}
                    onBid={() => placeBid(l.invoice_hash)}
                    onAccept={(bidId) => acceptBid(bidId, l.invoice_hash)}
                    onCancelBid={(bidId) => cancelBid(bidId, l.invoice_hash)}
                    onRequireAuth={onRequireAuth}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {msg && (
        <div className="mt-5 flex items-center gap-2 text-[13px] text-emerald-300">
          <CheckCircle size={14} /> {msg}
          {txHash && (
            <a href={txUrl(txHash)} target="_blank" rel="noreferrer" className="underline hover:text-emerald-200 inline-flex items-center gap-0.5">
              View transaction <ArrowUp size={12} className="rotate-45" />
            </a>
          )}
        </div>
      )}
      {error && (
        <div className="mt-5 flex items-center gap-2 text-[13px] text-zinc-300">
          <Lock size={14} /> {error}
        </div>
      )}
    </div>
  );
}
