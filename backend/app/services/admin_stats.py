"""GET /admin/stats?window=24h — CONTRACT mục 8.

{"byStatus": {...}, "total", "avgProcessingMs", "p95ProcessingMs", "savedPercent", "window"} cho ảnh có createdAt trong 24h gần nhất (mọi chủ sở hữu).
- Quyền: custom claim admin=true (kiểm tra ở route bằng app.auth.require_admin).
- Cache 5 phút phía server (mỗi window một bản), đồng hồ đơn điệu để không bị ảnh hưởng khi chỉnh giờ hệ thống.
- avg/p95: trên ảnh DONE có processingMs hợp lệ; p95 theo phương pháp nearest-rank.
- savedPercent: 1 - Σ processedSize / Σ original.size trên ảnh DONE có ĐỦ hai số (tính theo dung lượng, không lấy trung bình từng ảnh).
- Không có dữ liệu => null (không bịa 0).
"""
from __future__ import annotations

import math
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from app.exceptions import InvalidFileException
from app.repositories.image_repository import image_repo

WINDOWS = {"24h": timedelta(hours=24)}
CACHE_SECONDS = 300


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0 else None


def _original_size(doc: dict[str, Any]) -> float | None:
    original = doc.get("original")
    return _number(original.get("size")) if isinstance(original, dict) else _number(doc.get("sizeBytes"))


def compute_stats(docs: list[dict[str, Any]], window: str) -> dict[str, Any]:
    by_status: dict[str, int] = {}
    durations: list[float] = []
    original_total = processed_total = 0.0
    for doc in docs:
        status = str(doc.get("status") or "UNKNOWN")
        by_status[status] = by_status.get(status, 0) + 1
        if status != "DONE":
            continue
        ms = _number(doc.get("processingMs"))
        if ms is not None:
            durations.append(ms)
        original, processed = _original_size(doc), _number(doc.get("processedSize"))
        if original and processed is not None:
            original_total += original
            processed_total += processed
    durations.sort()
    p95 = durations[max(0, math.ceil(0.95 * len(durations)) - 1)] if durations else None
    return {
        "byStatus": by_status,
        "total": len(docs),
        "avgProcessingMs": round(sum(durations) / len(durations)) if durations else None,
        "p95ProcessingMs": round(p95) if p95 is not None else None,
        "savedPercent": round((1 - processed_total / original_total) * 100, 1) if original_total > 0 else None,
        "window": window,
    }


class AdminStatsService:
    def __init__(self, repo: Any = None, clock: Callable[[], datetime] | None = None, monotonic: Callable[[], float] | None = None) -> None:
        self._repo = repo
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._monotonic = monotonic or time.monotonic
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._lock = threading.Lock()

    @property
    def repo(self) -> Any:
        return self._repo if self._repo is not None else image_repo

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def get_stats(self, window: str) -> dict[str, Any]:
        if window not in WINDOWS:
            raise InvalidFileException("Unsupported window")
        now_mono = self._monotonic()
        with self._lock:
            cached = self._cache.get(window)
            if cached is not None and now_mono - cached[0] < CACHE_SECONDS:
                return dict(cached[1])
        since = self._clock() - WINDOWS[window]
        result = compute_stats(self.repo.store.list_created_since(since), window)
        with self._lock:
            self._cache[window] = (now_mono, result)
        return dict(result)


admin_stats_service = AdminStatsService()
