from __future__ import annotations

import json
import io
import threading
from time import perf_counter
from typing import Any

import numpy as np
from PIL import Image, ImageOps

from app.schemas import OCRLine, ReceiptFields
from app.services.receipt_service import extract_candidates


class PaddleOCRService:
    def __init__(self) -> None:
        self._pipeline: Any | None = None
        self._load_lock = threading.Lock()
        self._predict_lock = threading.Lock()

    def _get_pipeline(self) -> Any:
        if self._pipeline is None:
            with self._load_lock:
                if self._pipeline is None:
                    from paddleocr import PaddleOCR

                    self._pipeline = PaddleOCR(
                        text_detection_model_name="PP-OCRv5_mobile_det",
                        text_recognition_model_name="korean_PP-OCRv5_mobile_rec",
                        device="cpu",
                        use_doc_orientation_classify=True,
                        use_doc_unwarping=False,
                        use_textline_orientation=False,
                    )
        return self._pipeline

    @staticmethod
    def _payload(result: Any) -> dict[str, Any]:
        value = getattr(result, "json", None)
        if callable(value):
            value = value()
        if isinstance(value, str):
            value = json.loads(value)
        if not isinstance(value, dict):
            raise RuntimeError("PaddleOCR returned an unsupported result format.")
        nested = value.get("res")
        return nested if isinstance(nested, dict) else value

    @staticmethod
    def _to_list(value: Any) -> list:
        if value is None:
            return []
        if hasattr(value, "tolist"):
            return value.tolist()
        return list(value)

    def predict(self, original_bytes: bytes) -> tuple[list[OCRLine], ReceiptFields, int, int]:
        with Image.open(io.BytesIO(original_bytes)) as source:
            corrected = ImageOps.exif_transpose(source).convert("RGB")
            image = np.asarray(corrected)

        initialization_started = perf_counter()
        pipeline = self._get_pipeline()
        initialization_ms = int((perf_counter() - initialization_started) * 1000)
        inference_started = perf_counter()
        with self._predict_lock:
            predictions = pipeline.predict(input=image)
            result = next(iter(predictions), None)
        inference_ms = int((perf_counter() - inference_started) * 1000)
        if result is None:
            raise RuntimeError("PaddleOCR returned no result.")

        payload = self._payload(result)
        texts = self._to_list(payload.get("rec_texts"))
        scores = self._to_list(payload.get("rec_scores"))
        raw_polygons = payload.get("dt_polys")
        if raw_polygons is None:
            raw_polygons = payload.get("rec_polys")
        polygons = self._to_list(raw_polygons)

        lines: list[OCRLine] = []
        for index, text in enumerate(texts):
            raw_polygon = polygons[index] if index < len(polygons) else []
            polygon = [
                [float(coordinate) for coordinate in point[:2]]
                for point in raw_polygon
                if isinstance(point, (list, tuple, np.ndarray)) and len(point) >= 2
            ]
            score = float(scores[index]) if index < len(scores) else None
            lines.append(OCRLine(text=str(text), polygon=polygon, score=score))

        return lines, extract_candidates(lines), initialization_ms, inference_ms
