"""Kho metadata ảnh (collection `images/{imageId}`).

- Mặc định lưu Firestore (`IMAGE_STORE=firestore`). KHÔNG còn tự rơi về RAM khi Firestore lỗi: lỗi => 503.
- `IMAGE_STORE=memory` chỉ dành cho dev/test (mất dữ liệu khi tắt server, không dùng chung giữa nhiều instance).
- Khởi tạo lười: import module này không chạm mạng hay credential.
- `create_if_absent` là thao tác nguyên tử (Firestore `create()` báo lỗi nếu doc đã có) nên hai request confirm
  cùng `imageId` không thể ghi đè nhau.
"""
import copy
import logging
import math
import random
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from app.config import settings
from app.exceptions import StorageUnavailableException

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class FirestoreTimeouts:
    """Ngân sách thời gian CHO MỖI lời gọi RPC Firestore (không phải cho cả một HTTP request).

    Vì sao cần: mặc định của google-cloud-firestore khi kho không phản hồi là QUÁ DÀI — Commit/create: retry tới 60 s; get (BatchGetDocuments)
    và query (RunQuery): retry tới 300 s. Frontend chỉ chờ 30 s nên người dùng thấy "timeout" trong khi Backend vẫn treo một luồng.

    - ĐỌC (get, query, đọc asset): retry CÓ GIỚI HẠN với đúng các lỗi tạm thời mà SDK đã coi là retry được (DeadlineExceeded, InternalServerError,
      ServiceUnavailable), tổng thời gian retry VÀ deadline mỗi lần gọi đều bị chặn ở `read_s`. Đọc không có tác dụng phụ nên retry an toàn.
    - GHI (create, set, update, batch.commit): KHÔNG retry tự động (`retry=None`), chỉ chặn deadline mỗi lần gọi ở `write_s`. Lý do: commit có thể đã
      được áp dụng dù client không nhận phản hồi; việc xử lý "đã tồn tại / DONE" nằm ở tầng service (ImageService) và client có thể gọi lại an toàn.

    Một HTTP request có thể gồm nhiều RPC nối tiếp, nhưng khi kho ngừng thì RPC ĐẦU TIÊN thất bại làm cả request dừng ngay (lỗi nổi lên thành 503),
    nên thời gian tối đa khi kho ngừng xấp xỉ `max(read_s, write_s)`, không phải tổng của các RPC.
    """

    read_s: float = 10.0
    write_s: float = 10.0

    def __post_init__(self) -> None:
        for name in ("read_s", "write_s"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 < value <= 60:
                raise ValueError(f"FirestoreTimeouts.{name} phải là số trong (0, 60] giây.")

    def read_options(self) -> dict[str, Any]:
        """Tham số `retry`/`timeout` cho lời gọi ĐỌC (đã xác nhận SDK hỗ trợ: DocumentReference.get, Query.stream)."""
        from google.api_core import exceptions as gexc
        from google.api_core import retry as gretry

        retry = gretry.Retry(
            predicate=gretry.if_exception_type(gexc.DeadlineExceeded, gexc.InternalServerError, gexc.ServiceUnavailable),
            initial=0.1,
            maximum=1.0,
            multiplier=2.0,
            timeout=float(self.read_s),
        )
        return {"retry": retry, "timeout": float(self.read_s)}

    def write_options(self) -> dict[str, Any]:
        """Tham số cho lời gọi GHI: không retry, chỉ có deadline."""
        return {"retry": None, "timeout": float(self.write_s)}


# Cấu hình production (ImageRepository.store). Chọn 10 s để một request lỗi kho kết thúc ~10 s, còn dư nhiều so với timeout 30 s của Frontend.
DEFAULT_FIRESTORE_TIMEOUTS = FirestoreTimeouts()

@dataclass
class ConfirmPlan:
    """Kết quả của hàm `decide` trong `run_signed_confirm` (H4B-3).

    `image_doc is None` => KHÔNG ghi gì, chỉ trả `result` (idempotent). Ngược lại: tạo ảnh + đăng ký các asset trong `asset_claims` + cập nhật
    grant bằng `grant_updates`, cùng MỘT thao tác nguyên tử có điều kiện."""

    result: dict[str, Any]
    image_doc: dict[str, Any] | None = None
    asset_claims: dict[str, dict[str, Any]] | None = None
    grant_updates: dict[str, Any] | None = None


MAX_CONFIRM_ATTEMPTS = 6  # số vòng đọc-quyết-định-ghi tối đa khi bị tranh chấp
CONFIRM_BACKOFF_BASE = 0.03
CONFIRM_BACKOFF_MAX = 0.4
MIN_RPC_BUDGET_SECONDS = 0.5

COLLECTION_NAME = "images"
# Sổ đăng ký asset Cloudinary: tài liệu `cloudinaryAssets/{sha256(public_id)}` = {publicId, imageId, ownerId, createdAt}.
# Tạo bằng `create` (thất bại nếu đã có) CÙNG LÚC với bản ghi ảnh trong một batch nguyên tử, nên một public_id chỉ thuộc một imageId.
ASSET_COLLECTION_NAME = "cloudinaryAssets"
# H4B-2: quyền upload có chữ ký. `uploadGrants/{imageId}` = grant (một imageId chỉ thuộc một chủ vì tạo bằng `create`);
# `uploadGrantSlots/{...}` = "slot" giới hạn tốc độ: mỗi (người, giờ, số thứ tự n < giới hạn) là MỘT tài liệu tạo bằng `create`, nên tối đa
# `giới hạn` grant mới mỗi giờ mỗi người, nguyên tử (cùng batch với grant), không cần transaction hay đếm-rồi-ghi.
GRANT_COLLECTION_NAME = "uploadGrants"
GRANT_SLOT_COLLECTION_NAME = "uploadGrantSlots"


def _is_already_exists(exc: BaseException) -> bool:
    """google.api_core.exceptions.AlreadyExists (nhận diện theo tên để test không cần cài thư viện Google)."""
    return any(cls.__name__ == "AlreadyExists" for cls in type(exc).__mro__)


def _is_aborted(exc: BaseException) -> bool:
    """google.api_core.exceptions.Aborted: Firestore từ chối vì tranh chấp khóa; commit KHÔNG được áp dụng nên thử lại an toàn."""
    return any(cls.__name__ == "Aborted" for cls in type(exc).__mro__)


def _is_failed_precondition(exc: BaseException) -> bool:
    """google.api_core.exceptions.FailedPrecondition: điều kiện `last_update_time` không còn đúng (tài liệu đã bị đổi kể từ lúc đọc)."""
    return any(cls.__name__ == "FailedPrecondition" for cls in type(exc).__mro__)


def _is_not_found(exc: BaseException) -> bool:
    """google.api_core.exceptions.NotFound (cập nhật một tài liệu không còn tồn tại)."""
    return any(cls.__name__ == "NotFound" for cls in type(exc).__mro__)


def _page_sort_key(created_at: Any, image_id: str) -> tuple:
    """Khóa sắp xếp của Gallery: (createdAt, imageId), cùng thứ tự kiểu như Firestore (null < số < timestamp < chuỗi).

    `createdAt` có thể là datetime (confirm: server timestamp) hoặc chuỗi ISO (ảnh đồng bộ từ Drive / upload-url cũ). Khóa phụ
    `imageId` (= ID tài liệu) làm thứ tự là TOÀN PHẦN: hai ảnh cùng createdAt vẫn có vị trí cố định, không lặp/mất giữa các trang.
    Tài liệu không có createdAt xếp cuối khi sắp xếp giảm dần (kho Firestore thật thì LOẠI chúng khỏi truy vấn `order_by`)."""
    if isinstance(created_at, datetime):
        value = created_at if created_at.tzinfo else created_at.replace(tzinfo=timezone.utc)
        return (3, value, image_id)
    if isinstance(created_at, str):
        return (4, created_at, image_id)
    if created_at is None:
        return (0, 0, image_id)
    return (5, str(created_at), image_id)


class MemoryImageStore:
    """Kho trong RAM. CHỈ dev/test."""

    def __init__(self) -> None:
        self._docs: dict[str, dict[str, Any]] = {}
        self._assets: dict[str, dict[str, Any]] = {}  # khóa asset -> bản ghi đăng ký
        self._grants: dict[str, dict[str, Any]] = {}  # imageId -> grant upload
        self._grant_slots: dict[str, dict[str, Any]] = {}  # id slot giới hạn tốc độ -> bản ghi
        self._lock = threading.Lock()

    def server_time(self) -> datetime:
        return datetime.now(timezone.utc)

    def create(self, doc: dict[str, Any]) -> bool:
        with self._lock:
            if doc["imageId"] in self._docs:
                return False
            self._docs[doc["imageId"]] = copy.deepcopy(doc)
            return True

    def get(self, image_id: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self._docs.get(image_id)
            return copy.deepcopy(doc) if doc is not None else None

    def save(self, doc: dict[str, Any]) -> None:
        with self._lock:
            self._docs[doc["imageId"]] = copy.deepcopy(doc)

    def update(self, image_id: str, fields: dict[str, Any]) -> None:
        with self._lock:
            if image_id not in self._docs:
                raise KeyError(image_id)
            self._docs[image_id].update(copy.deepcopy(fields))

    def list_by_owner(self, owner_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [copy.deepcopy(d) for d in self._docs.values() if d.get("ownerId") == owner_id]

    def list_page_by_owner(self, owner_id: str, limit: int, after: tuple[Any, str] | None = None) -> list[dict[str, Any]]:
        """Tối đa `limit + 1` ảnh của `owner_id`, mới nhất trước (createdAt giảm dần, rồi imageId giảm dần), SAU vị trí `after`
        = (createdAt, imageId) của ảnh cuối trang trước. Ảnh thứ `limit + 1` (nếu có) cho biết còn trang sau."""
        with self._lock:
            docs = [copy.deepcopy(d) for d in self._docs.values() if d.get("ownerId") == owner_id]
        docs.sort(key=lambda d: _page_sort_key(d.get("createdAt"), str(d.get("imageId", ""))), reverse=True)
        if after is not None:
            boundary = _page_sort_key(after[0], after[1])
            docs = [d for d in docs if _page_sort_key(d.get("createdAt"), str(d.get("imageId", ""))) < boundary]
        return docs[: limit + 1]

    def create_with_assets(self, doc: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """NGUYÊN TỬ (dưới một khóa): tạo bản ghi ảnh + đăng ký các asset. False (không ghi gì) nếu ảnh hoặc BẤT KỲ asset đã có."""
        with self._lock:
            if doc["imageId"] in self._docs or any(key in self._assets for key in claims):
                return False
            self._docs[doc["imageId"]] = copy.deepcopy(doc)
            for key, claim in claims.items():
                self._assets[key] = copy.deepcopy(claim)
            return True

    def update_with_assets(self, image_id: str, fields: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """NGUYÊN TỬ: cập nhật bản ghi ảnh có sẵn + đăng ký asset. False (không ghi gì) nếu ảnh không còn hoặc có asset đã bị chiếm."""
        with self._lock:
            if image_id not in self._docs or any(key in self._assets for key in claims):
                return False
            self._docs[image_id].update(copy.deepcopy(fields))
            for key, claim in claims.items():
                self._assets[key] = copy.deepcopy(claim)
            return True

    def get_asset_claims(self, keys: list[str]) -> dict[str, dict[str, Any]]:
        with self._lock:
            return {key: copy.deepcopy(self._assets[key]) for key in keys if key in self._assets}

    def find_by_drive_file_id(self, drive_file_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [copy.deepcopy(d) for d in self._docs.values() if d.get("driveFileId") == drive_file_id]

    def get_upload_grant(self, image_id: str) -> dict[str, Any] | None:
        with self._lock:
            grant = self._grants.get(image_id)
            return copy.deepcopy(grant) if grant is not None else None

    def run_signed_confirm(self, image_id: str, asset_keys: list[str], decide: Callable[[dict[str, Any]], "ConfirmPlan"], *, deadline: float | None = None) -> dict[str, Any]:
        """Đọc (image, grant, assets) -> `decide(state)` -> ghi, TẤT CẢ dưới MỘT khóa nên nguyên tử. `decide` KHÔNG được gọi lại repository (khóa không tái nhập)."""
        with self._lock:
            state = {
                "image": copy.deepcopy(self._docs.get(image_id)),
                "grant": copy.deepcopy(self._grants.get(image_id)),
                "assets": {key: copy.deepcopy(self._assets[key]) for key in asset_keys if key in self._assets},
            }
            plan = decide(state)
            if plan.image_doc is None:
                return plan.result
            claims = plan.asset_claims or {}
            if image_id in self._docs or image_id not in self._grants or any(key in self._assets for key in claims):
                raise StorageUnavailableException()  # decide đã kiểm tra; đây chỉ là chốt an toàn
            self._docs[image_id] = copy.deepcopy(plan.image_doc)
            for key, claim in claims.items():
                self._assets[key] = copy.deepcopy(claim)
            self._grants[image_id].update(copy.deepcopy(plan.grant_updates or {}))
            return plan.result

    def delete_image_with_assets(self, image_id: str, asset_keys: list[str], grant_fields: dict[str, Any]) -> bool:
        """NGUYÊN TỬ (CONTRACT mục 7.2 bước 5): xóa images/{imageId} + các cloudinaryAssets + ghi đè trường grant (status DELETED).
        False (không ghi gì) nếu ảnh không còn."""
        with self._lock:
            if image_id not in self._docs:
                return False
            del self._docs[image_id]
            for key in asset_keys:
                self._assets.pop(key, None)
            self._grants.setdefault(image_id, {}).update(copy.deepcopy(grant_fields))
            return True

    def list_created_since(self, since: datetime) -> list[dict[str, Any]]:
        """Mọi ảnh (mọi chủ sở hữu) có createdAt >= since. Chỉ dùng cho thống kê admin."""
        with self._lock:
            docs = [copy.deepcopy(d) for d in self._docs.values()]
        return [d for d in docs if isinstance(d.get("createdAt"), datetime) and d["createdAt"] >= since]

    def create_upload_grant(self, grant: dict[str, Any], slot_id: str, slot: dict[str, Any]) -> str:
        """NGUYÊN TỬ (dưới một khóa): tạo grant + chiếm slot. 'created' | 'exists' (imageId đã có grant) | 'slot_taken'. Không ghi gì nếu không 'created'."""
        with self._lock:
            if grant["imageId"] in self._grants:
                return "exists"
            if slot_id in self._grant_slots:
                return "slot_taken"
            self._grants[grant["imageId"]] = copy.deepcopy(grant)
            self._grant_slots[slot_id] = copy.deepcopy(slot)
            return "created"

    def clear(self) -> None:
        with self._lock:
            self._docs.clear()
            self._assets.clear()
            self._grants.clear()
            self._grant_slots.clear()


def _default_firestore_client():
    from firebase_admin import firestore

    from app.auth import _ensure_firebase_app

    _ensure_firebase_app()
    return firestore.client()


class FirestoreImageStore:
    """Kho Firestore. `client_factory` và `server_timestamp` được tiêm vào để test bằng stub (không cần credential)."""

    def __init__(
        self,
        client_factory: Callable[[], Any] = _default_firestore_client,
        server_timestamp: Any = None,
        timeouts: FirestoreTimeouts | None = None,
    ) -> None:
        self._client_factory = client_factory
        self._client: Any = None
        self._server_timestamp = server_timestamp
        # `timeouts=None` (mặc định, dùng cho stub) = KHÔNG truyền retry/timeout, giữ nguyên chữ ký lời gọi cũ để FakeFirestore hoạt động.
        # Production (ImageRepository.store) truyền DEFAULT_FIRESTORE_TIMEOUTS.
        self._timeouts = timeouts
        self._read_opts: dict[str, Any] = timeouts.read_options() if timeouts is not None else {}
        self._write_opts: dict[str, Any] = timeouts.write_options() if timeouts is not None else {}

    # ----- nội bộ -----
    def _db(self):
        if self._client is None:
            try:
                self._client = self._client_factory()
            except Exception as exc:  # thiếu credential, sai project, mất mạng...
                logger.error("Không khởi tạo được Firestore: %s", type(exc).__name__)
                raise StorageUnavailableException() from None
        return self._client

    def _ref(self, image_id: str):
        return self._db().collection(COLLECTION_NAME).document(image_id)

    @staticmethod
    def _unavailable(exc: BaseException) -> StorageUnavailableException:
        cause = getattr(exc, "cause", None)
        if not isinstance(cause, BaseException):
            cause = exc.__cause__
        if not isinstance(cause, BaseException):
            cause = exc
        code = getattr(cause, "code", None)
        safe_code = str(code) if isinstance(code, int) else "unknown"
        logger.error(
            "Lỗi Firestore: %s cause=%s code=%s",
            type(exc).__name__,
            type(cause).__name__,
            safe_code,
        )
        return StorageUnavailableException()

    @staticmethod
    def _where(query: Any, field: str, value: Any) -> Any:
        try:
            from google.cloud.firestore_v1.base_query import FieldFilter

            return query.where(filter=FieldFilter(field, "==", value))
        except ImportError:
            return query.where(field, "==", value)

    # ----- API -----
    def server_time(self) -> Any:
        if self._server_timestamp is None:
            from firebase_admin import firestore

            self._server_timestamp = firestore.SERVER_TIMESTAMP
        return self._server_timestamp

    def create(self, doc: dict[str, Any]) -> bool:
        ref = self._ref(doc["imageId"])
        try:
            ref.create(doc, **self._write_opts)
            return True
        except Exception as exc:
            if _is_already_exists(exc):
                return False
            raise self._unavailable(exc) from None

    def get(self, image_id: str) -> dict[str, Any] | None:
        ref = self._ref(image_id)
        try:
            snap = ref.get(**self._read_opts)
            return (snap.to_dict() or {}) if snap.exists else None
        except Exception as exc:
            raise self._unavailable(exc) from None

    def save(self, doc: dict[str, Any]) -> None:
        ref = self._ref(doc["imageId"])
        try:
            ref.set(doc, **self._write_opts)
        except Exception as exc:
            raise self._unavailable(exc) from None

    def update(self, image_id: str, fields: dict[str, Any]) -> None:
        ref = self._ref(image_id)
        try:
            ref.update(fields, **self._write_opts)
        except Exception as exc:
            raise self._unavailable(exc) from None

    def list_by_owner(self, owner_id: str) -> list[dict[str, Any]]:
        try:
            query = self._where(self._db().collection(COLLECTION_NAME), "ownerId", owner_id)
            return [d.to_dict() or {} for d in query.stream(**self._read_opts)]
        except StorageUnavailableException:
            raise
        except Exception as exc:
            raise self._unavailable(exc) from None

    def list_page_by_owner(self, owner_id: str, limit: int, after: tuple[Any, str] | None = None) -> list[dict[str, Any]]:
        """Một trang ảnh của `owner_id`, phân trang NGAY TRONG truy vấn Firestore (không tải cả collection):

            where ownerId == owner_id  ->  order_by createdAt DESC, __name__ DESC  ->  [start_after]  ->  limit(limit + 1)

        `__name__` (ID tài liệu = imageId) là khóa phụ duy nhất nên thứ tự toàn phần. Truy vấn này dùng index composite
        `ownerId ASC + createdAt DESC` đã có trong firestore.indexes.json (Firestore tự thêm `__name__` cùng hướng với
        trường cuối của index). CHƯA kiểm chứng với Firestore thật. Mọi lỗi => 503, không bao giờ thành danh sách rỗng.
        """
        try:
            query = self._where(self._db().collection(COLLECTION_NAME), "ownerId", owner_id)
            query = query.order_by("createdAt", direction="DESCENDING").order_by("__name__", direction="DESCENDING")
            if after is not None:
                # Thư viện google-cloud-firestore đổi chuỗi ở khóa "__name__" thành tham chiếu tài liệu trong collection.
                query = query.start_after({"createdAt": after[0], "__name__": after[1]})
            return [d.to_dict() or {} for d in query.limit(limit + 1).stream(**self._read_opts)]
        except StorageUnavailableException:
            raise
        except Exception as exc:
            raise self._unavailable(exc) from None

    def _asset_ref(self, key: str):
        return self._db().collection(ASSET_COLLECTION_NAME).document(key)

    def _commit_batch(self, build) -> bool:
        """Chạy một WriteBatch. True nếu commit; False nếu một `create` đụng tài liệu đã có hoặc một `update` nhắm tài liệu
        không còn tồn tại (toàn bộ batch bị hủy, không ghi gì)."""
        batch = self._db().batch()
        build(batch)
        try:
            batch.commit(**self._write_opts)
            return True
        except Exception as exc:
            if _is_already_exists(exc) or _is_not_found(exc):
                return False
            raise self._unavailable(exc) from None

    def create_with_assets(self, doc: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """NGUYÊN TỬ: một WriteBatch tạo images/{imageId} và các cloudinaryAssets/{key}. Có tài liệu nào đã tồn tại => hủy hết."""
        image_ref = self._ref(doc["imageId"])
        asset_refs = {key: self._asset_ref(key) for key in claims}

        def build(batch):
            batch.create(image_ref, doc)
            for key, claim in claims.items():
                batch.create(asset_refs[key], claim)

        return self._commit_batch(build)

    def update_with_assets(self, image_id: str, fields: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """NGUYÊN TỬ: một WriteBatch cập nhật bản ghi ảnh có sẵn và tạo các asset. Asset đã bị chiếm => hủy hết (False)."""
        image_ref = self._ref(image_id)
        asset_refs = {key: self._asset_ref(key) for key in claims}

        def build(batch):
            batch.update(image_ref, fields)
            for key, claim in claims.items():
                batch.create(asset_refs[key], claim)

        return self._commit_batch(build)

    def delete_image_with_assets(self, image_id: str, asset_keys: list[str], grant_fields: dict[str, Any]) -> bool:
        """NGUYÊN TỬ: MỘT WriteBatch xóa images/{imageId}, xóa các cloudinaryAssets/{key} và `set(merge)` grant (status DELETED,
        tạo mới nếu ảnh cũ không có grant) để imageId không bao giờ dùng lại được. False nếu ảnh không còn."""
        image_ref = self._ref(image_id)
        try:
            if not image_ref.get(**self._read_opts).exists:
                return False
        except Exception as exc:
            raise self._unavailable(exc) from None
        asset_refs = [self._asset_ref(key) for key in asset_keys]
        grant_ref = self._db().collection(GRANT_COLLECTION_NAME).document(image_id)

        def build(batch):
            batch.delete(image_ref)
            for ref in asset_refs:
                batch.delete(ref)
            batch.set(grant_ref, grant_fields, merge=True)

        return self._commit_batch(build)

    def list_created_since(self, since: datetime) -> list[dict[str, Any]]:
        """Thống kê admin: images có createdAt >= since (index một trường createdAt, CONTRACT mục 8)."""
        try:
            query = self._db().collection(COLLECTION_NAME).where("createdAt", ">=", since)
            return [snap.to_dict() or {} for snap in query.stream(**self._read_opts)]
        except StorageUnavailableException:
            raise
        except Exception as exc:
            raise self._unavailable(exc) from None

    def get_asset_claims(self, keys: list[str]) -> dict[str, dict[str, Any]]:
        result: dict[str, dict[str, Any]] = {}
        for key in keys:
            ref = self._asset_ref(key)
            try:
                snap = ref.get(**self._read_opts)
                if snap.exists:
                    result[key] = snap.to_dict() or {}
            except Exception as exc:
                raise self._unavailable(exc) from None
        return result

    def _budgeted_options(self, deadline: float | None) -> tuple[dict[str, Any], dict[str, Any]]:
        """(read_opts, write_opts) với deadline mỗi RPC bị chặn bởi thời gian còn lại của request. Hết ngân sách => 503 (không gọi thêm RPC)."""
        if deadline is None or self._timeouts is None:
            return self._read_opts, self._write_opts
        remaining = deadline - time.monotonic()
        if remaining < MIN_RPC_BUDGET_SECONDS:
            logger.error("Hết ngân sách thời gian của request trước khi gọi Firestore.")
            raise StorageUnavailableException()
        limited = FirestoreTimeouts(read_s=min(self._timeouts.read_s, remaining), write_s=min(self._timeouts.write_s, remaining))
        return limited.read_options(), limited.write_options()

    def run_signed_confirm(self, image_id: str, asset_keys: list[str], decide: Callable[[dict[str, Any]], "ConfirmPlan"], *, deadline: float | None = None) -> dict[str, Any]:
        """Đọc (image, grant, assets) -> `decide(state)` -> ghi bằng MỘT WriteBatch CÓ ĐIỀU KIỆN. Tương đương transaction (optimistic concurrency):

          - ảnh: `create` (thất bại nếu đã tồn tại); mỗi asset: `create` (thất bại nếu đã đăng ký);
          - grant: `update` kèm `last_update_time` = thời điểm vừa đọc (thất bại nếu grant bị đổi/xóa kể từ lúc đọc).
        Mọi điều kiện đã đọc đều được Firestore kiểm tra lại LÚC COMMIT, nên hai request đồng thời không thể cùng chuyển grant ISSUED -> CONFIRMED.
        Điều kiện đổi (AlreadyExists/FailedPrecondition/NotFound) hoặc tranh chấp khóa (Aborted) => đọc lại và `decide` lại (tối đa MAX_CONFIRM_ATTEMPTS vòng,
        Aborted có backoff ngẫu nhiên). Cố ý KHÔNG dùng `firestore.transaction`: BeginTransaction/Commit của SDK không nhận timeout và tự retry (tới 60 s),
        vượt ngân sách của Frontend. Lỗi kho khác (mất kết nối, DeadlineExceeded khi commit...) => 503 NGAY, không tự ghi lại: commit có thể đã được áp
        dụng; request thử lại sẽ thấy grant CONFIRMED và trả kết quả idempotent. `decide` có thể raise HTTPException (dừng ngay)."""
        grant_ref = self._db().collection(GRANT_COLLECTION_NAME).document(image_id)
        image_ref = self._ref(image_id)
        asset_refs = {key: self._asset_ref(key) for key in asset_keys}
        for attempt in range(MAX_CONFIRM_ATTEMPTS):
            read_opts, write_opts = self._budgeted_options(deadline)
            try:
                snaps = {snap.reference.path: snap for snap in self._db().get_all([image_ref, grant_ref, *asset_refs.values()], **read_opts)}
            except StorageUnavailableException:
                raise
            except Exception as exc:
                raise self._unavailable(exc) from None
            image_snap, grant_snap = snaps.get(image_ref.path), snaps.get(grant_ref.path)
            state = {
                "image": (image_snap.to_dict() or {}) if image_snap is not None and image_snap.exists else None,
                "grant": (grant_snap.to_dict() or {}) if grant_snap is not None and grant_snap.exists else None,
                "assets": {key: (snaps[ref.path].to_dict() or {}) for key, ref in asset_refs.items() if ref.path in snaps and snaps[ref.path].exists},
            }
            plan = decide(state)
            if plan.image_doc is None:
                return plan.result
            if grant_snap is None or not grant_snap.exists:
                raise StorageUnavailableException()  # decide phải đã từ chối; chốt an toàn
            batch = self._db().batch()
            batch.create(image_ref, plan.image_doc)
            for key, claim in (plan.asset_claims or {}).items():
                batch.create(asset_refs[key], claim)
            batch.update(grant_ref, plan.grant_updates or {}, option=self._db().write_option(last_update_time=grant_snap.update_time))
            try:
                batch.commit(**write_opts)
                return plan.result
            except Exception as exc:
                if _is_aborted(exc):
                    if attempt + 1 < MAX_CONFIRM_ATTEMPTS:
                        time.sleep(random.uniform(0, min(CONFIRM_BACKOFF_MAX, CONFIRM_BACKOFF_BASE * 2 ** attempt)))
                    continue
                if _is_already_exists(exc) or _is_failed_precondition(exc) or _is_not_found(exc):
                    continue  # điều kiện đã đổi: đọc lại, decide lại (sẽ dừng bằng lỗi đúng nếu không còn hợp lệ)
                raise self._unavailable(exc) from None
        logger.error("Confirm bị tranh chấp liên tục (hết %d vòng).", MAX_CONFIRM_ATTEMPTS)
        raise StorageUnavailableException()

    def get_upload_grant(self, image_id: str) -> dict[str, Any] | None:
        try:
            snap = self._db().collection(GRANT_COLLECTION_NAME).document(image_id).get(**self._read_opts)
            return (snap.to_dict() or {}) if snap.exists else None
        except StorageUnavailableException:
            raise
        except Exception as exc:
            raise self._unavailable(exc) from None

    def create_upload_grant(self, grant: dict[str, Any], slot_id: str, slot: dict[str, Any]) -> str:
        """NGUYÊN TỬ: một WriteBatch `create` grant + `create` slot. 'created' | 'exists' | 'slot_taken' | 'contention'.

        Nếu một trong hai đã tồn tại thì CẢ batch bị hủy (không ghi gì); đọc lại grant để biết nguyên nhân. 'contention' = Firestore trả `Aborted`
        (tranh chấp khóa khi nhiều request cùng ghi một tài liệu; Emulator làm việc này rất hay): commit KHÔNG được áp dụng, người gọi đọc lại rồi thử lại
        có giới hạn. Lỗi kho khác => 503, không bao giờ coi là 'created'."""
        grant_ref = self._db().collection(GRANT_COLLECTION_NAME).document(grant["imageId"])
        slot_ref = self._db().collection(GRANT_SLOT_COLLECTION_NAME).document(slot_id)
        batch = self._db().batch()
        batch.create(grant_ref, grant)
        batch.create(slot_ref, slot)
        try:
            batch.commit(**self._write_opts)
            return "created"
        except Exception as exc:
            if _is_aborted(exc):
                return "contention"
            if not _is_already_exists(exc):
                raise self._unavailable(exc) from None
        return "exists" if self.get_upload_grant(grant["imageId"]) is not None else "slot_taken"

    def find_by_drive_file_id(self, drive_file_id: str) -> list[dict[str, Any]]:
        try:
            query = self._where(self._db().collection(COLLECTION_NAME), "driveFileId", drive_file_id).limit(10)
            return [snap.to_dict() or {} for snap in query.stream(**self._read_opts)]
        except StorageUnavailableException:
            raise
        except Exception as exc:
            raise self._unavailable(exc) from None


class ImageRepository:
    """Mặt tiền (facade) giữ API cũ `save/get_by_id/list_by_owner` và thêm các thao tác cho confirm."""

    COLLECTION_NAME = COLLECTION_NAME

    def __init__(self, store: Any = None) -> None:
        self._store = store
        self._memory_warned = False

    def configure(self, store: Any) -> None:
        """Tiêm kho khác (dùng cho test)."""
        self._store = store

    @property
    def store(self) -> Any:
        if self._store is None:
            mode = (settings.IMAGE_STORE or "").strip().lower()
            if mode == "firestore":
                self._store = FirestoreImageStore(timeouts=DEFAULT_FIRESTORE_TIMEOUTS)
            elif mode == "memory":
                if not self._memory_warned:
                    logger.warning("IMAGE_STORE=memory: metadata chỉ nằm trong RAM, KHÔNG dùng cho production.")
                    self._memory_warned = True
                self._store = MemoryImageStore()
            else:
                logger.error("IMAGE_STORE không hợp lệ (chỉ nhận 'firestore' hoặc 'memory').")
                raise StorageUnavailableException()
        return self._store

    # ----- API cũ (giữ nguyên chữ ký) -----
    def save(self, image_doc: dict[str, Any]) -> dict[str, Any]:
        self.store.save(image_doc)
        return image_doc

    def get_by_id(self, image_id: str) -> dict[str, Any] | None:
        return self.store.get(image_id)

    def list_by_owner(self, owner_id: str) -> list[dict[str, Any]]:
        return self.store.list_by_owner(owner_id)

    def list_page_by_owner(self, owner_id: str, limit: int, after: tuple[Any, str] | None = None) -> list[dict[str, Any]]:
        """Trang ảnh của một chủ sở hữu (tối đa `limit + 1` bản ghi, mới nhất trước). Xem `FirestoreImageStore.list_page_by_owner`."""
        return self.store.list_page_by_owner(owner_id, limit, after)

    # ----- API cho confirm -----
    def server_time(self) -> Any:
        return self.store.server_time()

    def create_if_absent(self, image_doc: dict[str, Any]) -> bool:
        """True nếu vừa tạo; False nếu `imageId` đã tồn tại (không ghi đè)."""
        return self.store.create(image_doc)

    def update_fields(self, image_id: str, fields: dict[str, Any]) -> None:
        self.store.update(image_id, fields)

    def create_with_assets(self, image_doc: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """Tạo ảnh + đăng ký asset NGUYÊN TỬ. False nếu `imageId` hoặc bất kỳ asset đã tồn tại (không ghi gì)."""
        return self.store.create_with_assets(image_doc, claims)

    def update_with_assets(self, image_id: str, fields: dict[str, Any], claims: dict[str, dict[str, Any]]) -> bool:
        """Cập nhật ảnh có sẵn + đăng ký asset NGUYÊN TỬ. False nếu ảnh không còn hoặc có asset đã bị chiếm."""
        return self.store.update_with_assets(image_id, fields, claims)

    def get_asset_claims(self, keys: list[str]) -> dict[str, dict[str, Any]]:
        """Các asset đã được đăng ký (khóa -> {publicId, imageId, ownerId, ...}). Chỉ để báo lỗi rõ; quyết định cuối là batch nguyên tử."""
        return self.store.get_asset_claims(keys)

    def find_by_drive_file_id(self, drive_file_id: str) -> list[dict[str, Any]]:
        """Các bản ghi trỏ tới một file Google Drive (tối đa 10). Dùng để kiểm tra quyền sở hữu trước khi xem Preview."""
        return self.store.find_by_drive_file_id(drive_file_id)

    # ----- H4B-2: grant upload có chữ ký -----
    def get_upload_grant(self, image_id: str) -> dict[str, Any] | None:
        return self.store.get_upload_grant(image_id)

    def run_signed_confirm(self, image_id: str, asset_keys: list[str], decide: Callable[[dict[str, Any]], ConfirmPlan], *, deadline: float | None = None) -> dict[str, Any]:
        """H4B-3: đọc -> decide -> ghi (ảnh + asset + grant ISSUED->CONFIRMED) NGUYÊN TỬ CÓ ĐIỀU KIỆN. Xem `FirestoreImageStore.run_signed_confirm`."""
        return self.store.run_signed_confirm(image_id, asset_keys, decide, deadline=deadline)

    def create_upload_grant(self, grant: dict[str, Any], slot_id: str, slot: dict[str, Any]) -> str:
        """Tạo grant + chiếm slot NGUYÊN TỬ: 'created' | 'exists' | 'slot_taken' | 'contention' (chỉ Firestore; thử lại được)."""
        return self.store.create_upload_grant(grant, slot_id, slot)


image_repo = ImageRepository()
