import os
import sys
import tempfile
import pymupdf as fitz

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from app.processors.receipt_processor import extract_receipt_data


def _create_sample_receipt_pdf(text_lines):
    doc = fitz.open()
    page = doc.new_page()
    y = 60
    for line in text_lines:
        page.insert_text((50, y), line, fontsize=11)
        y += 18
    fd, path = tempfile.mkstemp(suffix=".pdf")
    os.close(fd)
    doc.save(path)
    doc.close()
    return path


def test_receipt_pdf_extraction_with_gstin():
    path = _create_sample_receipt_pdf([
        "AMAZON WEB SERVICES INDIA PVT LTD",
        "GSTIN: 27AABCU9603R1ZN",
        "Date: 15/01/2026",
        "Cloud Hosting Charges: 12,000.00",
        "CGST 9%: 1,080.00",
        "SGST 9%: 1,080.00",
        "Grand Total: 14,160.00",
    ])
    try:
        result = extract_receipt_data(path)
        assert result["success"] is True
        assert "AMAZON" in result["merchant"].upper()
        assert result["date"] == "15/01/2026"
        assert result["totalAmount"] == 14160.00
        assert result["taxAmount"] == 1080.00
        assert result["gstin"] == "27AABCU9603R1ZN"
        assert result["confidenceScore"] >= 0.8
    finally:
        if os.path.exists(path):
            os.remove(path)


def test_receipt_missing_file_raises():
    try:
        extract_receipt_data("/nonexistent/receipt_missing_999.pdf")
        assert False, "Expected FileNotFoundError"
    except FileNotFoundError:
        assert True
