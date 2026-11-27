"""
VeriFlow credit-risk model.

Replaces the old 3-threshold rule with a transparent, multi-factor scoring model
that uses real data from the registry: invoice size, payment terms, the issuer's
on-chain repayment track record, and client concentration. It produces a
continuous score, a grade, pricing (APY / max LTV), and an explainable list of
the factors that moved the score — the kind of breakdown a real underwriter sees.

(Deterministic and dependency-free. An LLM underwriter can be layered on top via
`ANTHROPIC_API_KEY`; see score_invoice's docstring.)
"""
from __future__ import annotations

from typing import Any, Optional

BASE = 78  # a clean, well-documented invoice starts here


def _amount_factor(amount: float) -> tuple[int, str]:
    if amount <= 25_000:
        return 7, "Small ticket size lowers exposure"
    if amount <= 100_000:
        return 1, "Moderate ticket size"
    if amount <= 250_000:
        return -5, "Large ticket size raises exposure"
    return -12, "Very large ticket concentrates risk"


def _terms_factor(due_days: int) -> tuple[int, str]:
    if due_days <= 30:
        return 6, "Short payment terms (fast settlement)"
    if due_days <= 60:
        return -1, "Standard payment terms"
    if due_days <= 90:
        return -7, "Extended payment terms"
    return -12, "Very long payment terms increase default risk"


def _history_factor(db, issuer: Optional[str]) -> tuple[int, str, int]:
    if not issuer:
        return -3, "Anonymous issuer (no verified identity)", 0
    prior = db.list_invoices(issuer=issuer)
    repaid = sum(1 for i in prior if i.get("status") == "Repaid")
    if not prior:
        return -2, "New issuer with no track record", 0
    if repaid == 0:
        return -1, "Issuer has open financings, none repaid yet", 0
    pts = min(repaid * 4, 12)
    return pts, f"{repaid} invoice(s) repaid on time", repaid


def _concentration_factor(db, issuer: Optional[str], client_name: str) -> tuple[int, str]:
    if not issuer or not client_name:
        return 0, ""
    prior = db.list_invoices(issuer=issuer)
    same = sum(1 for i in prior if (i.get("client_name") or "").strip().lower() == client_name.strip().lower())
    if same <= 1:
        return 0, ""
    penalty = max(-9, -3 * (same - 1))
    return penalty, f"High concentration on {client_name} ({same} invoices)"


def _grade(points: int) -> str:
    if points >= 84:
        return "Grade A"
    if points >= 70:
        return "Grade B"
    if points >= 56:
        return "Grade C"
    return "Grade D"


_PRICING = {
    "Grade A": (8.5, 90.0),
    "Grade B": (10.2, 85.0),
    "Grade C": (12.0, 75.0),
    "Grade D": (15.5, 60.0),
}


def score_invoice(
    db,
    *,
    amount: float,
    due_days: int,
    client_name: str,
    issuer: Optional[str] = None,
) -> dict[str, Any]:
    """Return a credit decision with an explainable factor breakdown.

    To add an LLM underwriter, call Claude with these same features when
    ANTHROPIC_API_KEY is set and blend its score here; the deterministic model
    remains the fallback so scoring never depends on an external service.
    """
    factors: list[dict[str, Any]] = []

    def add(impact: int, label: str) -> None:
        if impact and label:
            factors.append({"label": label, "impact": impact})

    a, a_label = _amount_factor(amount)
    t, t_label = _terms_factor(due_days)
    h, h_label, repaid = _history_factor(db, issuer)
    c, c_label = _concentration_factor(db, issuer, client_name)

    add(a, a_label)
    add(t, t_label)
    add(h, h_label)
    add(c, c_label)

    points = max(25, min(97, BASE + a + t + h + c))
    grade = _grade(points)
    apy, max_ltv = _PRICING[grade]

    # Small pricing nudge for a proven issuer.
    if repaid >= 2 and apy > 8.5:
        apy = round(apy - 0.5, 1)

    return {
        "grade": grade,
        "points": points,
        "recommended_apy": apy,
        "max_ltv_percent": max_ltv,
        "factors": factors,
        "model": "veriflow-credit-v1 (multi-factor)",
    }
