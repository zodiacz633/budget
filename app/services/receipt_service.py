from __future__ import annotations

import re
from collections.abc import Sequence

from app.schemas import CheckResult, OCRLine, ReceiptFields, ReceiptItem

_AMOUNT_PATTERN = re.compile(r"(?<![\w])(?:₩\s*)?(-?\d{1,3}(?:,\d{3})+|-?\d+)(?:\s*원)?")
_DATE_PATTERNS = (
    re.compile(r"(20\d{2})[./\-년 ]\s*(\d{1,2})[./\-월 ]\s*(\d{1,2})\s*일?"),
    re.compile(r"(20\d{2})년\s*(\d{1,2})월\s*(\d{1,2})일"),
)
_TOTAL_LABELS = ("합계", "총액", "결제금액", "받을금액", "청구금액", "총 결제", "total")
_ADJUSTMENT_LABELS = ("할인", "쿠폰", "반품", "취소", "세금", "부가세", "봉사료")


def _amounts(text: str, *, require_currency_marker: bool = False) -> list[int]:
    values: list[int] = []
    for match in _AMOUNT_PATTERN.finditer(text):
        marked = "₩" in match.group(0) or "원" in match.group(0) or "," in match.group(1)
        if require_currency_marker and not marked:
            continue
        value = match.group(1).replace(",", "")
        try:
            values.append(int(value))
        except ValueError:
            continue
    return values


def _normalized_date(text: str) -> str | None:
    for pattern in _DATE_PATTERNS:
        match = pattern.search(text)
        if match:
            year, month, day = (int(value) for value in match.groups())
            if 1 <= month <= 12 and 1 <= day <= 31:
                return f"{year:04d}-{month:02d}-{day:02d}"
    return None


def extract_candidates(lines: Sequence[OCRLine]) -> ReceiptFields:
    """Make editable candidates from clear patterns; leave ambiguous values blank."""
    ordered = sorted(
        enumerate(lines),
        key=lambda pair: (
            min((point[1] for point in pair[1].polygon if len(point) > 1), default=pair[0]),
            min((point[0] for point in pair[1].polygon if point), default=0),
        ),
    )
    nonempty = [(index, line) for index, line in ordered if line.text.strip()]

    date_matches = {
        candidate
        for _, line in nonempty
        if (candidate := _normalized_date(line.text)) is not None
    }

    total_candidates: list[int] = []
    adjustments: list[str] = []
    items: list[ReceiptItem] = []

    for index, line in nonempty:
        text = line.text.strip()
        lowered = text.lower()
        if _normalized_date(text):
            continue
        values = _amounts(text)

        if any(label in lowered for label in _ADJUSTMENT_LABELS):
            adjustments.append(text)
            continue

        if any(label in lowered for label in _TOTAL_LABELS):
            if len(values) == 1:
                total_candidates.append(values[0])
            continue

        item_amounts = _amounts(text, require_currency_marker=True)
        if item_amounts:
            amount_text = str(item_amounts[-1])
            name = text
            for match in reversed(list(_AMOUNT_PATTERN.finditer(text))):
                if match.group(1).replace(",", "").lstrip("-") == amount_text.lstrip("-"):
                    name = (text[: match.start()] + text[match.end() :]).strip(" :-₩원\t")
                    break
            if name:
                items.append(
                    ReceiptItem(name=name, amount=item_amounts[-1], ocr_line_ids=[index])
                )

    store_name = next(
        (
            line.text.strip()
            for _, line in nonempty
            if sum(character.isalpha() for character in line.text) >= 2
            and _normalized_date(line.text) is None
            and not any(label in line.text.lower() for label in _TOTAL_LABELS)
        ),
        "",
    )
    transaction_date = next(iter(date_matches)) if len(date_matches) == 1 else ""
    total_amount = total_candidates[0] if len(total_candidates) == 1 else None

    return ReceiptFields(
        store_name=store_name,
        transaction_date=transaction_date,
        items=items,
        total_amount=total_amount,
        adjustment_notes=adjustments,
    )


def check_amounts(fields: ReceiptFields) -> CheckResult:
    total = fields.total_amount
    if fields.adjustment_notes:
        return CheckResult(
            status="needs_review",
            total_amount=total,
            explanation="할인·반품·세금 등 조정 표기가 있어 합산 기준을 확인해야 합니다.",
        )
    if (
        total is None
        or not fields.total_confirmed
        or not fields.items
        or any(item.amount is None or not item.amount_confirmed for item in fields.items)
    ):
        return CheckResult(
            status="needs_review",
            total_amount=total,
            explanation="각 품목 금액이 행 합계인지와 영수증 합계를 사람이 확인해야 검산할 수 있습니다.",
        )

    item_sum = sum(item.amount for item in fields.items if item.amount is not None)
    difference = total - item_sum
    if difference == 0:
        return CheckResult(
            status="verified",
            item_sum=item_sum,
            total_amount=total,
            difference=0,
            explanation="인식된 품목 금액의 합과 합계가 일치합니다. 영수증 표기는 사람이 확인해야 합니다.",
        )
    return CheckResult(
        status="mismatch",
        item_sum=item_sum,
        total_amount=total,
        difference=difference,
        explanation="인식된 품목 금액과 합계가 다릅니다. 자동 보정하지 않았습니다.",
    )
