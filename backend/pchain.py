"""
Optional live reads from the Avalanche P-Chain.

When VERIFLOW_PCHAIN_RPC is set, `fetch_live_validators()` queries
`platform.getCurrentValidators` over JSON-RPC and returns the REAL validator set
(of the primary network, or a specific subnet via VERIFLOW_SUBNET_ID). On any
error — no RPC configured, network failure, bad response — it returns None and
the caller falls back to the local simulated registry.

Creating an actual Avalanche L1/subnet is an infrastructure step (running nodes +
P-Chain staking txns) that can't be done from the app; this surfaces live
validator data when such a subnet exists.
"""
from __future__ import annotations

import json
import os
import urllib.request
from typing import Any, Optional

_TIMEOUT = 6
_NANO = 1_000_000_000  # nAVAX per AVAX


def rpc_url() -> str:
    return os.environ.get("VERIFLOW_PCHAIN_RPC", "").strip()


def subnet_id() -> str:
    return os.environ.get("VERIFLOW_SUBNET_ID", "").strip()


def is_configured() -> bool:
    return bool(rpc_url())


def fetch_live_validators() -> Optional[list[dict[str, Any]]]:
    url = rpc_url()
    if not url:
        return None
    params: dict[str, Any] = {}
    if subnet_id():
        params["subnetID"] = subnet_id()
    payload = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": "platform.getCurrentValidators", "params": params}
    ).encode()
    req = urllib.request.Request(
        url, data=payload, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:  # noqa: S310 (operator-supplied URL)
            data = json.loads(resp.read().decode())
        raw = data.get("result", {}).get("validators", [])
    except Exception:
        return None

    out: list[dict[str, Any]] = []
    for v in raw:
        node_id = v.get("nodeID", "")
        try:
            stake = round(float(v.get("stakeAmount", v.get("weight", 0))) / _NANO, 2)
        except (TypeError, ValueError):
            stake = 0.0
        try:
            uptime = round(float(v.get("uptime", 0)), 2)
        except (TypeError, ValueError):
            uptime = 0.0
        out.append(
            {
                "node_id": node_id,
                "name": node_id[:16] if node_id else "validator",
                "operator": "Avalanche P-Chain",
                "stake": stake,
                # The live primary network has no "AI score"; approximate from uptime.
                "ai_score": uptime,
                "uptime": uptime,
                "status": "Validating" if v.get("connected", True) else "Offline",
            }
        )
    return out or None
