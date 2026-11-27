import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Loader2, Briefcase, Landmark, ShieldCheck, KeyRound, ArrowLeft } from 'lucide-react';
import { api, setSession } from '../lib/api';

export default function AuthModal({ isOpen, onClose, onAuth }) {
  const [mode, setMode] = useState('login'); // login | register | twofa | forgot | reset
  const [role, setRole] = useState('business');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const reset = () => {
    setError(null);
    setNotice(null);
  };
  const go = (m) => {
    setMode(m);
    reset();
  };

  const finish = (res) => {
    setSession(res.token, res.user);
    onAuth?.(res.user);
    onClose?.();
    setTotp('');
    setPassword('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    reset();
    try {
      if (mode === 'register') {
        finish(await api.register({ email, name, password, role }));
      } else {
        try {
          finish(await api.login({ email, password }));
        } catch (err) {
          if ((err.message || '').includes('TOTP_REQUIRED')) {
            setMode('twofa');
          } else {
            throw err;
          }
        }
      }
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const submitTotp = async (e) => {
    e.preventDefault();
    setBusy(true);
    reset();
    try {
      finish(await api.login({ email, password, totp }));
    } catch (err) {
      setError((err.message || '').includes('INVALID_TOTP') ? 'Invalid code, try again' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async (e) => {
    e.preventDefault();
    setBusy(true);
    reset();
    try {
      const res = await api.requestReset(email);
      // In this testnet demo the token is returned directly (no SMTP).
      setResetToken(res.token && res.token !== '—' ? res.token : '');
      setNotice(
        res.token && res.token !== '—'
          ? 'Reset code issued below (demo mode — normally emailed).'
          : 'If that email exists, a reset code has been sent.'
      );
      setMode('reset');
    } catch (err) {
      setError(err.message || 'Could not request reset');
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e) => {
    e.preventDefault();
    setBusy(true);
    reset();
    try {
      await api.resetPassword(resetToken, password);
      setNotice('Password updated. You can sign in now.');
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(err.message || 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full px-3 py-2.5 bg-black/60 border border-white/10 rounded-md text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-white/40 transition-colors';

  const titles = {
    login: 'Sign in', register: 'Create your account', twofa: 'Two-factor authentication',
    forgot: 'Reset your password', reset: 'Set a new password',
  };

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
            aria-label="Authentication"
            className="glass-mono rounded-2xl p-6 w-full max-w-sm"
            initial={{ scale: 0.94, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.94, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                {mode === 'twofa' && <ShieldCheck size={16} className="text-emerald-400" />}
                {(mode === 'forgot' || mode === 'reset') && <KeyRound size={16} className="text-zinc-300" />}
                {titles[mode]}
              </h3>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            {notice && (
              <p className="mb-4 text-[12px] text-emerald-300 border border-emerald-500/20 bg-emerald-500/[0.05] rounded-md px-3 py-2">
                {notice}
              </p>
            )}

            {/* LOGIN / REGISTER */}
            {(mode === 'login' || mode === 'register') && (
              <>
                {mode === 'register' && (
                  <div className="grid grid-cols-2 gap-2 mb-4">
                    {[
                      { id: 'business', label: 'Business', icon: <Briefcase size={15} /> },
                      { id: 'investor', label: 'Investor', icon: <Landmark size={15} /> },
                    ].map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setRole(r.id)}
                        className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm transition-all ${
                          role === r.id ? 'bg-white text-black border-white' : 'border-white/15 text-zinc-300 hover:bg-white/5'
                        }`}
                      >
                        {r.icon} {r.label}
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={submit} className="space-y-3">
                  {mode === 'register' && (
                    <input className={field} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
                  )}
                  <input className={field} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  <input className={field} type="password" placeholder="Password (min 6 chars)" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />

                  {error && <p className="text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}

                  <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 disabled:opacity-60 transition-colors">
                    {busy ? <Loader2 size={15} className="animate-spin" /> : mode === 'register' ? 'Create account' : 'Sign in'}
                  </button>
                </form>

                {mode === 'login' && (
                  <button onClick={() => go('forgot')} className="mt-3 w-full text-center text-[12px] text-zinc-500 hover:text-white transition-colors">
                    Forgot password?
                  </button>
                )}

                <p className="mt-3 text-center text-[12px] text-zinc-500">
                  {mode === 'register' ? 'Already have an account?' : 'New to VeriFlow?'}{' '}
                  <button onClick={() => go(mode === 'register' ? 'login' : 'register')} className="text-white hover:underline">
                    {mode === 'register' ? 'Sign in' : 'Create one'}
                  </button>
                </p>
              </>
            )}

            {/* 2FA CODE */}
            {mode === 'twofa' && (
              <form onSubmit={submitTotp} className="space-y-3">
                <p className="text-[13px] text-zinc-400">Enter the 6-digit code from your authenticator app.</p>
                <input
                  className={`${field} tracking-[0.5em] text-center text-lg`}
                  inputMode="numeric" maxLength={6} placeholder="000000"
                  value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} autoFocus required
                />
                {error && <p className="text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}
                <button type="submit" disabled={busy || totp.length < 6} className="w-full flex items-center justify-center gap-2 bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 disabled:opacity-50 transition-colors">
                  {busy ? <Loader2 size={15} className="animate-spin" /> : 'Verify & sign in'}
                </button>
                <button type="button" onClick={() => go('login')} className="w-full flex items-center justify-center gap-1 text-[12px] text-zinc-500 hover:text-white transition-colors">
                  <ArrowLeft size={12} /> Back
                </button>
              </form>
            )}

            {/* FORGOT */}
            {mode === 'forgot' && (
              <form onSubmit={submitForgot} className="space-y-3">
                <p className="text-[13px] text-zinc-400">Enter your email to receive a reset code.</p>
                <input className={field} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                {error && <p className="text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}
                <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 disabled:opacity-60 transition-colors">
                  {busy ? <Loader2 size={15} className="animate-spin" /> : 'Send reset code'}
                </button>
                <button type="button" onClick={() => go('login')} className="w-full flex items-center justify-center gap-1 text-[12px] text-zinc-500 hover:text-white transition-colors">
                  <ArrowLeft size={12} /> Back to sign in
                </button>
              </form>
            )}

            {/* RESET */}
            {mode === 'reset' && (
              <form onSubmit={submitReset} className="space-y-3">
                <input className={`${field} font-mono text-[12px]`} placeholder="Reset code" value={resetToken} onChange={(e) => setResetToken(e.target.value)} required />
                <input className={field} type="password" placeholder="New password (min 6 chars)" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
                {error && <p className="text-[12px] text-zinc-300 border border-white/15 rounded-md px-3 py-2">{error}</p>}
                <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 disabled:opacity-60 transition-colors">
                  {busy ? <Loader2 size={15} className="animate-spin" /> : 'Update password'}
                </button>
                <button type="button" onClick={() => go('login')} className="w-full flex items-center justify-center gap-1 text-[12px] text-zinc-500 hover:text-white transition-colors">
                  <ArrowLeft size={12} /> Back to sign in
                </button>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
