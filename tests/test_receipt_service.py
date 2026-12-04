from app.schemas import OCRLine, ReceiptFields, ReceiptItem
from app.services.receipt_service import check_amounts, extract_candidates


def test_extract_candidates_keeps_uncertain_values_empty_and_source_indexes():
    lines = [
        OCRLine(text="카페 라온", polygon=[[0, 0], [100, 0], [100, 20], [0, 20]], score=0.98),
        OCRLine(text="2026-12-04", polygon=[[0, 25], [100, 25], [100, 40], [0, 40]], score=0.9),
        OCRLine(text="아메리카노 4,000원", polygon=[[0, 45], [100, 45], [100, 60], [0, 60]], score=0.91),
        OCRLine(text="합계 4,000원", polygon=[[0, 65], [100, 65], [100, 80], [0, 80]], score=0.95),
    ]

    fields = extract_candidates(lines)

    assert fields.store_name == "카페 라온"
    assert fields.transaction_date == "2026-12-04"
    assert fields.total_amount == 4000
    assert fields.items == [
        ReceiptItem(name="아메리카노", amount=4000, ocr_line_ids=[2])
    ]


def test_ambiguous_totals_and_adjustments_are_not_guessed():
    lines = [
        OCRLine(text="합계 10,000원"),
        OCRLine(text="최종 결제금액 9,000원"),
        OCRLine(text="할인 -1,000원"),
    ]

    fields = extract_candidates(lines)

    assert fields.total_amount is None
    assert fields.adjustment_notes == ["할인 -1,000원"]
    assert check_amounts(fields).status == "needs_review"


def test_unmarked_digit_sequences_are_not_promoted_to_items_or_store_names():
    fields = extract_candidates(
        [
            OCRLine(text="000010007002000679010"),
            OCRLine(text="000 A"),
            OCRLine(text="합계 4,000원"),
        ]
    )

    assert fields.store_name == ""
    assert fields.items == []
    assert fields.total_amount == 4000


def test_amount_check_compares_only_explicit_item_amounts():
    matching = ReceiptFields(
        items=[ReceiptItem(name="품목", amount=1200, amount_confirmed=True)],
        total_amount=1200,
        total_confirmed=True,
    )
    mismatch = ReceiptFields(
        items=[ReceiptItem(name="품목", amount=1200, amount_confirmed=True)],
        total_amount=1300,
        total_confirmed=True,
    )

    assert check_amounts(matching).status == "verified"
    result = check_amounts(mismatch)
    assert result.status == "mismatch"
    assert result.difference == 100


def test_amount_check_requires_review_for_missing_or_adjusted_values():
    missing = ReceiptFields(
        items=[ReceiptItem(name="품목", amount=100, amount_confirmed=True)],
        total_amount=100,
        total_confirmed=False,
    )
    adjusted = ReceiptFields(
        items=[ReceiptItem(name="품목", amount=100, amount_confirmed=True)],
        total_amount=100,
        total_confirmed=True,
        adjustment_notes=["부가세 별도/포함 여부 확인"],
    )

    assert check_amounts(missing).status == "needs_review"
    assert check_amounts(adjusted).status == "needs_review"


def test_amount_check_does_not_treat_unconfirmed_ocr_candidates_as_verified():
    fields = ReceiptFields(
        items=[ReceiptItem(name="품목", amount=100)],
        total_amount=100,
    )

    assert check_amounts(fields).status == "needs_review"
