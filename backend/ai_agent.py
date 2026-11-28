"""
VeriFlow Multi-Agent AI Verification & Duplicate Detection Engine.

Agent pipeline:
  Agent 1 — OCR & input verification (handled at the API via Pydantic)
  Agent 2 — Duplicate fraud check (SHA-256 fingerprint, persisted in SQLite)
  Agent 3 — Credit risk scoring
  Agent 4 — ZK-privacy (ZK-SNARKs; real Schnorr NIZK, see zk.py)
"""
from __future__ import annotations

import hashlib
import secrets
import time
from typing import Any, Optional

import credit_llm
import pchain
from credit import score_invoice
from db import Database
from zk import protect_identity

# The seed invoice used to demonstrate duplicate detection.
SEED_INVOICE = ("US998877", "INV-1001", 50000.0)

# Genesis P-Chain validator set for the VeriFlow AI subnet.
SEED_VALIDATORS = [
    {"node_id": "NodeID-VF7aK9qLumino", "name": "Lumino Prime", "operator": "VeriFlow Labs",
     "stake": 2000.0, "ai_score": 98.4, "uptime": 99.98},
    {"node_id": "NodeID-VF3xQ2underwrite", "name": "Underwriter-02", "operator": "Ava Risk Collective",
     "stake": 1500.0, "ai_score": 96.1, "uptime": 99.91},
    {"node_id": "NodeID-VF8mN5sentinel", "name": "Sentinel AI", "operator": "ZK Privacy Guild",
     "stake": 1200.0, "ai_score": 94.7, "uptime": 99.87},
    {"node_id": "NodeID-VF1pR4oracle", "name": "Oracle Node", "operator": "Independent",
     "stake": 900.0, "ai_score": 92.3, "uptime": 99.72},
]


class MultiAgentVeriFlowEngine:
    def __init__(self, db: Optional[Database] = None) -> None:
        self.db = db or Database()
        self._seed()
        self.db.seed_validators(SEED_VALIDATORS)

    def _seed(self) -> None:
        """Register the demo invoice once so the duplicate flow works out of the box."""
        tax_id, inv_no, amount = SEED_INVOICE
        h = self.compute_invoice_hash(tax_id, inv_no, amount)
        if not self.db.hash_exists(h):
            self.db.add_invoice(
                {
                    "invoice_hash": h,
                    "masked_tax_id": "US9****77",
                    "invoice_number": inv_no,
                    "amount": amount,
                    "client_name": "VeriFlow Seed",
                    "credit_grade": "Grade A",
                    "credit_points": 92,
                    "recommended_apy": 8.5,
                    "max_ltv": 90.0,
                    "commitment": None,
                }
            )

    @staticmethod
    def compute_invoice_hash(tax_id: str, invoice_number: str, amount: float) -> str:
        """SHA-256 fingerprint of the core invoice data."""
        raw = f"{tax_id.strip().upper()}:{invoice_number.strip().upper()}:{float(amount):.2f}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    @property
    def registered_hashes(self) -> set:
        """Backwards-compatible view used by older callers/tests."""
        return set()

    def evaluate_invoice(
        self,
        tax_id: str,
        invoice_number: str,
        amount: float,
        client_name: str,
        due_days: int,
        issuer: Optional[str] = None,
    ) -> dict[str, Any]:
        invoice_hash = self.compute_invoice_hash(tax_id, invoice_number, amount)

        # Agent 2 — Duplicate fraud check (persisted).
        if self.db.hash_exists(invoice_hash):
            self.db.increment_blocked()
            return {
                "success": False,
                "error": "DUPLICATE_FINANCING_DETECTED",
                "message": "Fraud Alert: this invoice fingerprint is already registered on-chain or in state.",
                "invoice_hash": f"0x{invoice_hash}",
            }

        # Agent 3 — Credit risk scoring (multi-factor model over real registry data).
        credit = score_invoice(
            self.db, amount=amount, due_days=due_days, client_name=client_name, issuer=issuer
        )
        # Optional LLM underwriter refines the deterministic model when configured;
        # on any failure it returns None and the heuristic result stands.
        if credit_llm.is_configured():
            llm = credit_llm.assess(amount, due_days, client_name, credit)
            if llm:
                credit = llm
        credit_grade = credit["grade"]
        score_points = credit["points"]
        apy = credit["recommended_apy"]
        max_ltv = credit["max_ltv_percent"]

        # Agent 4 — ZK-privacy (ZK-SNARKs; real zero-knowledge proof of identity).
        privacy = protect_identity(tax_id, invoice_number, context=invoice_hash)

        # Persist the verified invoice (registers the fingerprint).
        self.db.add_invoice(
            {
                "invoice_hash": invoice_hash,
                "masked_tax_id": privacy["masked_tax_id"],
                "invoice_number": invoice_number,
                "amount": float(amount),
                "client_name": client_name,
                "credit_grade": credit_grade,
                "credit_points": score_points,
                "recommended_apy": apy,
                "max_ltv": max_ltv,
                "commitment": privacy["commitment"],
                "issuer": issuer,
                "status": "Registered",
            }
        )

        return {
            "success": True,
            "invoice_hash": f"0x{invoice_hash}",
            "credit_score": {
                "grade": credit_grade,
                "points": score_points,
                "recommended_apy": apy,
                "max_ltv_percent": max_ltv,
                "factors": credit["factors"],
                "model": credit["model"],
            },
            "privacy": {
                "masked_tax_id": privacy["masked_tax_id"],
                "zk_proof": privacy["zk_status"],
                "scheme": privacy["scheme"],
                "commitment": privacy["commitment"],
                "proof": privacy["proof"],
                "verified": privacy["verified"],
            },
            "blockchain": {
                "c_chain_status": "Ready for C-Chain contract registration",
                "x_chain_native_token": f"VFINV-{invoice_number[-4:]}",
            },
            "timestamp": time.time(),
        }

    def fund_invoice(self, invoice_hash: str, issuer: Optional[str] = None) -> dict[str, Any]:
        """Disburse financing against a registered invoice (status → Funded)."""
        inv = self.db.get_invoice(invoice_hash)
        if not inv:
            return {"success": False, "error": "INVOICE_NOT_FOUND"}
        if issuer and inv.get("issuer") and inv["issuer"] != issuer:
            return {"success": False, "error": "NOT_INVOICE_OWNER"}
        if inv["status"] not in ("Registered",):
            return {"success": False, "error": "INVALID_STATE", "status": inv["status"]}
        ltv = inv.get("max_ltv") or 85.0
        disbursed = round(float(inv["amount"]) * ltv / 100.0, 2)
        # Funding tokenizes the receivable: the X-Chain token unlocks and becomes
        # tradable on the secondary market (lockup lifted) until it settles on repay.
        self.db.update_invoice(
            invoice_hash,
            {"status": "Funded", "funded_amount": disbursed, "funded_at": time.time(), "locked": 0},
        )
        owner = inv.get("issuer")
        if owner:
            self.db.add_notification(
                owner, "funded", "Invoice funded",
                f"{inv['invoice_number']} disbursed ${disbursed:,.0f} at {ltv:.0f}% LTV. Token unlocked for trading.",
            )
        return {"success": True, "status": "Funded", "disbursed_usd": disbursed, "ltv_percent": ltv}

    def repay_invoice(self, invoice_hash: str, issuer: Optional[str] = None) -> dict[str, Any]:
        """Repay a funded invoice (principal + interest), status → Repaid."""
        inv = self.db.get_invoice(invoice_hash)
        if not inv:
            return {"success": False, "error": "INVOICE_NOT_FOUND"}
        if issuer and inv.get("issuer") and inv["issuer"] != issuer:
            return {"success": False, "error": "NOT_INVOICE_OWNER"}
        if inv["status"] != "Funded":
            return {"success": False, "error": "INVALID_STATE", "status": inv["status"]}
        principal = float(inv["funded_amount"])
        interest = round(principal * (inv.get("recommended_apy") or 8.5) / 100.0 / 12.0, 2)
        # Repayment settles the token: lockup re-applies, trading closes.
        self.db.update_invoice(invoice_hash, {"status": "Repaid", "repaid_at": time.time(), "locked": 1})
        self.db.update_invoice_interest(invoice_hash, interest)
        # Interest is distributed to LPs by TIME-WEIGHTED share as a real payout.
        credited = self.db.distribute_yield(interest, ref=f"0x{invoice_hash[:16]}")
        if inv.get("issuer"):
            self.db.add_notification(
                inv["issuer"], "repaid", "Invoice repaid",
                f"{inv['invoice_number']} settled. Principal ${principal:,.0f} + interest ${interest:,.0f} returned to the pool.",
            )
        for investor, amt in credited.items():
            self.db.add_notification(
                investor, "yield", "Yield earned",
                f"You earned ${amt:,.2f} from {inv['invoice_number']} repayment. Claimable now.",
            )
        return {
            "success": True,
            "status": "Repaid",
            "principal_usd": round(principal, 2),
            "interest_usd": interest,
            "total_repaid_usd": round(principal + interest, 2),
            "yield_distributed_to": len(credited),
        }

    def attach_xchain_asset(self, invoice_hash: str, asset_id: str) -> None:
        self.db.update_invoice(invoice_hash, {"x_asset_id": asset_id})

    def admin_force_settle(self, invoice_hash: str) -> dict[str, Any]:
        """Admin override: close out an invoice (default handling / reconciliation)."""
        inv = self.db.get_invoice(invoice_hash)
        if not inv:
            return {"success": False, "error": "INVOICE_NOT_FOUND"}
        listing = self.db.open_listing_for(invoice_hash)
        if listing:
            self.db.admin_cancel_listing(listing["id"])
        self.db.update_invoice(invoice_hash, {"status": "Settled", "repaid_at": time.time(), "locked": 1})
        if inv.get("issuer"):
            self.db.add_notification(
                inv["issuer"], "admin", "Invoice force-settled",
                f"{inv['invoice_number']} was settled by an administrator.",
            )
        return {"success": True, "status": "Settled", "invoice_hash": f"0x{invoice_hash}"}

    # ── Secondary market (invoice-token trading) ──────────────────────────
    def list_invoice_token(self, invoice_hash: str, seller: str, price: float) -> dict[str, Any]:
        inv = self.db.get_invoice(invoice_hash)
        if not inv:
            return {"success": False, "error": "INVOICE_NOT_FOUND"}
        holder = inv.get("token_holder") or inv.get("issuer")
        if holder and holder != seller:
            return {"success": False, "error": "NOT_TOKEN_HOLDER"}
        # X-Chain lockup rule: only a Funded (tokenized, unlocked) receivable trades.
        if inv["status"] != "Funded" or inv.get("locked"):
            return {"success": False, "error": "TOKEN_LOCKED", "status": inv["status"]}
        if self.db.open_listing_for(invoice_hash):
            return {"success": False, "error": "ALREADY_LISTED"}
        ask_price = round(float(price), 2)
        listing_id = self.db.create_listing(invoice_hash, seller, ask_price)
        # Cross against the best (highest) resting bid — trade at the resting bid price.
        bid = self.db.best_bid(invoice_hash)
        if bid and bid["bidder"] != seller and float(bid["price"]) >= ask_price:
            ref = self._settle_trade(inv, seller, bid["bidder"], bid["price"], listing_id=listing_id, bid_id=bid["id"])
            return {"success": True, "matched": True, "listing_id": listing_id,
                    "invoice_hash": f"0x{invoice_hash}", "price": bid["price"], "settlement_ref": ref}
        return {"success": True, "matched": False, "listing_id": listing_id,
                "invoice_hash": f"0x{invoice_hash}", "price": ask_price}

    def _settle_trade(self, inv: dict, seller: str, buyer: str, price: float,
                      listing_id: Optional[int] = None, bid_id: Optional[int] = None) -> str:
        """Execute a token trade: close orders, transfer the holder, notify both sides."""
        if listing_id is not None:
            self.db.settle_listing(listing_id, buyer)
        if bid_id is not None:
            self.db.fill_bid(bid_id)
        self.db.update_invoice(inv["invoice_hash"], {"token_holder": buyer})
        ref = "0x" + secrets.token_hex(16)
        self.db.add_notification(
            seller, "sold", "Token sold",
            f"Your receivable token {inv['invoice_number']} sold for ${price:,.0f}.",
        )
        self.db.add_notification(
            buyer, "bought", "Token acquired",
            f"You acquired receivable token {inv['invoice_number']} for ${price:,.0f}.",
        )
        return ref

    def buy_invoice_token(self, listing_id: int, buyer: str) -> dict[str, Any]:
        listing = self.db.get_listing(listing_id)
        if not listing or listing["status"] != "Open":
            return {"success": False, "error": "LISTING_UNAVAILABLE"}
        if listing["seller"] == buyer:
            return {"success": False, "error": "CANNOT_BUY_OWN_LISTING"}
        inv = self.db.get_invoice(listing["invoice_hash"])
        if not inv or inv["status"] != "Funded" or inv.get("locked"):
            return {"success": False, "error": "TOKEN_LOCKED"}
        ref = self._settle_trade(inv, listing["seller"], buyer, listing["price"], listing_id=listing_id)
        return {"success": True, "invoice_number": inv["invoice_number"], "price": listing["price"], "settlement_ref": ref}

    # ── Order-book depth: bids + crossing/matching ────────────────────────
    def place_bid(self, invoice_hash: str, bidder: str, price: float) -> dict[str, Any]:
        inv = self.db.get_invoice(invoice_hash)
        if not inv:
            return {"success": False, "error": "INVOICE_NOT_FOUND"}
        if inv["status"] != "Funded" or inv.get("locked"):
            return {"success": False, "error": "TOKEN_LOCKED", "status": inv["status"]}
        holder = inv.get("token_holder") or inv.get("issuer")
        if holder == bidder:
            return {"success": False, "error": "ALREADY_HOLDER"}
        bid_id = self.db.create_bid(invoice_hash, bidder, round(float(price), 2))
        # Cross against the best (lowest) open ask — trade at the resting ask price.
        ask = self.db.best_ask(invoice_hash)
        if ask and ask["seller"] != bidder and float(price) >= float(ask["price"]):
            ref = self._settle_trade(inv, ask["seller"], bidder, ask["price"], listing_id=ask["id"], bid_id=bid_id)
            return {"success": True, "matched": True, "price": ask["price"], "settlement_ref": ref, "bid_id": bid_id}
        return {"success": True, "matched": False, "bid_id": bid_id, "price": round(float(price), 2)}

    def accept_bid(self, bid_id: int, seller: str) -> dict[str, Any]:
        bid = self.db.get_bid(bid_id)
        if not bid or bid["status"] != "Open":
            return {"success": False, "error": "BID_UNAVAILABLE"}
        inv = self.db.get_invoice(bid["invoice_hash"])
        if not inv or inv["status"] != "Funded" or inv.get("locked"):
            return {"success": False, "error": "TOKEN_LOCKED"}
        holder = inv.get("token_holder") or inv.get("issuer")
        if holder != seller:
            return {"success": False, "error": "NOT_TOKEN_HOLDER"}
        if bid["bidder"] == seller:
            return {"success": False, "error": "CANNOT_ACCEPT_OWN_BID"}
        # Selling via a bid cancels the holder's own resting ask, if any.
        existing = self.db.open_listing_for(bid["invoice_hash"])
        if existing:
            self.db.admin_cancel_listing(existing["id"])
        ref = self._settle_trade(inv, seller, bid["bidder"], bid["price"], bid_id=bid_id)
        return {"success": True, "price": bid["price"], "settlement_ref": ref}

    def order_book(self, invoice_hash: str) -> dict[str, Any]:
        inv = self.db.get_invoice(invoice_hash)
        asks = sorted(
            [l for l in self.db.list_market(status="Open") if l["invoice_hash"] == invoice_hash],
            key=lambda x: x["price"],
        )
        bids = self.db.list_bids(invoice_hash, status="Open")
        best_ask = asks[0]["price"] if asks else None
        best_bid = bids[0]["price"] if bids else None
        spread = round(best_ask - best_bid, 2) if (best_ask is not None and best_bid is not None) else None
        return {
            "invoice_hash": f"0x{invoice_hash}",
            "invoice_number": inv["invoice_number"] if inv else None,
            "face_amount": inv["amount"] if inv else None,
            "asks": asks,
            "bids": bids,
            "best_ask": best_ask,
            "best_bid": best_bid,
            "spread": spread,
            "depth": {"asks": len(asks), "bids": len(bids)},
        }

    # ── P-Chain subnet status ─────────────────────────────────────────────
    def subnet_status(self) -> dict[str, Any]:
        # Prefer the real P-Chain validator set when an RPC is configured;
        # fall back to the local registry (clearly labelled "simulated") otherwise.
        source = "simulated"
        vals = None
        if pchain.is_configured():
            live = pchain.fetch_live_validators()
            if live:
                vals = live
                source = "live-pchain"
        if vals is None:
            vals = self.db.list_validators()

        # Performance score is a TRANSPARENT composite of real on-chain signals —
        # 85% uptime blended with 15% stake weight (relative to the largest
        # validator in the set). No synthetic "AI" number: every input is real.
        max_stake = max((float(v.get("stake", 0) or 0) for v in vals), default=0.0) or 1.0
        for v in vals:
            up = float(v.get("uptime", 0) or 0)
            stake_w = min(100.0, float(v.get("stake", 0) or 0) / max_stake * 100.0)
            v["performance"] = round(0.85 * up + 0.15 * stake_w, 1)

        total_stake = round(sum(float(v["stake"]) for v in vals), 2)
        active = [v for v in vals if v["status"] == "Validating"]
        active_stake = round(sum(float(v["stake"]) for v in active), 2)
        avg_perf = round(sum(v["performance"] for v in vals) / len(vals), 2) if vals else 0.0
        avg_uptime = round(sum(float(v["uptime"]) for v in vals) / len(vals), 3) if vals else 0.0

        if pchain.subnet_id():
            network = pchain.subnet_id()
        elif source == "live-pchain":
            network = "Avalanche Fuji · Primary Network"
        else:
            network = "veriflow-ai-subnet (local registry)"

        return {
            "subnet_id": network,
            "chain": "P-Chain",
            "source": source,
            "validators": vals,
            "validator_count": len(vals),
            "active_count": len(active),
            "total_stake_avax": total_stake,
            "active_stake_avax": active_stake,
            "avg_performance": avg_perf,
            "avg_ai_score": avg_perf,  # legacy key, same value
            "avg_uptime": avg_uptime,
            # For a live network read, consensus is Avalanche's own (the network is
            # producing). The local registry uses a 2/3-active-stake heuristic.
            "consensus": "Live" if source == "live-pchain"
            else ("Healthy" if total_stake > 0 and active_stake / total_stake >= 2 / 3 else "Degraded"),
            "quorum_threshold": "performance = 85% uptime + 15% stake weight",
        }


engine = MultiAgentVeriFlowEngine()
