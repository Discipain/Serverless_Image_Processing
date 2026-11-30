import re

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from app.auth import get_current_uid, require_admin
from app.config import settings
from app.services.upload_mode import require_legacy_upload_allowed
from app.services.image_service import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, image_service
from app.services.upload_authorization import upload_authorization_service
from app.services.google_drive import google_drive_service
from app.services.image_delete import image_delete_service
from app.services.admin_stats import admin_stats_service
from app.exceptions import InvalidFileException

router = APIRouter(prefix="/images", tags=["Images, Google Drive & Cloudinary"])
admin_router = APIRouter(prefix="/admin", tags=["Admin"])


class RequestUploadPayload(BaseModel):
    filename: str
    contentType: str
    sizeBytes: int

class CreateFolderPayload(BaseModel):
    folderName: str
    parentId: str | None = None


@router.post("/sync")
def sync_images_from_sources(
    folderId: str | None = Query(default=None),
    uid: str = Depends(get_current_uid),
):
    """Chủ động đồng bộ ảnh từ Google Drive của chính user (Cloudinary không còn được quét tự động)."""
    sync_stats = image_service.syncExternalImages(uid=uid, root_folder_id=folderId)
    gallery = image_service.listImages(uid=uid, auto_sync=False)
    return {
        "sync": sync_stats,
        **gallery,
    }


@router.post("/cloudinary/confirm")
async def cloudinary_confirm(
    request: Request,
    uid: str = Depends(get_current_uid),
):
    """API duy nhất Frontend gọi sau khi upload Cloudinary xong (CONTRACT mục 3).

    Xác thực chạy TRƯỚC (thiếu/sai token => 401). Body được đọc thô để mọi lỗi dữ liệu là 400 theo CONTRACT
    (FastAPI mặc định trả 422). `uid` chỉ lấy từ token, không từ body.
    """
    try:
        body = await request.json()
    except ValueError:
        raise InvalidFileException("Invalid body") from None
    return await run_in_threadpool(image_service.confirmCloudinaryUpload, uid, body)

@router.post("/cloudinary/authorize")
async def cloudinary_authorize(
    request: Request,
    uid: str = Depends(get_current_uid),
):
    """H4B-2: cấp quyền upload có chữ ký Cloudinary cho ĐÚNG ba biến thể của một imageId. MẶC ĐỊNH TẮT (503 khi tắt/cấu hình thiếu).

    Xác thực chạy TRƯỚC (thiếu/sai token => 401). `uid` chỉ lấy từ token. Body đọc thô để mọi lỗi dữ liệu là 400; field lạ bị từ chối.
    Response chứa chữ ký nên KHÔNG được cache. Không gọi Cloudinary; không đổi POST /images/cloudinary/confirm."""
    try:
        body = await request.json()
    except ValueError:
        raise InvalidFileException("Invalid body") from None
    result = await run_in_threadpool(upload_authorization_service.authorize, uid, body)
    return JSONResponse(content=result, headers={"Cache-Control": "no-store"})


def legacy_upload_gate(uid: str = Depends(get_current_uid)) -> str:
    """H4B-7B.2: sau xác thực (thiếu/sai token => 401), TRƯỚC khi kiểm tra body và trước mọi ghi: chỉ mode "legacy" tường minh mới được qua.
    disabled/signed => 410 (endpoint đã retire), cấu hình sai => 503. Cùng quy tắc được lặp lại trong image_service.requestUpload (phòng thủ nhiều lớp)."""
    require_legacy_upload_allowed(settings)
    return uid


@router.post("/upload-url")
def get_upload_url(
    payload: RequestUploadPayload,
    uid: str = Depends(legacy_upload_gate),
):
    """ĐÃ RETIRE theo chính sách (H4B-7B.2): cấp unsigned upload preset + tạo bản ghi PENDING. Mặc định KHÔNG hoạt động; luồng duy nhất là authorize + signed confirm."""
    return image_service.requestUpload(
        uid=uid,
        filename=payload.filename,
        content_type=payload.contentType,
        size_bytes=payload.sizeBytes,
        provider="cloudinary",
    )


@router.post("/drive/folders")
def create_google_drive_folder(
    payload: CreateFolderPayload,
    uid: str = Depends(get_current_uid),
):
    root = google_drive_service.create_folder(
        uid=uid,
        folder_name=payload.folderName,
        parent_id=payload.parentId,
    )
    stages = google_drive_service.ensure_pipeline_folders(uid, root["folderId"])
    return {**root, "pipelineFolders": stages}


@router.get("/preview/{drive_file_id}")
def preview_drive_image(
    drive_file_id: str,
    uid: str = Depends(get_current_uid),
):
    """Xem ảnh Google Drive. Bắt buộc Firebase Bearer; uid CHỈ lấy từ token (mọi `?uid=` trong query bị bỏ qua).

    Chỉ trả ảnh khi có bản ghi thuộc `uid` trỏ tới file đó (không có => 404, của người khác => 403 `Forbidden`).
    Vì thẻ <img src> không gửi được header Authorization, Frontend phải gọi bằng fetch kèm Bearer rồi tạo blob URL.
    """
    image_bytes, mime_type = image_service.getDrivePreview(uid=uid, drive_file_id=drive_file_id)
    return Response(
        content=image_bytes,
        media_type=mime_type,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


_LIMIT_RE = re.compile(r"[0-9]{1,18}")  # chỉ số thập phân ASCII; "-1", "1.5", "1e3", " 5", "abc", "" đều không khớp


def _parse_limit(raw: str | None) -> int:
    """`limit` mặc định 20; số > 20 bị ép xuống 20; không phải số nguyên dương => 400 (FastAPI mặc định trả 422 nên tự đọc chuỗi)."""
    if raw is None:
        return DEFAULT_PAGE_SIZE
    if not _LIMIT_RE.fullmatch(raw) or int(raw) < 1:
        raise InvalidFileException("Invalid limit")
    return min(int(raw), MAX_PAGE_SIZE)


@router.get("")
def list_images(
    folderId: str | None = Query(default=None),
    limit: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    uid: str = Depends(get_current_uid),
):
    """UC04 (CONTRACT mục 5): một trang ảnh CỦA user đang đăng nhập (uid từ Firebase ID token), mới nhất trước.

    `GET /images?limit=20&cursor=<nextCursor>` -> `{"items": [...], "nextCursor": "..."|null, "hasMore": bool}`.
    Xác thực chạy trước (thiếu/sai token => 401). `cursor` là chuỗi mờ, chỉ được truyền lại nguyên văn từ `nextCursor`.
    Trang đầu tự đồng bộ Google Drive của chính user; KHÔNG quét Cloudinary (tài nguyên Cloudinary chỉ được đăng ký qua
    POST /images/cloudinary/confirm)."""
    return image_service.listImagesPage(
        uid=uid,
        limit=_parse_limit(limit),
        cursor=cursor or None,
        root_folder_id=folderId,
    )


@router.get("/{image_id}")
def get_image_status(image_id: str, uid: str = Depends(get_current_uid)):
    """UC03: Xem chi tiết trạng thái ảnh (kiểm tra ownerId == uid -> 403)."""
    return image_service.getImage(uid=uid, image_id=image_id)


@router.delete("/{image_id}", status_code=204)
def delete_image(image_id: str, uid: str = Depends(get_current_uid)) -> Response:
    """CONTRACT mục 7: chủ ảnh xóa 3 asset Cloudinary + doc. 204 không body; 401/403/404/400 Unsupported provider/503 Delete unavailable."""
    image_delete_service.delete(uid=uid, image_id=image_id)
    return Response(status_code=204)


@admin_router.get("/stats")
def admin_stats(window: str = Query(default="24h"), _admin_uid: str = Depends(require_admin)):
    """CONTRACT mục 8: thống kê 24h, cần custom claim admin=true (không phải admin => 403). Cache 5 phút phía server."""
    return admin_stats_service.get_stats(window)