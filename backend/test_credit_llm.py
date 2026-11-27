"""
Tests for the provider-agnostic LLM credit underwriter (Groq / Anthropic) and
its fallback. No live API call is made — the HTTP layer is monkeypatched.
"""
import json

import pytest

import credit_llm
from ai_agent import MultiAgentVeriFlowEngine
from db import Database

BASELINE = {
    "grade": "Grade B", "points": 76, "recommended_apy": 10.0,
    "max_ltv_percent": 85.0, "factors": [{"label": "amount ok", "impact": 1}],
    "model": "veriflow-credit-v1 (multi-factor)",
}


@pytest.fixture
def engine(tmp_path):
    return MultiAgentVeriFlowEngine(db=Database(str(tmp_path / "llm.db")))


def _clear_keys(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("VERIFLOW_LLM_MODEL", raising=False)


def test_not_configured_without_key(monkeypatch):
    _clear_keys(monkeypatch)
    assert credit_llm.is_configured() is False
    assert credit_llm.provider() is None
    assert credit_llm.assess(50000, 30, "Acme", BASELINE) is None


def test_provider_detection_and_defaults(monkeypatch):
    _clear_keys(monkeypatch)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    assert credit_llm.provider() == "groq"
    assert credit_llm.model() == "llama-3.3-70b-versatile"
    monkeypatch.setenv("VERIFLOW_LLM_MODEL", "llama-3.1-8b-instant")
    assert credit_llm.model() == "llama-3.1-8b-instant"

    _clear_keys(monkeypatch)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    assert credit_llm.provider() == "anthropic"
    assert credit_llm.model() == "claude-opus-5-5"


def test_groq_preferred_over_anthropic(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    assert credit_llm.provider() == "groq"


def test_extract_json_handles_wrapped_text():
    assert credit_llm._extract_json('{"grade":"A"}')["grade"] == "A"
    assert credit_llm._extract_json('text {"grade": "C"} more')["grade"] == "C"
    assert credit_llm._extract_json("not json") is None


def _fake_groq(payload):
    class _Resp:
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self):
            return json.dumps({"choices": [{"message": {"content": json.dumps(payload)}}]}).encode()
    return lambda req, timeout=0: _Resp()


def _fake_anthropic(payload):
    class _Resp:
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self):
            return json.dumps({"content": [{"type": "text", "text": json.dumps(payload)}]}).encode()
    return lambda req, timeout=0: _Resp()


def test_assess_parses_groq_response(monkeypatch):
    _clear_keys(monkeypatch)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_groq({"grade": "A", "score": 91, "apy": 8.0, "ltv": 90,
                    "factors": [{"label": "short terms", "impact": 6}]}),
    )
    out = credit_llm.assess(10000, 15, "Global Logistics", BASELINE)
    assert out["grade"] == "Grade A"
    assert out["points"] == 91
    assert out["factors"][0] == {"label": "short terms", "impact": 6}
    assert out["model"] == "veriflow-credit-llm (groq:llama-3.3-70b-versatile)"


def test_assess_parses_anthropic_response(monkeypatch):
    _clear_keys(monkeypatch)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_anthropic({"grade": "B", "score": 75, "apy": 10, "ltv": 85, "reasons": ["ok terms"]}),
    )
    out = credit_llm.assess(50000, 30, "Acme", BASELINE)
    assert out["grade"] == "Grade B"
    assert out["factors"] == [{"label": "ok terms", "impact": 0}]
    assert "anthropic:claude-opus-5-5" in out["model"]


def test_assess_returns_none_on_bad_grade(monkeypatch):
    _clear_keys(monkeypatch)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    monkeypatch.setattr(credit_llm.urllib.request, "urlopen", _fake_groq({"grade": "Z"}))
    assert credit_llm.assess(10000, 15, "X", BASELINE) is None


def test_engine_uses_heuristic_without_key(engine, monkeypatch):
    _clear_keys(monkeypatch)
    r = engine.evaluate_invoice("US4242", "INV-NOLLM", 10000.0, "Acme", 15)
    assert r["success"] is True
    assert "multi-factor" in r["credit_score"]["model"]


def test_engine_uses_llm_when_configured(engine, monkeypatch):
    _clear_keys(monkeypatch)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_groq({"grade": "A", "score": 95, "apy": 7.5, "ltv": 92,
                    "factors": [{"label": "LLM says prime", "impact": 9}]}),
    )
    r = engine.evaluate_invoice("US4343", "INV-LLM", 10000.0, "Acme", 15)
    assert "credit-llm (groq" in r["credit_score"]["model"]
    assert r["credit_score"]["grade"] == "Grade A"
    assert r["credit_score"]["factors"][0]["label"] == "LLM says prime"
