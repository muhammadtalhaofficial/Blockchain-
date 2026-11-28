/** VeriFlow backend API client (with auth token + session helpers). */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

const TOKEN_KEY = 'veriflow_token';
const USER_KEY = 'veriflow_user';
const SESSION_DAYS = 7;

// ── Cookie helpers ─────────────────────────────────────────────────────────
// The session is mirrored into cookies as well as localStorage, so it survives
// reloads even when one store is cleared/unavailable (private mode, storage
// partitioning, etc.). These cookies are scoped to the frontend origin — the
// backend authenticates with the Bearer token, never the cookie, so there's no
// CSRF surface. They are not httpOnly (JS needs to read the token), same trust
// level as localStorage.
function setCookie(name, value, days = SESSION_DAYS) {
  if (typeof document === 'undefined') return;
  const maxAge = days * 24 * 60 * 60;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

function getCookie(name) {
  if (typeof document === 'undefined') return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = document.cookie.match(new RegExp('(?:^|; )' + escaped + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function deleteCookie(name) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}

// ── Session (localStorage + cookie, read falls back between them) ───────────
const lsGet = (k) => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    /* storage blocked — cookie still holds it */
  }
};
const lsDel = (k) => {
  try {
    window.localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
};

export const getToken = () => {
  if (typeof window === 'undefined') return null;
  return lsGet(TOKEN_KEY) || getCookie(TOKEN_KEY);
};

export const getUser = () => {
  if (typeof window === 'undefined') return null;
  const raw = lsGet(USER_KEY) || getCookie(USER_KEY);
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const setSession = (token, user) => {
  const u = JSON.stringify(user);
  lsSet(TOKEN_KEY, token);
  lsSet(USER_KEY, u);
  setCookie(TOKEN_KEY, token);
  setCookie(USER_KEY, u);
  clearCache(); // a new identity invalidates any cached responses
};

export const clearSession = () => {
  lsDel(TOKEN_KEY);
  lsDel(USER_KEY);
  deleteCookie(TOKEN_KEY);
  deleteCookie(USER_KEY);
  clearCache();
};

// ── Response cache + in-flight de-duplication ──────────────────────────────
// A short-lived cache for GET responses, plus de-duplication so several
// components asking for the same thing at once share ONE network request. Any
// mutation (POST/PUT/DELETE) clears the cache so reads never go stale after a
// change. Pass { noCache: true } to bypass (e.g. live polling).
const DEFAULT_TTL_MS = 8000;
const _cache = new Map(); // key -> { expires, data }
const _inflight = new Map(); // key -> Promise

function clearCache() {
  _cache.clear();
  _inflight.clear();
}

// Exposed so callers can force-refresh after an action the backend changed
// out-of-band (e.g. an on-chain tx the API will reflect on next read).
export const invalidateCache = clearCache;

// Map backend error codes to clear, human messages.
const FRIENDLY = {
  INVALID_CREDENTIALS: 'Incorrect email or password.',
  EMAIL_TAKEN: 'An account with this email already exists. Try signing in instead.',
  EMAIL_NOT_VERIFIED: 'Please verify your email first — check your inbox for the code.',
  TOTP_REQUIRED: 'Enter your two-factor authentication code.',
  INVALID_TOTP: 'Invalid authentication code. Please try again.',
  INVALID_OR_EXPIRED_TOKEN: 'That code is invalid or has expired. Request a new one.',
  EMAIL_NOT_CONFIGURED: 'Email delivery isn’t set up on the server. Contact support.',
  EMAIL_SEND_FAILED: 'We couldn’t send the email just now. Please try again shortly.',
  ACCOUNT_SUSPENDED: 'This account has been suspended. Contact support.',
  USER_NOT_FOUND: 'We couldn’t find an account for that email.',
  FILE_TOO_LARGE: 'That file is too large.',
};

// Extract a stable error code from the backend's {detail:{error}} shape.
function errorCode(detail) {
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) return detail.error;
  return undefined;
}

// Turn a failed response into a friendly message. Handles our error codes,
// FastAPI/Pydantic validation (422, e.g. a malformed email), rate limiting,
// and generic status fallbacks.
function friendlyMessage(detail, status) {
  const code = errorCode(detail);
  if (code && FRIENDLY[code]) return FRIENDLY[code];

  // Pydantic validation errors come back as a list of {loc, msg, type}.
  if (Array.isArray(detail) && detail.length) {
    const fields = detail.map((d) => (Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '')).join(',');
    if (/email/i.test(fields)) return 'Please enter a valid email address.';
    if (/password/i.test(fields)) return 'Password must be at least 6 characters.';
    return detail[0]?.msg ? `Please check your input: ${detail[0].msg}.` : 'Please check the information you entered.';
  }

  if (status === 429) return 'Too many attempts. Please wait a moment and try again.';
  if (status === 401) return code ? FRIENDLY[code] || 'Please sign in again.' : 'Your session has expired. Please sign in again.';
  if (status === 403) return 'You don’t have permission to do that.';
  if (status === 404) return 'Not found.';
  if (status >= 500) return 'Something went wrong on our end. Please try again in a moment.';
  if (typeof detail === 'string') return detail;
  return code || `Request failed (${status}).`;
}

// The single network call (no cache/dedup logic here).
async function fetchJson(path, { method, body, auth, form, timeout = 15000 }) {
  const headers = {};
  if (!form) headers['Content-Type'] = 'application/json';
  if (auth) {
    const t = getToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }

  let res;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeout)
    : null;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: form ? body : body ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const e = new Error('The server took too long to respond. Please try again.');
      e.code = 'TIMEOUT';
      throw e;
    }
    // Network error / server unreachable — fetch rejects before any response.
    const e = new Error('Can’t reach the server. Check your connection and try again.');
    e.code = 'NETWORK';
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(friendlyMessage(data?.detail, res.status));
    e.code = errorCode(data?.detail); // raw code for flow logic (e.g. TOTP_REQUIRED)
    e.status = res.status;
    throw e;
  }
  return data;
}

async function req(path, opts = {}) {
  const {
    method = 'GET',
    auth = false,
    noCache = false,
    ttl = DEFAULT_TTL_MS,
    timeout = 15000,
  } = opts;
  const cacheable = method === 'GET' && !noCache;

  if (!cacheable) {
    const data = await fetchJson(path, { method, body: opts.body, auth, form: opts.form, timeout });
    // Any write invalidates cached reads so the UI never shows stale data.
    if (method !== 'GET') clearCache();
    return data;
  }

  // Cache key includes the identity so one user's data never leaks to another.
  const key = `${path}|${auth ? getToken() || '' : ''}`;
  const hit = _cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;

  // De-dupe: concurrent identical GETs share a single in-flight request.
  if (_inflight.has(key)) return _inflight.get(key);

  const p = (async () => {
    const data = await fetchJson(path, { method: 'GET', body: undefined, auth, form: false, timeout });
    _cache.set(key, { expires: Date.now() + ttl, data });
    return data;
  })();
  _inflight.set(key, p);
  try {
    return await p;
  } finally {
    _inflight.delete(key);
  }
}

export const api = {
  register: (body) => req('/api/v1/auth/register', { method: 'POST', body }),
  login: (body) => req('/api/v1/auth/login', { method: 'POST', body }),
  me: () => req('/api/v1/auth/me', { auth: true }),

  // Account security
  requestVerification: () => req('/api/v1/auth/request-verification', { method: 'POST', auth: true }),
  resendVerification: (email) => req('/api/v1/auth/resend-verification', { method: 'POST', body: { email } }),
  verifyEmail: (token) => req('/api/v1/auth/verify-email', { method: 'POST', body: { token } }),
  requestReset: (email) => req('/api/v1/auth/request-reset', { method: 'POST', body: { email } }),
  resetPassword: (token, new_password) =>
    req('/api/v1/auth/reset-password', { method: 'POST', body: { token, new_password } }),
  totpSetup: () => req('/api/v1/auth/2fa/setup', { method: 'POST', auth: true }),
  totpEnable: (code) => req('/api/v1/auth/2fa/enable', { method: 'POST', body: { code }, auth: true }),
  totpDisable: (code) => req('/api/v1/auth/2fa/disable', { method: 'POST', body: { code }, auth: true }),
  recoveryStatus: () => req('/api/v1/auth/2fa/recovery-status', { auth: true }),
  regenerateRecovery: (code) =>
    req('/api/v1/auth/2fa/recovery/regenerate', { method: 'POST', body: { code }, auth: true }),

  // Invoices + financing
  verifyInvoice: (body) => req('/api/v1/verify-invoice', { method: 'POST', body, auth: true }),
  listInvoices: () => req('/api/v1/invoices', { auth: true }),
  fund: (hash) => req(`/api/v1/invoices/${hash}/fund`, { method: 'POST', auth: true }),
  repay: (hash) => req(`/api/v1/invoices/${hash}/repay`, { method: 'POST', auth: true }),
  mintXChain: (hash) => req(`/api/v1/invoices/${hash}/mint-xchain`, { method: 'POST' }),

  // Liquidity pool + payouts
  poolStats: () => req('/api/v1/pool'),
  poolPosition: () => req('/api/v1/pool/position', { auth: true }),
  poolDeposit: (amount) => req('/api/v1/pool/deposit', { method: 'POST', body: { amount }, auth: true }),
  poolWithdraw: (amount) => req('/api/v1/pool/withdraw', { method: 'POST', body: { amount }, auth: true }),
  poolClaim: (amount) => req('/api/v1/pool/claim', { method: 'POST', body: { amount }, auth: true }),

  // Notifications
  notifications: () => req('/api/v1/notifications', { auth: true, noCache: true }),
  readNotifications: (id) => req('/api/v1/notifications/read', { method: 'POST', body: { id: id ?? null }, auth: true }),

  // Secondary market
  market: () => req('/api/v1/market'),
  marketList: (invoice_hash, price) =>
    req('/api/v1/market/list', { method: 'POST', body: { invoice_hash, price }, auth: true }),
  marketBuy: (listing_id) => req('/api/v1/market/buy', { method: 'POST', body: { listing_id }, auth: true }),
  marketCancel: (listing_id) => req('/api/v1/market/cancel', { method: 'POST', body: { listing_id }, auth: true }),
  marketBook: (hash) => req(`/api/v1/market/book/${hash}`),
  placeBid: (invoice_hash, price) =>
    req('/api/v1/market/bid', { method: 'POST', body: { invoice_hash, price }, auth: true }),
  acceptBid: (bid_id) => req('/api/v1/market/bid/accept', { method: 'POST', body: { bid_id }, auth: true }),
  cancelBid: (bid_id) => req('/api/v1/market/bid/cancel', { method: 'POST', body: { bid_id }, auth: true }),

  // P-Chain subnet
  subnet: () => req('/api/v1/subnet'),
  addValidator: (name, stake) =>
    req('/api/v1/subnet/validators', { method: 'POST', body: { name, stake }, auth: true }),

  // Admin
  adminOverview: () => req('/api/v1/admin/overview', { auth: true }),
  adminSuspendUser: (email, suspended) =>
    req('/api/v1/admin/users/suspend', { method: 'POST', body: { email, suspended }, auth: true }),
  adminForceSettle: (hash) => req(`/api/v1/admin/invoices/${hash}/force-settle`, { method: 'POST', auth: true }),
  adminCancelListing: (listing_id) =>
    req(`/api/v1/admin/listings/${listing_id}/cancel`, { method: 'POST', auth: true }),

  ocr: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return req('/api/v1/ocr-invoice', { method: 'POST', body: fd, form: true });
  },
  stats: () => req('/api/v1/stats'),
};
