import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Loader2, ShieldCheck, MailCheck, CheckCircle, Copy } from 'lucide-react';
import { api } from '../lib/api';

export default function AccountModal({ isOpen, onClose, user, onUpdated, onSignOut }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [verifyToken, setVerifyToken] = useState('');
  const [verifySent, setVerifySent] = useState(false);
  const [setup, setSetup] = useState(null); // { secret, otpauth_uri }
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState(null); // shown once after enable/regenerate

  if (!user) return null;

  const refresh = async () => {
    try {
      const u = await api.me();
      onUpdated?.(u);
    } catch {
      /* ignore */
    }
  };

  const requestVerify = async () => {
    setError(null);
    setBusy('reqverify');
    try {
      await api.requestVerification();
      setVerifySent(true);
      setVerifyToken('');
    } catch (e) {
      setError(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const doVerify = async () => {
    setError(null);
    setBusy('verify');
    try {
      await api.verifyEmail(verifyToken.trim());
      setVerifyToken('');
      setVerifySent(false);
      await refresh();
    } catch (e) {
      setError(e?.message || 'Invalid code');
    } finally {
      setBusy(null);
    }
  };

  const beginTotp = async () => {
    setError(null);
    setBusy('setup');
    try {
      setSetup(await api.totpSetup());
    } catch (e) {
      setError(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const enableTotp = async () => {
    setError(null);
    setBusy('enable');
    try {
      const res = await api.totpEnable(code);
      setSetup(null);
      setCode('');
      setRecoveryCodes(res.recovery_codes || []);
      await refresh();
    } catch (e) {
      setError(e?.message?.includes('INVALID_TOTP') ? 'Invalid code, try again' : e?.message);
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    setError(null);
    setBusy('regen');
    try {
      const res = await api.regenerateRecovery(code);
      setCode('');
      setRecoveryCodes(res.recovery_codes || []);
    } catch (e) {
      setError(e?.message?.includes('INVALID_TOTP') ? 'Invalid code, try again' : e?.message);
    } finally {
      setBusy(null);
    }
  };

  const copyCodes = () => {
    if (recoveryCodes && navigator.clipboard) {
      navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const disableTotp = async () => {
    setError(null);
    setBusy('disable');
    try {
      await api.totpDisable(code);
      setCode('');
      await refresh();
    } catch (e) {
      setError(e?.message?.includes('INVALID_TOTP') ? 'Invalid code, try again' : e?.message);
    } finally {
      setBusy(null);
    }
  };

  const copySecret = () => {
    if (setup?.secret && navigator.clipboard) {
      navigator.clipboard.writeText(setup.secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const field =
    'w-full px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-white/40 transition-colors';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Account and security"
            className="glass-mono rounded-2xl p-6 w-full max-w-md max-h-[88vh] overflow-y-auto"
            initial={{ scale: 0.94, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.94, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-semibold text-white">Account & security</h3>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            {/* Identity */}
            <div className="rounded-lg border border-white/10 bg-black/40 p-4 mb-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-white">{user.name || user.email}</div>
                  <div className="text-[12px] text-zinc-500">{user.email}</div>
                </div>
                <span className="badge-mono capitalize">{user.role}</span>
              </div>
            </div>

            {/* Email verification */}
            <div className="rounded-lg border border-white/10 bg-black/40 p-4 mb-4">
              <div className="flex items-center gap-2 mb-2">
                <MailCheck size={16} className={user.email_verified ? 'text-emerald-400' : 'text-zinc-400'} />
                <h4 className="text-sm font-medium text-white m-0">Email verification</h4>
                {user.email_verified && (
                  <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle size={12} /> Verified
                  </span>
                )}
              </div>
              {!user.email_verified && (
                <>
                  <p className="text-[12px] text-zinc-500 mb-3">Verify your email to unlock withdrawals.</p>
                  {!verifySent ? (
                    <button
                      onClick={requestVerify}
                      disabled={busy === 'reqverify'}
                      className="text-sm bg-white text-black font-semibold px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-60 flex items-center gap-2"
                    >
                      {busy === 'reqverify' && <Loader2 size={13} className="animate-spin" />} Send verification code
                    </button>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <input
                          className={`${field} font-mono text-[12px]`}
                          value={verifyToken}
                          onChange={(e) => setVerifyToken(e.target.value)}
                          placeholder="Paste the code from your email"
                        />
                        <button
                          onClick={doVerify}
                          disabled={busy === 'verify' || !verifyToken.trim()}
                          className="bg-white text-black font-semibold text-sm px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-60 whitespace-nowrap flex items-center gap-2"
                        >
                          {busy === 'verify' && <Loader2 size={13} className="animate-spin" />} Verify
                        </button>
                      </div>
                      <button onClick={requestVerify} disabled={busy === 'reqverify'} className="mt-2 text-[11px] text-zinc-400 hover:text-white underline disabled:opacity-60">
                        Resend code
                      </button>
                    </>
                  )}
                  <p className="mt-2 text-[11px] text-zinc-600">We emailed a verification code to {user.email}. Enter it above.</p>
                </>
              )}
            </div>

            {/* 2FA */}
            <div className="rounded-lg border border-white/10 bg-black/40 p-4">
              <div className="flex items-center gap-2 mb-2">
                <ShieldCheck size={16} className={user.totp_enabled ? 'text-emerald-400' : 'text-zinc-400'} />
                <h4 className="text-sm font-medium text-white m-0">Two-factor authentication</h4>
                <span className={`ml-auto text-[11px] ${user.totp_enabled ? 'text-emerald-400' : 'text-zinc-500'}`}>
                  {user.totp_enabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>

              {!user.totp_enabled && !setup && (
                <>
                  <p className="text-[12px] text-zinc-500 mb-3">Add a TOTP authenticator app (Google Authenticator, Authy…).</p>
                  <button
                    onClick={beginTotp}
                    disabled={busy === 'setup'}
                    className="text-sm bg-white text-black font-semibold px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-60 flex items-center gap-2"
                  >
                    {busy === 'setup' && <Loader2 size={13} className="animate-spin" />} Set up 2FA
                  </button>
                </>
              )}

              {!user.totp_enabled && setup && (
                <>
                  <p className="text-[12px] text-zinc-500 mb-2">Add this secret key to your authenticator app, then enter the 6-digit code to confirm.</p>
                  <div className="flex items-center gap-2 mb-3">
                    <code className="flex-1 text-[12px] font-mono text-emerald-200 bg-black/50 border border-white/10 rounded-md px-3 py-2 break-all">
                      {setup.secret}
                    </code>
                    <button onClick={copySecret} className="text-zinc-400 hover:text-white p-2" aria-label="Copy secret">
                      {copied ? <CheckCircle size={15} className="text-emerald-400" /> : <Copy size={15} />}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      className={`${field} tracking-[0.4em] text-center`}
                      inputMode="numeric" maxLength={6} placeholder="000000"
                      value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    />
                    <button
                      onClick={enableTotp}
                      disabled={busy === 'enable' || code.length < 6}
                      className="bg-white text-black font-semibold text-sm px-4 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-50 whitespace-nowrap flex items-center gap-2"
                    >
                      {busy === 'enable' && <Loader2 size={13} className="animate-spin" />} Enable
                    </button>
                  </div>
                </>
              )}

              {user.totp_enabled && (
                <>
                  <p className="text-[12px] text-zinc-500 mb-3">Enter a current code to manage 2FA.</p>
                  <input
                    className={`${field} tracking-[0.4em] text-center mb-2`}
                    inputMode="numeric" maxLength={6} placeholder="000000"
                    value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={regenerate}
                      disabled={busy === 'regen' || code.length < 6}
                      className="flex-1 border border-white/20 text-white font-medium text-[13px] px-3 py-2 rounded-md hover:bg-white/10 transition-colors disabled:opacity-50 whitespace-nowrap flex items-center justify-center gap-2"
                    >
                      {busy === 'regen' && <Loader2 size={13} className="animate-spin" />} New recovery codes
                    </button>
                    <button
                      onClick={disableTotp}
                      disabled={busy === 'disable' || code.length < 6}
                      className="border border-rose-500/30 text-rose-300 font-medium text-[13px] px-3 py-2 rounded-md hover:bg-rose-500/10 transition-colors disabled:opacity-50 whitespace-nowrap flex items-center gap-2"
                    >
                      {busy === 'disable' && <Loader2 size={13} className="animate-spin" />} Disable
                    </button>
                  </div>
                </>
              )}

              {recoveryCodes && (
                <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/[0.05] p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h5 className="text-[13px] font-semibold text-amber-200 m-0">Save your recovery codes</h5>
                    <button onClick={copyCodes} className="text-amber-300 hover:text-amber-100 flex items-center gap-1 text-[12px]">
                      {copied ? <CheckCircle size={13} /> : <Copy size={13} />} Copy
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-200/70 mb-3">
                    Each code works once if you lose your authenticator. They won&apos;t be shown again.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[12px] text-white">
                    {recoveryCodes.map((c) => (
                      <span key={c} className="bg-black/40 rounded px-2 py-1 text-center tracking-wider">{c}</span>
                    ))}
                  </div>
                  <button
                    onClick={() => setRecoveryCodes(null)}
                    className="mt-3 w-full text-[12px] text-amber-200/80 hover:text-amber-100 border border-amber-500/20 rounded-md py-1.5 transition-colors"
                  >
                    I&apos;ve saved them
                  </button>
                </div>
              )}
            </div>

            {error && (
              <p className="mt-4 text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>
            )}

            <button
              onClick={() => {
                onSignOut?.();
                onClose?.();
              }}
              className="mt-5 w-full border border-white/15 text-zinc-300 hover:text-white hover:bg-white/5 text-sm font-medium py-2.5 rounded-md transition-colors"
            >
              Sign out
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
