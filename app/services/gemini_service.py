from __future__ import annotations

import base64
import json
from typing import Any

from app.schemas import GeminiReview

MODEL_NAME = "gemini-3.5-flash-lite"
RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "field": {"type": "string"},
                    "observation": {"type": "string"},
                    "needs_human_review": {"type": "boolean"},
                },
                "required": ["field", "observation", "needs_human_review"],
            },
        },
        "proposals": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "field": {"type": "string"},
                    "ocr_value": {"type": "string"},
                    "suggested_value": {"type": "string"},
                    "reason": {"type": "string"},
                    "image_evidence": {"type": "string"},
                    "needs_human_review": {"type": "boolean"},
                },
                "required": [
                    "field",
                    "ocr_value",
                    "suggested_value",
                    "reason",
                    "image_evidence",
                    "needs_human_review",
                ],
            },
        },
    },
    "required": ["findings", "proposals"],
}


def compare_receipt(
    api_key: str,
    image_bytes: bytes,
    mime_type: str,
    ocr_lines: list[dict],
    fields: dict,
    checks: dict,
) -> GeminiReview:
    from google import genai

    instructions = {
        "task": "Compare the attached original receipt image against the supplied OCR and fields.",
        "rules": [
            "Report only visually supported omissions, misreads, or inconsistencies.",
            "Never infer unreadable values, tax treatment, expense purpose, or missing item details.",
            "Use an empty suggested_value when the image does not support a correction.",
            "Use only these field paths: store_name, transaction_date, total_amount, items[n].name, items[n].quantity, items[n].amount.",
            "For item fields, replace n with the zero-based item index from structured_fields.",
            "Keep every suggestion separate from the OCR source value.",
            "Always require a human to confirm findings and proposals.",
        ],
        "ocr_lines": ocr_lines,
        "structured_fields": fields,
        "amount_checks": checks,
    }
    client = genai.Client(api_key=api_key)
    try:
        interaction = client.interactions.create(
            model=MODEL_NAME,
            input=[
                {"type": "text", "text": json.dumps(instructions, ensure_ascii=False)},
                {
                    "type": "image",
                    "data": base64.b64encode(image_bytes).decode("ascii"),
                    "mime_type": mime_type,
                },
            ],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": RESPONSE_SCHEMA,
            },
            store=False,
        )
        output = interaction.output_text
        if not output:
            raise ValueError("Gemini returned an empty response.")
        return GeminiReview.model_validate_json(output)
    finally:
        client.close()
