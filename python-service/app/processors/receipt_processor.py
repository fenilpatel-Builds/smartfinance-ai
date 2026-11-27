import os
import re
from typing import Dict, Any, Optional
from PIL import Image
import pytesseract
import pymupdf as fitz
from app.processors.ocr_processor import check_tesseract_available, deskew_and_preprocess_image

GSTIN_REGEX = r"\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b"
DATE_PATTERNS = [
    r"\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b",
    r"\b(\d{4}[/-]\d{1,2}[/-]\d{1,2})\b",
    r"\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4})\b",
]

def extract_receipt_data(file_path: str) -> Dict[str, Any]:
    """
    Extracts structured receipt / invoice metadata from image or PDF receipt files
    """
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"Receipt file not found: {file_path}")

    raw_text = ""
    ext = os.path.splitext(file_path)[1].lower()

    if ext == ".pdf":
        try:
            doc = fitz.open(file_path)
            for page in doc:
                raw_text += page.get_text() + "\n"
            doc.close()
        except Exception:
            pass

    # If PDF has minimal text or file is an image, run OCR
    if len(raw_text.strip()) < 30:
        if check_tesseract_available():
            try:
                if ext == ".pdf":
                    doc = fitz.open(file_path)
                    if len(doc) > 0:
                        pix = doc[0].get_pixmap(dpi=200)
                        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                        preprocessed, _ = deskew_and_preprocess_image(img)
                        raw_text = pytesseract.image_to_string(preprocessed)
                    doc.close()
                else:
                    with Image.open(file_path) as img:
                        preprocessed, _ = deskew_and_preprocess_image(img)
                        raw_text = pytesseract.image_to_string(preprocessed)
            except Exception as e:
                raw_text = f"OCR Error: {str(e)}"

    lines = [line.strip() for line in raw_text.split("\n") if line.strip()]

    # 1. Extract Merchant (often in top 3 lines)
    merchant = "Unknown Merchant"
    for line in lines[:5]:
        cleaned = re.sub(r"[^A-Za-z0-9\s&.-]", "", line).strip()
        if len(cleaned) >= 3 and not re.search(r"tax|invoice|bill|receipt|date|cashier|welcome|gst", cleaned, re.I):
            merchant = cleaned
            break

    # 2. Extract Date
    receipt_date = None
    for pattern in DATE_PATTERNS:
        matches = re.findall(pattern, raw_text, re.I)
        if matches:
            receipt_date = matches[0]
            break

    # 3. Extract Total Amount
    # Looks for lines with 'Total', 'Net', 'Grand Total', 'Amount Due', 'Paid'
    total_amount = 0.0
    amount_candidates = []

    for line in lines:
        if re.search(r"\b(total|grand\s*total|net\s*amount|amount\s*paid|bill\s*amount)\b", line, re.I):
            # Extract numbers with decimal or integer
            nums = re.findall(r"[\d,]+\.\d{2}", line)
            if not nums:
                nums = re.findall(r"\b\d{2,}\b", line)
            for n in nums:
                try:
                    val = float(n.replace(",", ""))
                    amount_candidates.append(val)
                except ValueError:
                    continue

    if amount_candidates:
        total_amount = max(amount_candidates)
    else:
        # Fallback: scan all monetary amounts in text and take reasonable candidate
        all_money = re.findall(r"[\d,]+\.\d{2}", raw_text)
        float_candidates = []
        for m in all_money:
            try:
                v = float(m.replace(",", ""))
                if 1.0 <= v <= 1000000.0:
                    float_candidates.append(v)
            except ValueError:
                pass
        if float_candidates:
            total_amount = max(float_candidates)

    # 4. Extract GSTIN (if Indian tax invoice)
    gstin_match = re.search(GSTIN_REGEX, raw_text)
    gstin = gstin_match.group(0) if gstin_match else None

    # 5. Extract Tax Amount
    tax_amount = 0.0
    for line in lines:
        if re.search(r"\b(gst|cgst|sgst|igst|vat|tax)\b", line, re.I):
            nums = re.findall(r"[\d,]+\.\d{2}", line)
            for n in nums:
                try:
                    val = float(n.replace(",", ""))
                    if val < total_amount:
                        tax_amount = max(tax_amount, val)
                except ValueError:
                    continue

    # Confidence score heuristic
    confidence = 0.5
    if merchant != "Unknown Merchant":
        confidence += 0.2
    if total_amount > 0:
        confidence += 0.2
    if receipt_date:
        confidence += 0.1

    return {
        "success": True,
        "merchant": merchant,
        "date": receipt_date,
        "totalAmount": round(total_amount, 2),
        "taxAmount": round(tax_amount, 2),
        "gstin": gstin,
        "rawTextSample": raw_text[:300],
        "confidenceScore": round(min(1.0, confidence), 2),
    }
