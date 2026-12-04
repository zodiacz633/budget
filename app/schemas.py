from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class OCRLine(BaseModel):
    text: str
    polygon: list[list[float]] = Field(default_factory=list)
    score: float | None = None


class ReceiptItem(BaseModel):
    name: str = ""
    quantity: str = ""
    amount: int | None = None
    amount_confirmed: bool = False
    ocr_line_ids: list[int] = Field(default_factory=list)


class ReceiptFields(BaseModel):
    store_name: str = ""
    transaction_date: str = ""
    cost_category: str = ""
    items: list[ReceiptItem] = Field(default_factory=list)
    total_amount: int | None = None
    total_confirmed: bool = False
    adjustment_notes: list[str] = Field(default_factory=list)


class CheckResult(BaseModel):
    status: Literal["verified", "mismatch", "needs_review"]
    item_sum: int | None = None
    total_amount: int | None = None
    difference: int | None = None
    explanation: str


class GeminiFinding(BaseModel):
    field: str
    observation: str
    needs_human_review: bool = True


class GeminiProposal(BaseModel):
    field: str
    ocr_value: str
    suggested_value: str = ""
    reason: str
    image_evidence: str = ""
    needs_human_review: bool = True


class GeminiReview(BaseModel):
    findings: list[GeminiFinding] = Field(default_factory=list)
    proposals: list[GeminiProposal] = Field(default_factory=list)


class AggregateRequest(BaseModel):
    receipts: list[dict]
    month: str = ""
    cost_category: str = ""


class ExportReceipt(BaseModel):
    reviewed: bool = False
    filename: str = ""
    fields: ReceiptFields
    check: CheckResult | None = None


class ExportRequest(BaseModel):
    receipts: list[ExportReceipt]
    month: str = ""
    cost_category: str = ""
