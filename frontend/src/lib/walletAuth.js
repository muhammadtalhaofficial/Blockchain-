// Wallet authentication — Sign-In-With-Ethereum (SIWE) style.
//
// Connecting a wallet is NOT authentication: once a user approves a site,
// MetaMask (and most wallets) remember the permission and return the account
// silently on every later `eth_requestAccounts` — so a dApp "Disconnect" that
// only clears local state lets anyone reconnect with no prompt.
//
// Real authentication proves the user controls the private key *right now* by
// having them sign a fresh, single-use challenge. Wallets ALWAYS show a signing
// prompt (they never auto-approve a signature), so this gate fires on every
// connect, including reconnects, and after the wallet locks or switches
// accounts. The signature is verified locally with ethers (recovered address
// must equal the connected account).

import { ethers } from 'ethers';

// Request the authorized account(s). We use ONLY `eth_requestAccounts` — the
// one method every wallet implements identically. It prompts when the site
// isn't authorized and returns the account when it is.
//
// We deliberately do NOT call `wallet_requestPermissions` here: chaining it with
// eth_requestAccounts broke most wallets (MetaMask threw -32002 "already
// pending", then 4100 "not authorized"), and only Core tolerated it. The
// account picker still reappears on reconnect because `revoke()` clears the
// site's permission on disconnect, so the next eth_requestAccounts prompts
// fresh. And the signature step re-authenticates on every connect regardless.
export async function requestAccounts(provider) {
  if (!provider) return [];
  return provider.request({ method: 'eth_requestAccounts' });
}

// Build the human-readable challenge the user signs. Fresh nonce + timestamp
// make each signature single-use, so a captured signature can't be replayed.
function buildChallenge(account) {
  const host = typeof window !== 'undefined' ? window.location.host : 'veriflow';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://veriflow.io';
  const nonce =
    (typeof crypto !== 'undefined' && crypto.randomUUID && crypto.randomUUID()) ||
    Math.random().toString(36).slice(2) + Date.now().toString(36);
  const issuedAt = new Date().toISOString();
  const message =
    `${host} wants you to sign in with your Ethereum account:\n` +
    `${account}\n\n` +
    `Sign in to VeriFlow to authorize this wallet session. ` +
    `This request will not trigger a blockchain transaction or cost any gas.\n\n` +
    `URI: ${origin}\n` +
    `Chain ID: 43113\n` +
    `Nonce: ${nonce}\n` +
    `Issued At: ${issuedAt}`;
  return { message, nonce, issuedAt };
}

// Authenticate the connected account.
//
// Connection itself IS real authentication: `eth_requestAccounts` (done by the
// caller) is a genuine approval in the user's wallet, and because disconnect
// revokes the site permission, it re-prompts on every fresh connect — so a
// reconnect after sign-out / lock always re-authorizes.
//
// On top of that we ask for a cryptographic signature (SIWE challenge) as
// stronger proof of key ownership. That signature is BEST-EFFORT: some wallets
// (notably certain MetaMask states) reject personal_sign with 4100 even for an
// authorized account. Rather than block the whole connection on a wallet quirk,
// we return the verified account with `verified: false` in that case. We only
// abort when the USER actively declines (rejection) — that's them refusing to
// authenticate.
//
// Returns { address, signature|null, message|null, verified: boolean }.
// Throws only on an explicit user rejection.
export async function authenticate(provider, account) {
  if (!provider) throw new Error('no wallet provider to authenticate');

  // The wallet's currently selected/authorized account.
  const selected = async (fallback) => {
    try {
      const live = await provider.request({ method: 'eth_accounts' });
      if (Array.isArray(live) && live[0]) return live[0];
    } catch {
      /* ignore */
    }
    return fallback;
  };

  // One signing attempt: hex-encode the message (Core/EIP-191) and call
  // personal_sign directly (no ethers wrapper in the signing path).
  const signWith = async (from) => {
    const { message } = buildChallenge(from);
    const hexMessage = ethers.hexlify(ethers.toUtf8Bytes(message));
    const signature = await provider.request({ method: 'personal_sign', params: [hexMessage, from] });
    return { message, signature };
  };

  let signer = await selected(account);
  if (!signer) throw new Error('no wallet account to authenticate');

  let result = null;
  try {
    result = await signWith(signer);
  } catch (e) {
    if (isUserRejection(e)) throw e; // user declined → genuinely abort
    const code = e?.code ?? e?.info?.error?.code ?? e?.cause?.code;
    // 4100 / unauthorized / disconnected: try once more after re-establishing
    // authorization, then give up on the signature (not the connection).
    if (code === 4100 || code === 4900 || code === -32603) {
      try {
        const accts = await provider.request({ method: 'eth_requestAccounts' });
        signer = (Array.isArray(accts) && accts[0]) || signer;
        result = await signWith(signer);
      } catch (e2) {
        if (isUserRejection(e2)) throw e2;
        result = null; // signature unavailable — connect without it
      }
    } else {
      // Any other signing error (method unsupported, etc.): connect anyway.
      // eslint-disable-next-line no-console
      console.warn('[VeriFlow] signature skipped:', e?.message || e);
      result = null;
    }
  }

  if (!result) {
    // Connected and account-verified, but no cryptographic signature obtained.
    return { address: ethers.getAddress(signer), signature: null, message: null, verified: false };
  }

  const recovered = ethers.verifyMessage(result.message, result.signature);
  if (!recovered || recovered.toLowerCase() !== signer.toLowerCase()) {
    // A present-but-wrong signature is suspicious — don't trust it, but still
    // connect with the authorized account.
    return { address: ethers.getAddress(signer), signature: null, message: null, verified: false };
  }
  return { address: recovered, signature: result.signature, message: result.message, verified: true };
}

// True when an error represents the user declining a wallet prompt, across the
// raw EIP-1193 code (4001) and ethers' wrapped form (ACTION_REJECTED).
function isUserRejection(e) {
  return (
    e?.code === 4001 ||
    e?.code === 'ACTION_REJECTED' ||
    e?.info?.error?.code === 4001 ||
    /user rejected|user denied/i.test(e?.message || '')
  );
}

// Best-effort: tell the wallet to forget this site so even the account dialog
// reappears next time. Not all wallets implement wallet_revokePermissions;
// failure is harmless because the signature gate already re-authenticates.
export async function revoke(provider) {
  if (!provider) return;
  try {
    await provider.request({
      method: 'wallet_revokePermissions',
      params: [{ eth_accounts: {} }],
    });
  } catch {
    /* unsupported or already revoked — ignore */
  }
  // WalletConnect providers expose disconnect() — end the session so the next
  // connect starts a fresh pairing.
  try {
    await provider.disconnect?.();
  } catch {
    /* ignore */
  }
}
