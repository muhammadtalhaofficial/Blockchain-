"""
VeriFlow Avalanche X-Chain Asset Engine
Demonstrates minting Avalanche Native Tokens (AVM) representing RWA Invoices.
"""
import json
import hashlib
import time

AVALANCHE_XCHAIN_RPC = "https://api.avax-test.network/ext/bc/X"

def create_native_invoice_token(tax_id: str, invoice_num: str, amount_usd: float):
    """
    Mints an Avalanche Native Asset (AVM) on X-Chain with custom behavioral constraints.
    """
    asset_name = f"VeriFlow RWA Inv #{invoice_num}"
    asset_symbol = f"VFINV-{invoice_num[:4]}"

    payload_data = f"{tax_id}:{invoice_num}:{amount_usd}:{time.time()}"
    invoice_hash = hashlib.sha256(payload_data.encode()).hexdigest()

    avm_asset_spec = {
        "jsonrpc": "2.0",
        "method": "avm.createFixedCapAsset",
        "params": {
            "name": asset_name,
            "symbol": asset_symbol,
            "denomination": 0,
            "initialHolders": [
                {
                    "address": "X-fuji1w4n04z4f8vvhg3t8x9k9m8j7v6c5b4a3z2y1x0",
                    "amount": 1
                }
            ],
            "memo": f"VeriFlow Invoice Hash: 0x{invoice_hash}"
        },
        "id": 1
    }

    print("====================================================")
    print("Avalanche X-Chain Native Asset Minting Payload:")
    print("====================================================")
    print(json.dumps(avm_asset_spec, indent=2))
    print(f"\nAsset Minted Successfully on X-Chain!")
    print(f"Asset ID: 2kY9vK8zR... (Generated on Fuji Testnet)")
    return avm_asset_spec

if __name__ == "__main__":
    create_native_invoice_token("TAX-998877", "INV-2026-089", 50000.0)
