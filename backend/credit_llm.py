"""
LLM credit underwriter (Anthropic Messages API).

When ANTHROPIC_API_KEY is set, `assess()` asks Claude to act as a credit officer
and return a structured assessment that augments the deterministic multi-factor
model in credit.py. On any failure (no key, network, bad response) it returns
None and the caller falls back to the heuristic — so the app always works.

Uses stdlib urllib (no SDK): the official `anthropic` package depends on a
compiled extension (`jiter`) that this machine's application-control policy
blocks (same issue that blocked psycopg's binary), so a pure-stdlib HTTP call is
the robust choice here. Default model is claude-opus-5-5; override with
VERIFLOW_LLM_MODEL (e.g. claude-haiku-5-5 for lower cost).
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any, Optional

_API_URL = "https://api.anthropic.com/v1/messages"
_ANTHROPIC_VERSION = "2023-06-01"
_TIMEOUT = 25

_GRADES = {"A": "Grade A", "B": "Grade B", "C": "Grade C", "D": "Grade D"}
_GRADE_POINTS = {"A": 90, "B": 78, "C": 64, "D": 50}


def api_key() -> str:
    return os.environ.get("ANTHROPIC_API_KEY", "").strip()


def model() -> str:
    return os.environ.get("VERIFLOW_LLM_MODEL", "claude-opus-5-5").strip()


def is_configured() -> bool:
    return bool(api_key())


def _factor_label(f: Any) -> str:
    if isinstance(f, dict):
        return str(f.get("label", f))
    return str(f)


def _prompt(amount: float, due_days: int, client_name: str, baseline: dict[str, Any]) -> str:
    factors = "; ".join(_factor_label(f) for f in baseline.get("factors", [])) or "none"
    return (
        "You are an invoice-financing credit officer. Assess this receivable and return "
        "ONLY a JSON object, no prose, with exactly these keys:\n"
        '  "grade": one of "A","B","C","D"\n'
        '  "score": integer 0-100 (A~85-100, B~70-84, C~55-69, D below 55)\n'
        '  "apy": recommended annual yield percent (number, ~7-16)\n'
        '  "ltv": max loan-to-value percent (number, ~60-95)\n'
        '  "factors": array of 2-4 objects {"label": short reason, "impact": signed integer '
        "(positive helps, negative hurts)}\n\n"
        f"Invoice: amount ${float(amount):,.0f}, payment terms {int(due_days)} days, "
        f"client/debtor \"{client_name}\".\n"
        f"Deterministic model baseline: grade {baseline.get('grade')}, "
        f"{baseline.get('points')} pts, factors: {factors}.\n"
        "Weigh amount size, payment terms, and debtor concentration. Higher amount and "
        "longer terms are riskier. Return the JSON object only."
    )


def _extract_json(text: str) -> Optional[dict[str, Any]]:
    try:
        return json.loads(text)
    except Exception:
        m = re.search(r"\{.*\}", text, re.DOTALL)
        if not m:
            return None
        try:
            return json.loads(m.group(0))
        except Exception:
            return None


def assess(amount: float, due_days: int, client_name: str, baseline: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Return an LLM credit assessment in the same shape as credit.score_invoice, or None."""
    key = api_key()
    if not key:
        return None
    body = json.dumps(
        {
            "model": model(),
            "max_tokens": 1024,
            "messages": [{"role": "user", "content": _prompt(amount, due_days, client_name, baseline)}],
        }
    ).encode()
    req = urllib.request.Request(
        _API_URL,
        data=body,
        method="POST",
        headers={
            "content-type": "application/json",
            "x-api-key": key,
            "anthropic-version": _ANTHROPIC_VERSION,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:  # noqa: S310 (fixed Anthropic URL)
            data = json.loads(resp.read().decode())
        # The response's content is a list of blocks; use the text block(s).
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
        parsed = _extract_json(text)
        if not parsed:
            return None
        grade_letter = str(parsed.get("grade", "")).strip().upper()[:1]
        if grade_letter not in _GRADES:
            return None
        score = parsed.get("score")
        points = int(score) if isinstance(score, (int, float)) else _GRADE_POINTS[grade_letter]
        # Factors in the {label, impact} shape the frontend renders; accept either
        # a list of objects or a list of plain strings.
        factors: list[dict[str, Any]] = []
        for f in parsed.get("factors") or parsed.get("reasons") or []:
            if isinstance(f, dict) and f.get("label"):
                imp = f.get("impact", 0)
                factors.append({"label": str(f["label"]), "impact": int(imp) if isinstance(imp, (int, float)) else 0})
            elif isinstance(f, str):
                factors.append({"label": f, "impact": 0})
        return {
            "grade": _GRADES[grade_letter],
            "points": max(0, min(100, points)),
            "recommended_apy": round(float(parsed.get("apy", baseline.get("recommended_apy", 10))), 2),
            "max_ltv_percent": round(float(parsed.get("ltv", baseline.get("max_ltv_percent", 80))), 1),
            "factors": factors[:4],
            "model": f"veriflow-credit-llm ({model()})",
        }
    except Exception:
        return None
