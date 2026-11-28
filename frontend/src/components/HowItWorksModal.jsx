import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Compass, Rocket, Coins, ShieldCheck, Boxes, Network } from 'lucide-react';

const STEPS = [
  { n: 1, title: 'Upload & verify', body: 'Submit an invoice. A multi-agent AI engine validates it — OCR, input checks, and structure.' },
  { n: 2, title: 'Fraud fingerprint', body: 'A SHA-256 hash of tax ID + invoice number + amount blocks any duplicate-financing attempt at the API and the contract.' },
  { n: 3, title: 'AI credit scoring', body: 'A deterministic model, refined by an LLM underwriter, grades the risk and sets the APY and loan-to-value.' },
  { n: 4, title: 'ZK-privacy masking', body: 'ZK-SNARK proofs mask tax IDs, margins, and client names before anything reaches the public ledger.' },
  { n: 5, title: 'On-chain settlement', body: 'The verified invoice registers on Avalanche C-Chain; investors fund the vault with USDC.' },
  { n: 6, title: 'Repay & earn', body: 'The debtor repays on-chain; liquidity providers claim time-weighted yield automatically.' },
];

const ROADMAP = [
  { icon: Coins, title: 'Own tokenization product', body: 'A native tokenization layer to mint, manage, and trade real-world-asset tokens end-to-end — our own standard, not a third-party SDK.' },
  { icon: ShieldCheck, title: 'Security & audits', body: 'Third-party smart-contract audits, a bug-bounty program, and hardened key management (KMS / hardware signers) ahead of mainnet.' },
  { icon: Rocket, title: 'Mainnet launch', body: 'Graduate from Avalanche Fuji testnet to mainnet once audits and the tokenization layer are production-ready.' },
  { icon: Boxes, title: 'X-Chain native tokens', body: 'Real AVM token broadcast with on-chain lockup and transfer rules for the invoice-token secondary market.' },
  { icon: Network, title: 'Dedicated L1 subnet', body: 'Move the AI validator nodes onto a dedicated VeriFlow Avalanche L1 for scale and sovereignty.' },
];

export default function HowItWorksModal({ isOpen, onClose }) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="glass-mono rounded-2xl w-full max-w-lg max-h-[86vh] overflow-y-auto"
            initial={{ scale: 0.94, y: 12, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.94, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between px-7 pt-6 pb-4 bg-black/60 backdrop-blur-xl border-b border-white/10">
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <Compass size={18} strokeWidth={1.7} /> How VeriFlow Works
              </h3>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="px-7 py-6">
              <p className="text-[13px] leading-relaxed text-zinc-400">
                VeriFlow turns a verified business invoice into programmable, on-chain liquidity. Here's the full path from
                upload to yield.
              </p>

              {/* How it works — numbered steps */}
              <ol className="mt-5 space-y-3">
                {STEPS.map((s) => (
                  <li key={s.n} className="flex gap-3">
                    <span className="shrink-0 w-7 h-7 rounded-full border border-white/15 bg-white/5 text-white text-[12px] font-semibold flex items-center justify-center">
                      {s.n}
                    </span>
                    <div>
                      <div className="text-sm font-medium text-white">{s.title}</div>
                      <div className="text-[12.5px] leading-relaxed text-zinc-400">{s.body}</div>
                    </div>
                  </li>
                ))}
              </ol>

              {/* Roadmap / future plans */}
              <div className="mt-7 flex items-center gap-2">
                <Rocket size={16} className="text-white" />
                <h4 className="text-sm font-semibold text-white m-0">Where we're headed</h4>
              </div>
              <p className="mt-1 text-[12px] text-zinc-500">
                The on-chain pieces run on Fuji testnet today. The roadmap below is in progress.
              </p>

              <div className="mt-4 space-y-2.5">
                {ROADMAP.map(({ icon: Icon, title, body }) => (
                  <div key={title} className="flex gap-3 rounded-lg border border-white/10 bg-black/40 p-3.5">
                    <span className="shrink-0 w-8 h-8 rounded-md border border-white/10 bg-white/5 text-white flex items-center justify-center">
                      <Icon size={16} strokeWidth={1.6} />
                    </span>
                    <div>
                      <div className="text-sm font-medium text-white">{title}</div>
                      <div className="text-[12.5px] leading-relaxed text-zinc-400">{body}</div>
                    </div>
                  </div>
                ))}
              </div>

              <button
                onClick={onClose}
                className="mt-6 w-full bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 transition-colors"
              >
                Got it
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
