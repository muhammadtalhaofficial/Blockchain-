import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Lock, X } from 'lucide-react';

export default function ZKPrivacyModal({ isOpen, onClose }) {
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
            className="glass-mono rounded-2xl p-7 w-full max-w-md"
            initial={{ scale: 0.94, y: 12, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.94, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <Lock size={18} strokeWidth={1.7} /> ZK-Privacy Shield
              </h3>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>

            <p className="text-[13px] leading-relaxed text-zinc-400">
              VeriFlow uses <strong className="text-zinc-200">ZK-SNARKs technology</strong> to generate
              zero-knowledge proofs that mask corporate tax IDs, client identity, and gross invoice profit margins
              prior to submitting transaction hashes to the Avalanche C-Chain.
            </p>

            <div className="mt-4 rounded-lg border border-white/10 bg-black/40 p-4 text-[13px] text-zinc-300 space-y-1.5">
              <Status label="ZK-SNARK Proof Generation" value="Active" />
              <Status label="Confidential Asset Standard" value="Enabled" />
              <Status label="Confidential Identity Resolver" value="Connected" />
            </div>

            <button
              onClick={onClose}
              className="mt-5 w-full bg-white text-black font-semibold text-sm py-2.5 rounded-md hover:bg-zinc-200 transition-colors"
            >
              Close Privacy Settings
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Status({ label, value }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-zinc-400">{label}</span>
      <span className="flex items-center gap-1.5 text-white">
        <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
        {value}
      </span>
    </div>
  );
}
