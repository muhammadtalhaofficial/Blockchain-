"""
VeriFlow invoice OCR / parser.

Extracts text from uploaded invoice files and parses the fields the verification
engine needs (tax ID, invoice number, amount, client). Text-based PDFs are read
with pypdf; plain text is parsed directly. Scanned images need a system OCR
engine (Tesseract), which isn't bundled, so for images we return the file hash
and ask for manual entry.
"""
from __future__ import annotations

import hashlib
import io
import re
from typing import Any

try:
    from pypdf import PdfReader
    _HAS_PYPDF = True
except Exception:  # pragma: no cover
    _HAS_PYPDF = False

_AMOUNT_RE = re.compile(r"(?:total|amount|balance due|grand total)\D{0,20}\$?\s*([\d,]+(?:\.\d{2})?)", re.I)
_ANY_MONEY_RE = re.compile(r"\$\s*([\d,]+(?:\.\d{2})?)")
_INVOICE_RE = re.compile(r"(?:invoice|inv)\s*(?:no\.?|number|#|:)?\s*([A-Z0-9\-/]*\d[A-Z0-9\-/]*)", re.I)
_TAXID_RE = re.compile(r"(?:tax\s*id|ein|vat|tin)\s*(?:no\.?|#|:)?\s*([A-Z0-9][A-Z0-9\-]{4,})", re.I)
_CLIENT_RE = re.compile(r"(?:bill\s*to|client|customer|sold\s*to)\s*:?\s*([A-Za-z0-9 .,&'-]{3,40})", re.I)


def _pdf_text(data: bytes) -> str:
    if not _HAS_PYPDF:
        return ""
    try:
        reader = PdfReader(io.BytesIO(data))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception:
        return ""


def _parse(text: str) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    m = _INVOICE_RE.search(text)
    if m:
        fields["invoice_number"] = m.group(1).strip().rstrip(".,")
    m = _TAXID_RE.search(text)
    if m:
        fields["tax_id"] = m.group(1).strip()
    m = _AMOUNT_RE.search(text) or _ANY_MONEY_RE.search(text)
    if m:
        try:
            fields["amount"] = float(m.group(1).replace(",", ""))
        except ValueError:
            pass
    m = _CLIENT_RE.search(text)
    if m:
        fields["client_name"] = re.split(r"\s{2,}|\n", m.group(1).strip())[0].strip()
    return fields


def extract_invoice(filename: str, data: bytes) -> dict[str, Any]:
    """Return parsed fields, a document hash, and which text we could read."""
    doc_hash = hashlib.sha256(data).hexdigest()
    name = (filename or "").lower()
    text = ""
    engine = "none"

    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        text = _pdf_text(data)
        engine = "pdf-text"
    elif name.endswith((".txt", ".csv")):
        try:
            text = data.decode("utf-8", errors="ignore")
            engine = "text"
        except Exception:
            text = ""

    fields = _parse(text) if text.strip() else {}
    ocr_needed = bool(not text.strip())  # e.g. a scanned image

    return {
        "document_hash": f"0x{doc_hash}",
        "engine": engine,
        "ocr_required": ocr_needed,
        "fields": fields,
        "chars_extracted": len(text),
        "message": (
            "Fields parsed from the document."
            if fields
            else "Could not read text (scanned image?). Please enter the details manually."
        ),
    }
