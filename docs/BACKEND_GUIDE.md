# VeriFlow Backend Guide — Powered by `uv`

## Overview
The VeriFlow backend runs a high-performance **FastAPI** server that executes multi-agent AI verification and cryptographic SHA-256 duplicate invoice detection. It uses **`uv`** for Python package resolution and virtual environment execution.

## Why `uv`?
`uv` is an extremely fast Python package and project manager written in Rust. It replaces standard `pip` and `venv` operations, speeding up dependency resolution and installation by up to 10-100x.

## Commands using `uv`:
```bash
# Initialize venv
uv venv

# Install requirements
uv pip install -r requirements.txt

# Run server
uv run uvicorn main:app --reload --port 8000

# Run unit tests
uv run pytest test_duplicate_detection.py
```
