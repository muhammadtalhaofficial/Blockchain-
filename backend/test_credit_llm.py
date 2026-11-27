"""
Tests for the optional LLM credit underwriter and its fallback behavior.
The live Anthropic call is never made here — the HTTP layer is monkeypatched.
"""
import json

import pytest

import credit_llm
from ai_agent import MultiAgentVeriFlowEngine
from db import Database

BASELINE = {
    "grade": "Grade B", "points": 76, "recommended_apy": 10.0,
    "max_ltv_percent": 85.0, "factors": ["amount ok", "terms ok"],
    "model": "veriflow-credit-v1 (multi-factor)",
}


@pytest.fixture
def engine(tmp_path):
    return MultiAgentVeriFlowEngine(db=Database(str(tmp_path / "llm.db")))


def test_not_configured_without_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert credit_llm.is_configured() is False
    # assess() returns None immediately with no key (no network call).
    assert credit_llm.assess(50000, 30, "Acme", BASELINE) is None


def test_default_and_override_model(monkeypatch):
    monkeypatch.delenv("VERIFLOW_LLM_MODEL", raising=False)
    assert credit_llm.model() == "claude-opus-5-5"
    monkeypatch.setenv("VERIFLOW_LLM_MODEL", "claude-haiku-5-5")
    assert credit_llm.model() == "claude-haiku-5-5"


def test_extract_json_handles_wrapped_text():
    assert credit_llm._extract_json('{"grade":"A"}')["grade"] == "A"
    wrapped = 'Here is the result:\n{"grade": "C", "score": 60}\nThanks'
    assert credit_llm._extract_json(wrapped)["grade"] == "C"
    assert credit_llm._extract_json("not json at all") is None


def _fake_urlopen(payload):
    class _Resp:
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self):
            return json.dumps({"content": [{"type": "text", "text": json.dumps(payload)}]}).encode()
    return lambda req, timeout=0: _Resp()


def test_assess_parses_a_mocked_response(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_urlopen({
            "grade": "A", "score": 91, "apy": 8.0, "ltv": 90,
            "factors": [{"label": "short terms", "impact": 6}, {"label": "small amount", "impact": 7}],
        }),
    )
    out = credit_llm.assess(10000, 15, "Global Logistics", BASELINE)
    assert out["grade"] == "Grade A"
    assert out["points"] == 91
    assert out["recommended_apy"] == 8.0
    assert out["max_ltv_percent"] == 90.0
    assert out["factors"][0] == {"label": "short terms", "impact": 6}
    assert "credit-llm" in out["model"]


def test_assess_accepts_plain_string_reasons(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_urlopen({"grade": "B", "score": 75, "apy": 10, "ltv": 85, "reasons": ["ok terms"]}),
    )
    out = credit_llm.assess(50000, 30, "Acme", BASELINE)
    assert out["factors"] == [{"label": "ok terms", "impact": 0}]


def test_assess_returns_none_on_bad_grade(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setattr(credit_llm.urllib.request, "urlopen", _fake_urlopen({"grade": "Z"}))
    assert credit_llm.assess(10000, 15, "X", BASELINE) is None


def test_engine_uses_heuristic_without_key(engine, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    r = engine.evaluate_invoice("US4242", "INV-NOLLM", 10000.0, "Acme", 15)
    assert r["success"] is True
    assert "multi-factor" in r["credit_score"]["model"]  # heuristic, not LLM


def test_engine_uses_llm_when_configured(engine, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setattr(
        credit_llm.urllib.request, "urlopen",
        _fake_urlopen({"grade": "A", "score": 95, "apy": 7.5, "ltv": 92,
                       "factors": [{"label": "LLM says prime", "impact": 9}]}),
    )
    r = engine.evaluate_invoice("US4343", "INV-LLM", 10000.0, "Acme", 15)
    assert "credit-llm" in r["credit_score"]["model"]
    assert r["credit_score"]["grade"] == "Grade A"
    assert r["credit_score"]["factors"][0]["label"] == "LLM says prime"
