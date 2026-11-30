"""Máy chủ Backend OFFLINE cho kiểm thử tích hợp Frontend <-> Backend qua HTTP thật trên máy cục bộ. KHÔNG phải test pytest (tên không bắt đầu
bằng test_) và KHÔNG được ứng dụng import.

- Chạy CHÍNH app FastAPI (app.main:app): routing, CORS, xác thực Bearer, phân quyền admin, mapper lỗi... đều là code thật.
- Chỉ thay 2 thứ, giống hệt conftest.py của pytest:
    * xác thực: `app.auth._verify_id_token` giả — token `offline-user-<uid>` => {uid}; `offline-admin-<uid>` => {uid, admin: True};
      mọi token khác bị từ chối (401). KHÔNG dùng firebase-admin, KHÔNG cần service account.
    * lưu trữ: IMAGE_STORE=memory (RAM), seed vài ảnh giả của alice/bob. KHÔNG Firestore.
- Cloudinary: key/secret bị ÉP rỗng => DELETE trả 503 "Delete unavailable" (không bao giờ gọi Admin API thật).
- Chỉ lắng nghe 127.0.0.1. Thư mục làm việc được đổi sang thư mục tests/ (không có .env) để KHÔNG nạp backend/.env thật.

Chạy (từ thư mục backend/):  python tests/offline_server.py --port 8765
Rồi (từ repo Frontend):        node tests/integration/fe-be-offline.mjs . http://127.0.0.1:8765
"""
from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
BACKEND_DIR = TESTS_DIR.parent

# Cấu hình PHẢI đặt trước khi import app (Settings đọc môi trường lúc import; biến môi trường thắng file .env).
os.chdir(TESTS_DIR)
sys.path.insert(0, str(BACKEND_DIR))
os.environ.update(
    {
        "IMAGE_STORE": "memory",
        "CLOUDINARY_CLOUD_NAME": "test-cloud",
        "CLOUDINARY_API_KEY": "",
        "CLOUDINARY_API_SECRET": "",
        "FIREBASE_CREDENTIALS_FILE": "",
        "NO_GCE_CHECK": "true",
        "CORS_ALLOWED_ORIGINS": "http://localhost:5173,http://127.0.0.1:5173",
    }
)
os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)

import uvicorn  # noqa: E402

import app.auth  # noqa: E402
from app.main import app as fastapi_app  # noqa: E402
from app.repositories.image_repository import image_repo  # noqa: E402

CDN = "https://res.cloudinary.com/test-cloud/image/upload"


def fake_verify(id_token: str) -> dict:
    for prefix, extra in (("offline-admin-", {"admin": True}), ("offline-user-", {})):
        if id_token.startswith(prefix) and len(id_token) > len(prefix):
            uid = id_token[len(prefix):]
            return {"uid": uid, "sub": uid, **extra}
    raise ValueError("offline: token không hợp lệ")


def seed_doc(image_id: str, owner: str, *, minutes_ago: int, status: str = "DONE", ms: int | None = None,
             original: int | None = None, processed: int | None = None) -> dict:
    created = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    doc = {"imageId": image_id, "ownerId": owner, "status": status, "provider": "cloudinary", "fileName": f"{image_id}.jpg",
           "createdAt": created, "updatedAt": created}
    if status == "DONE":
        variants = {k: f"{CDN}/v1/sip/dev/{owner}/{image_id}/{k}.webp" for k in ("thumbnail", "medium", "webp")}
        doc.update(variants=variants, previewUrl=variants["medium"], original={"size": original, "width": 4000, "height": 3000},
                   processedSize=processed, processingMs=ms,
                   savedPercent=round((1 - processed / original) * 100, 1) if original and processed is not None else None)
    else:
        doc["errorReason"] = "COMPRESS_FAIL"
    return doc


def seed() -> None:
    store = image_repo.store
    for d in (
        seed_doc("offline-a1", "alice", minutes_ago=5, ms=1000, original=2_000_000, processed=400_000),
        seed_doc("offline-a2", "alice", minutes_ago=10, ms=3000, original=1_000_000, processed=100_000),
        seed_doc("offline-a3", "alice", minutes_ago=15, status="FAILED"),
        seed_doc("offline-b1", "bob", minutes_ago=20, ms=2000, original=1_000_000, processed=500_000),
        # Ngoài cửa sổ 24h: không được tính vào /admin/stats.
        seed_doc("offline-old", "bob", minutes_ago=60 * 30, ms=99_999, original=1_000_000, processed=1_000),
    ):
        store.save(d)


def main() -> None:
    parser = argparse.ArgumentParser(description="Backend OFFLINE (auth giả + kho RAM) cho kiểm thử tích hợp FE/BE.")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    app.auth._verify_id_token = fake_verify
    seed()
    uvicorn.run(fastapi_app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
