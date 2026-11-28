"""
LLM credit underwriter — provider-agnostic (Groq or Anthropic).

When a key is configured, `assess()` asks an LLM to act as a credit officer and
returns a structured assessment that augments the deterministic multi-factor
model in credit.py. On any failure (no key, network, bad response) it returns
None and the caller falls back to the heuristic — so the app always works.

Provider auto-detected from the environment (first match wins):
  GROQ_API_KEY       → Groq  (OpenAI-compatible, default model llama-3.3-70b-versatile)
  ANTHROPIC_API_KEY  → Claude (Messages API, default model claude-opus-5-5)
Override the model with VERIFLOW_LLM_MODEL. Uses stdlib urllib (no SDK) so there
is no compiled dependency to install.
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any, Optional

_GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
_ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
_ANTHROPIC_VERSION = "2023-06-01"
_TIMEOUT = 10

_DEFAULT_MODEL = {"groq": "llama-3.3-70b-versatile", "anthropic": "claude-opus-5-5"}
_GRADES = {"A": "Grade A", "B": "Grade B", "C": "Grade C", "D": "Grade D"}
_GRADE_POINTS = {"A": 90, "B": 78, "C": 64, "D": 50}


def provider() -> Optional[str]:
    if os.environ.get("GROQ_API_KEY", "").strip():
        return "groq"
    if os.environ.get("ANTHROPIC_API_KEY", "").strip():
        return "anthropic"
    return None


def model() -> str:
    m = os.environ.get("VERIFLOW_LLM_MODEL", "").strip()
    if m:
        return m
    return _DEFAULT_MODEL.get(provider() or "", "claude-opus-5-5")


def is_configured() -> bool:
    return provider() is not None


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


def _post(url: str, headers: dict[str, str], payload: dict[str, Any]) -> dict[str, Any]:
    # Honest application User-Agent — the default "Python-urllib" UA is rejected
    # by Groq's Cloudflare edge (error 1010). This identifies the real client.
    all_headers = {"user-agent": "VeriFlow-Credit/1.0 (+https://veriflow.io)", **headers}
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers=all_headers)
    with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:  # noqa: S310 (fixed provider URLs)
        return json.loads(resp.read().decode())


def _call_groq(prompt: str) -> str:
    data = _post(
        _GROQ_URL,
        {"content-type": "application/json", "authorization": f"Bearer {os.environ['GROQ_API_KEY'].strip()}"},
        {
            "model": model(),
            "max_tokens": 1024,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": prompt}],
        },
    )
    return data["choices"][0]["message"]["content"]


def _call_anthropic(prompt: str) -> str:
    data = _post(
        _ANTHROPIC_URL,
        {
            "content-type": "application/json",
            "x-api-key": os.environ["ANTHROPIC_API_KEY"].strip(),
            "anthropic-version": _ANTHROPIC_VERSION,
        },
        {"model": model(), "max_tokens": 1024, "messages": [{"role": "user", "content": prompt}]},
    )
    return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")


def assess(amount: float, due_days: int, client_name: str, baseline: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Return an LLM credit assessment in the same shape as credit.score_invoice, or None."""
    p = provider()
    if not p:
        return None
    prompt = _prompt(amount, due_days, client_name, baseline)
    try:
        text = _call_groq(prompt) if p == "groq" else _call_anthropic(prompt)
        parsed = _extract_json(text)
        if not parsed:
            return None
        grade_letter = str(parsed.get("grade", "")).strip().upper()[:1]
        if grade_letter not in _GRADES:
            return None
        score = parsed.get("score")
        points = int(score) if isinstance(score, (int, float)) else _GRADE_POINTS[grade_letter]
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
            "model": f"veriflow-credit-llm ({p}:{model()})",
        }
    except Exception:
        return None
