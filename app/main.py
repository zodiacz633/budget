from __future__ import annotations

import csv
import io
import json
import logging
import re
from collections import defaultdict
from pathlib import Path
from typing import Any
from uuid import uuid4

from docx import Document
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.schemas import (
    AggregateRequest,
    CheckResult,
    ExportReceipt,
    ExportRequest,
    GeminiReview,
    ReceiptFields,
)
from app.services.gemini_service import compare_receipt
from app.services.ocr_service import PaddleOCRService
from app.services.receipt_service import check_amounts

logger = logging.getLogger("receipt_app")
MAX_UPLOAD_BYTES = 12 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
ALLOWED_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}

app = FastAPI(title="영수증 검토", docs_url=None, redoc_url=None)
ocr_service = PaddleOCRService()
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


def _image_mime_type(data: bytes) -> str:
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.verify()
            image_format = image.format
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(status_code=415, detail="지원되는 이미지 파일이 아닙니다.") from exc
    if image_format not in ALLOWED_FORMATS:
        raise HTTPException(status_code=415, detail="JPEG, PNG, WEBP 이미지만 지원합니다.")
    return ALLOWED_FORMATS[image_format]


async def _read_image(file: UploadFile) -> tuple[bytes, str]:
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="이미지는 12MB 이하만 업로드할 수 있습니다.")
    if not data:
        raise HTTPException(status_code=400, detail="빈 파일입니다.")
    mime_type = _image_mime_type(data)
    return data, mime_type


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "ocr": "not_loaded" if ocr_service._pipeline is None else "loaded"}


@app.post("/api/ocr")
async def run_ocr(file: UploadFile = File(...)) -> dict[str, Any]:
    data, mime_type = await _read_image(file)
    try:
        lines, fields, initialization_ms, inference_ms = await run_in_threadpool(
            ocr_service.predict, data
        )
    except Exception as exc:
        logger.error("PaddleOCR request failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=503,
            detail="PaddleOCR 처리에 실패했습니다. 모델 다운로드/설치 상태를 확인한 뒤 다시 시도하세요.",
        ) from exc
    return {
        "id": str(uuid4()),
        "filename": Path(file.filename or "receipt").name,
        "mime_type": mime_type,
        "ocr_lines": [line.model_dump() for line in lines],
        "fields": fields.model_dump(),
        "check": check_amounts(fields).model_dump(),
        "initialization_ms": initialization_ms,
        "inference_ms": inference_ms,
    }


@app.post("/api/check")
def amount_check(fields: ReceiptFields) -> CheckResult:
    return check_amounts(fields)


@app.post("/api/gemini")
async def run_gemini(
    file: UploadFile = File(...),
    ocr_json: str = Form(...),
    fields_json: str = Form(...),
    checks_json: str = Form(...),
    consent: str = Form(...),
    x_gemini_api_key: str | None = Header(default=None, alias="X-Gemini-Api-Key"),
) -> GeminiReview:
    if consent != "yes":
        raise HTTPException(status_code=400, detail="외부 전송 동의가 필요합니다.")
    if not x_gemini_api_key or not x_gemini_api_key.strip():
        raise HTTPException(status_code=400, detail="Gemini API 키를 화면에 입력하세요.")
    data, mime_type = await _read_image(file)
    try:
        ocr_lines = json.loads(ocr_json)
        fields = ReceiptFields.model_validate_json(fields_json)
        checks = CheckResult.model_validate_json(checks_json)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail="검증 요청 데이터 형식이 올바르지 않습니다.") from exc

    try:
        review = await run_in_threadpool(
            compare_receipt,
            x_gemini_api_key.strip(),
            data,
            mime_type,
            ocr_lines,
            fields.model_dump(),
            checks.model_dump(),
        )
    except Exception as exc:
        logger.error("Gemini request failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Gemini 검증에 실패했습니다. OCR 결과는 유지됩니다. 키와 연결 상태를 확인한 뒤 재시도하세요.",
        ) from exc
    return review


def _filtered_reviewed(
    receipts: list[dict], month: str, cost_category: str
) -> list[dict]:
    if month and not re.fullmatch(r"\d{4}-\d{2}", month):
        raise HTTPException(status_code=422, detail="월은 YYYY-MM 형식이어야 합니다.")
    result: list[dict] = []
    for raw in receipts:
        if not raw.get("reviewed"):
            continue
        fields = ReceiptFields.model_validate(raw.get("fields", {}))
        if month and not fields.transaction_date.startswith(month):
            continue
        if cost_category and fields.cost_category != cost_category:
            continue
        result.append({"filename": raw.get("filename", ""), "fields": fields})
    return result


def _safe_text_cell(value: str) -> str:
    if value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


@app.post("/api/aggregate")
def aggregate(request: AggregateRequest) -> dict[str, Any]:
    reviewed = _filtered_reviewed(request.receipts, request.month, request.cost_category)
    totals: dict[tuple[str, str], int] = defaultdict(int)
    counts: dict[tuple[str, str], int] = defaultdict(int)
    for entry in reviewed:
        fields = entry["fields"]
        if fields.total_amount is None:
            continue
        key = (fields.transaction_date[:7], fields.cost_category or "미분류")
        totals[key] += fields.total_amount
        counts[key] += 1
    return {
        "reviewed_count": len(reviewed),
        "groups": [
            {"month": month, "cost_category": category, "count": counts[(month, category)], "total_amount": amount}
            for (month, category), amount in sorted(totals.items())
        ],
    }


def _export_entries(request: ExportRequest) -> list[dict[str, Any]]:
    entries = _filtered_reviewed(
        [receipt.model_dump() for receipt in request.receipts],
        request.month,
        request.cost_category,
    )
    return entries


@app.post("/api/export/csv")
def export_csv(request: ExportRequest) -> Response:
    entries = _export_entries(request)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["상호", "거래일", "비용 구분", "품목", "수량", "금액(원)", "합계(원)", "파일"])
    for entry in entries:
        fields: ReceiptFields = entry["fields"]
        if fields.items:
            for item in fields.items:
                writer.writerow(
                    [
                        _safe_text_cell(fields.store_name),
                        _safe_text_cell(fields.transaction_date),
                        _safe_text_cell(fields.cost_category),
                        _safe_text_cell(item.name),
                        _safe_text_cell(item.quantity),
                        item.amount if item.amount is not None else "",
                        fields.total_amount if fields.total_amount is not None else "",
                        _safe_text_cell(entry["filename"]),
                    ]
                )
        else:
            writer.writerow(
                [
                    _safe_text_cell(fields.store_name),
                    _safe_text_cell(fields.transaction_date),
                    _safe_text_cell(fields.cost_category),
                    "",
                    "",
                    "",
                    fields.total_amount if fields.total_amount is not None else "",
                    _safe_text_cell(entry["filename"]),
                ]
            )
    content = "\ufeff" + output.getvalue()
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="receipts.csv"'},
    )


@app.post("/api/export/docx")
def export_docx(request: ExportRequest) -> Response:
    entries = _export_entries(request)
    document = Document()
    document.add_heading("영수증 지출 정산 보고서", 0)
    if request.month:
        document.add_paragraph(f"대상 월: {request.month}")
    document.add_paragraph(f"검토 완료 영수증: {len(entries)}건")
    total_amount = sum(
        entry["fields"].total_amount or 0
        for entry in entries
    )
    document.add_paragraph(f"합계: {total_amount:,}원")
    table = document.add_table(rows=1, cols=5)
    table.style = "Table Grid"
    for cell, label in zip(table.rows[0].cells, ["거래일", "상호", "비용 구분", "합계(원)", "파일"]):
        cell.text = label
    for entry in entries:
        fields: ReceiptFields = entry["fields"]
        cells = table.add_row().cells
        cells[0].text = fields.transaction_date
        cells[1].text = fields.store_name
        cells[2].text = fields.cost_category
        cells[3].text = f"{fields.total_amount:,}" if fields.total_amount is not None else ""
        cells[4].text = entry["filename"]
    buffer = io.BytesIO()
    document.save(buffer)
    return Response(
        content=buffer.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": 'attachment; filename="expense-report.docx"'},
    )


app.mount("/", StaticFiles(directory=Path(__file__).resolve().parent.parent / "static", html=True), name="static")
