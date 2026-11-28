// The EIP-1193 provider of the wallet the user actually connected with.
//
// On-chain actions must use THIS provider, not a bare `window.ethereum` — which
// may be a different installed wallet, or absent entirely (WalletConnect, mobile
// wallet apps). Using the wrong provider is what ethers reports as the opaque
// "could not coalesce error". The WalletModal sets this on connect/disconnect.
let active = null;

export function setActiveProvider(p) {
  active = p || null;
}

export function getActiveProvider() {
  if (active) return active;
  if (typeof window !== 'undefined' && window.ethereum) return window.ethereum;
  return null;
}

export function hasActiveProvider() {
  return !!getActiveProvider();
}
