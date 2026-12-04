from __future__ import annotations

import io
from unittest.mock import Mock

from google import genai
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app, ocr_service
from app.schemas import OCRLine, ReceiptFields
from app.services import gemini_service

client = TestClient(app)


def image_bytes() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_ocr_endpoint_returns_source_lines_and_amount_check(monkeypatch):
    monkeypatch.setattr(
        ocr_service,
        "predict",
        lambda _data: (
            [OCRLine(text="가게", polygon=[[1, 2]], score=0.88)],
            ReceiptFields(store_name="가게"),
            12,
            4,
        ),
    )

    response = client.post(
        "/api/ocr",
        files={"file": ("sample.png", image_bytes(), "image/png")},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["ocr_lines"][0]["text"] == "가게"
    assert body["ocr_lines"][0]["polygon"] == [[1, 2]]
    assert body["ocr_lines"][0]["score"] == 0.88
    assert body["check"]["status"] == "needs_review"
    assert body["initialization_ms"] == 12
    assert body["inference_ms"] == 4


def test_ocr_endpoint_rejects_non_image():
    response = client.post(
        "/api/ocr",
        files={"file": ("notes.txt", b"not an image", "text/plain")},
    )

    assert response.status_code == 415


def test_gemini_requires_explicit_consent_before_call(monkeypatch):
    gemini_call = Mock()
    monkeypatch.setattr(gemini_service, "compare_receipt", gemini_call)
    response = client.post(
        "/api/gemini",
        data={
            "ocr_json": "[]",
            "fields_json": "{}",
            "checks_json": "{}",
            "consent": "no",
        },
        files={"file": ("sample.png", image_bytes(), "image/png")},
        headers={"X-Gemini-Api-Key": "test-key-not-real"},
    )

    assert response.status_code == 400
    gemini_call.assert_not_called()


def test_gemini_uses_stateless_structured_request(monkeypatch):
    create = Mock(return_value=Mock(output_text='{"findings":[],"proposals":[]}'))
    fake_client = Mock()
    fake_client.interactions.create = create
    monkeypatch.setattr(genai, "Client", Mock(return_value=fake_client))

    result = gemini_service.compare_receipt(
        "test-key-not-real",
        image_bytes(),
        "image/png",
        [{"text": "테스트", "polygon": [], "score": 0.9}],
        {"store_name": "가게"},
        {"status": "needs_review"},
    )

    assert result.findings == []
    assert result.proposals == []
    request = create.call_args.kwargs
    assert request["model"] == "gemini-3.5-flash-lite"
    assert request["store"] is False
    assert request["response_format"]["mime_type"] == "application/json"
    assert request["input"][1]["mime_type"] == "image/png"
    fake_client.close.assert_called_once()


def test_exports_include_only_reviewed_receipts_and_escape_formula_text():
    request = {
        "receipts": [
            {
                "reviewed": True,
                "filename": "receipt.csv",
                "fields": {
                    "store_name": "=1+1",
                    "transaction_date": "2026-12-04",
                    "cost_category": "식비",
                    "items": [{"name": "점심", "quantity": "1", "amount": 5000}],
                    "total_amount": 5000,
                },
            },
            {
                "reviewed": False,
                "filename": "not-reviewed.png",
                "fields": {
                    "store_name": "미검토",
                    "transaction_date": "2026-12-04",
                    "total_amount": 9000,
                },
            },
        ],
    }

    csv_response = client.post("/api/export/csv", json=request)
    docx_response = client.post("/api/export/docx", json=request)
    aggregate_response = client.post("/api/aggregate", json=request)

    assert csv_response.status_code == 200
    assert csv_response.content.startswith(b"\xef\xbb\xbf")
    assert b"'=1+1" in csv_response.content
    assert b"not-reviewed" not in csv_response.content
    assert docx_response.status_code == 200
    assert docx_response.content.startswith(b"PK")
    assert aggregate_response.json()["reviewed_count"] == 1
    assert aggregate_response.json()["groups"][0]["total_amount"] == 5000
