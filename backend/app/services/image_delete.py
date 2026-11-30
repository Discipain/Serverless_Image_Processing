"""DELETE /images/{imageId} — CONTRACT mục 7 (bản signed trên origin/dev).

Thứ tự (7.2): token -> đọc ảnh (404) -> chủ sở hữu (403) -> provider (400 nếu không phải Cloudinary) -> xác định ĐỦ 3 public_id ĐÁNG TIN
-> MỘT lời gọi Admin API xóa -> CHỈ khi Cloudinary xác nhận từng asset ("deleted"/"not_found") mới ghi MỘT WriteBatch:
xóa images/{imageId}, xóa 3 cloudinaryAssets, grant -> DELETED (imageId không bao giờ dùng lại; confirm/authorize lại => 409).

An toàn:
- public_id ưu tiên `publicIds` đã lưu lúc confirm; doc cũ không có thì tách từ secure_url (đúng cloud). Cả hai nguồn đều PHẢI khớp đúng mẫu
  `hybrid/<env>/<imageId>/(thumb|medium|full)` của CHÍNH ảnh này, và sổ đăng ký asset không được ghi asset thuộc ảnh khác => không bao giờ
  xóa nhầm asset của ảnh/người khác. Không xác định được đủ 3 => 503, không gọi Cloudinary, không ghi gì.
- Cloudinary lỗi/quá hạn/hết lượt/không xác nhận => 503 `Delete unavailable`, doc Firestore GIỮ NGUYÊN để xóa lại được.
- Không xóa file Google Drive thật (ảnh Drive => 400 Unsupported provider).
"""
from __future__ import annotations

import logging
from typing import Any, Callable

from app.config import settings
from app.exceptions import DeleteUnavailableException, InvalidFileException, NotFoundException
from app.repositories.image_repository import image_repo
from app.services.cloudinary_admin import AdminError, CloudinaryAdminClient, HttpCloudinaryAdminClient
from app.services.cloudinary_confirm import asset_key, parse_cloudinary_url
from app.services.cloudinary_signing import PUBLIC_ID_PREFIX, VARIANTS, SigningConfig, SigningConfigError, build_public_ids
from app.services.image_service import verifyOwner

logger = logging.getLogger(__name__)

GRANT_STATUS_DELETED = "DELETED"
DEFAULT_ADMIN_TIMEOUT = 10.0


class ImageDeleteService:
    def __init__(self, repo: Any = None, admin_factory: Callable[[SigningConfig], CloudinaryAdminClient] | None = None) -> None:
        self._repo = repo
        self._admin_factory = admin_factory or (lambda cfg: HttpCloudinaryAdminClient(cfg.cloud_name, cfg.api_key, cfg.api_secret))

    @property
    def repo(self) -> Any:
        return self._repo if self._repo is not None else image_repo

    def delete(self, uid: str, image_id: str) -> None:
        doc = self.repo.get_by_id(image_id)
        if not doc:
            raise NotFoundException("Image not found")
        verifyOwner(doc, uid)  # 403 {"detail": "Forbidden"}, không lộ chủ thật
        if str(doc.get("provider") or "").lower() != "cloudinary":
            raise InvalidFileException("Unsupported provider")

        try:
            signing = SigningConfig.from_settings(settings)
        except SigningConfigError:
            logger.error("Cấu hình Cloudinary thiếu/sai: không xóa được ảnh (doc giữ nguyên).")  # không ghi tên/giá trị biến
            raise DeleteUnavailableException() from None

        public_ids = self._trusted_public_ids(doc, image_id, signing.cloud_name)
        if public_ids is None:
            logger.error("Không xác định được đủ 3 public_id đáng tin cho imageId %s: không gọi Cloudinary, doc giữ nguyên.", image_id)
            raise DeleteUnavailableException()
        unique_ids = list(dict.fromkeys(public_ids.values()))
        claims = self.repo.store.get_asset_claims([asset_key(pid) for pid in unique_ids])
        if any(claim.get("imageId") not in (None, image_id) for claim in claims.values()):
            logger.error("Sổ đăng ký asset ghi một public_id thuộc ảnh khác (imageId %s): từ chối xóa.", image_id)
            raise DeleteUnavailableException()

        timeout = getattr(settings, "CLOUDINARY_ADMIN_TIMEOUT_SECONDS", None)
        timeout = float(timeout) if isinstance(timeout, (int, float)) and not isinstance(timeout, bool) and timeout > 0 else DEFAULT_ADMIN_TIMEOUT
        try:
            statuses = self._admin_factory(signing).delete_resources(unique_ids, timeout=timeout)
        except AdminError as exc:
            logger.warning("Admin API xóa thất bại (%s): doc Firestore giữ nguyên để xóa lại.", type(exc).__name__)
            raise DeleteUnavailableException() from None
        if not isinstance(statuses, dict) or any(statuses.get(pid) not in ("deleted", "not_found") for pid in unique_ids):
            raise DeleteUnavailableException()  # phòng thủ: client Admin khác cài đặt sai cũng không làm mất doc

        grant_fields = {"status": GRANT_STATUS_DELETED, "deletedAt": self.repo.server_time(), "ownerId": uid}
        if not self.repo.store.delete_image_with_assets(image_id, [asset_key(pid) for pid in unique_ids], grant_fields):
            raise NotFoundException("Image not found")  # đã bị xóa đồng thời bởi request khác

    @staticmethod
    def _trusted_public_ids(doc: dict[str, Any], image_id: str, cloud_name: str) -> dict[str, str] | None:
        stored = doc.get("publicIds")
        candidates: dict[str, Any] = {}
        if isinstance(stored, dict) and all(isinstance(stored.get(v), str) for v in VARIANTS):
            candidates = {v: stored[v] for v in VARIANTS}
        else:
            variants = doc.get("variants") if isinstance(doc.get("variants"), dict) else {}
            try:
                candidates = {v: parse_cloudinary_url(variants.get(v), cloud_name).public_id for v in VARIANTS}
            except Exception:  # URL thiếu / sai cloud / sai dạng
                return None
        parts = str(candidates.get("thumbnail", "")).split("/")
        if len(parts) != 4 or parts[0] != PUBLIC_ID_PREFIX:
            return None
        try:
            expected = build_public_ids(parts[1], image_id)  # cùng môi trường cho cả 3, đúng CHÍNH imageId này
        except (SigningConfigError, ValueError):
            return None
        return expected if all(candidates.get(v) == expected[v] for v in VARIANTS) else None


image_delete_service = ImageDeleteService()
