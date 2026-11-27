/** VeriFlow backend API client (with auth token + session helpers). */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

const TOKEN_KEY = 'veriflow_token';
const USER_KEY = 'veriflow_user';

export const getToken = () =>
  typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY);

export const getUser = () => {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(window.localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
};

export const setSession = (token, user) => {
  window.localStorage.setItem(TOKEN_KEY, token);
  window.localStorage.setItem(USER_KEY, JSON.stringify(user));
};

export const clearSession = () => {
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_KEY);
};

function errorMessage(detail, status) {
  if (!detail) return `Request failed (${status})`;
  if (typeof detail === 'string') return detail;
  return detail.message || detail.error || `Request failed (${status})`;
}

async function req(path, { method = 'GET', body, auth = false, form = false } = {}) {
  const headers = {};
  if (!form) headers['Content-Type'] = 'application/json';
  if (auth) {
    const t = getToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(data?.detail, res.status));
  return data;
}

export const api = {
  register: (body) => req('/api/v1/auth/register', { method: 'POST', body }),
  login: (body) => req('/api/v1/auth/login', { method: 'POST', body }),
  me: () => req('/api/v1/auth/me', { auth: true }),

  // Account security
  requestVerification: () => req('/api/v1/auth/request-verification', { method: 'POST', auth: true }),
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
  notifications: () => req('/api/v1/notifications', { auth: true }),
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
