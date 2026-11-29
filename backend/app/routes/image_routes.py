import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from app.auth import get_current_uid
from app.exceptions import UnauthorizedException
from app.services.cloudinary_admin import AdminError, AdminRateLimited, AdminUnavailable
from app.services.google_drive import google_drive_service
from app.services.image_service import (
    ForbiddenImageError,
    ImageAlreadyDeletedError,
    ImageNotFoundError,
    UnsupportedProviderError,
    image_service,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/images", tags=["Images, Google Drive & Cloudinary"])


class RequestUploadPayload(BaseModel):
    filename: str
    contentType: str
    sizeBytes: int


class CloudinaryConfirmPayload(BaseModel):
    imageId: str
    fileName: str
    originalSize: int
    processedSize: int = 0
    # Hỗ trợ cả contract mới của nhóm (thumbnail, medium, webp) và tên cũ (*PublicId)
    thumbnail: str | None = Field(default=None)
    medium: str | None = Field(default=None)
    webp: str | None = Field(default=None)
    thumbnailPublicId: str | None = Field(default=None)
    mediumPublicId: str | None = Field(default=None)
    webpPublicId: str | None = Field(default=None)
    processingMs: int | float = 0
    contentType: str | None = None

    def resolved_variants(self) -> tuple[str | None, str | None, str | None]:
        thumb = self.thumbnail or self.thumbnailPublicId
        med = self.medium or self.mediumPublicId
        wp = self.webp or self.webpPublicId
        return thumb, med, wp


class CreateFolderPayload(BaseModel):
    folderName: str
    parentId: str | None = None


@router.post("/sync")
def sync_images_from_sources(
    folderId: str | None = Query(default=None),
    uid: str = Depends(get_current_uid),
):
    """Chủ động quét và đọc toàn bộ ảnh từ Google Drive folder & Cloudinary."""
    sync_stats = image_service.syncExternalImages(uid=uid, root_folder_id=folderId)
    gallery = image_service.listImages(uid=uid, auto_sync=False)
    return {
        "sync": sync_stats,
        **gallery,
    }


@router.post("/cloudinary/authorize")
def authorize_cloudinary_upload(
    payload: RequestUploadPayload,
    uid: str = Depends(get_current_uid),
):
    """Endpoint cấp quyền upload theo CONTRACT của nhóm."""
    return image_service.requestUpload(
        uid=uid,
        filename=payload.filename,
        content_type=payload.contentType,
        size_bytes=payload.sizeBytes,
        provider="cloudinary",
    )


@router.post("/upload-url")
def get_upload_url(
    payload: RequestUploadPayload,
    uid: str = Depends(get_current_uid),
):
    """Giữ tương thích ngược với route cũ."""
    return image_service.requestUpload(
        uid=uid,
        filename=payload.filename,
        content_type=payload.contentType,
        size_bytes=payload.sizeBytes,
        provider="cloudinary",
    )


@router.post("/cloudinary/confirm")
def cloudinary_confirm(
    payload: CloudinaryConfirmPayload,
    uid: str = Depends(get_current_uid),
):
    """Xác nhận upload Cloudinary hoàn tất và trả 409 nếu ảnh/grant đã bị xóa."""
    thumb, med, wp = payload.resolved_variants()
    try:
        return image_service.confirmCloudinaryUpload(
            uid=uid,
            image_id=payload.imageId,
            file_name=payload.fileName,
            original_size=payload.originalSize,
            processed_size=payload.processedSize,
            thumbnail_public_id=thumb or "",
            medium_public_id=med or "",
            webp_public_id=wp or "",
            processing_ms=payload.processingMs,
            content_type=payload.contentType,
        )
    except ImageAlreadyDeletedError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Image has already been deleted",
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
    uid: str | None = Query(default=None),
):
    if not uid:
        raise UnauthorizedException("Thiếu uid xác thực để xem ảnh.")
    image_bytes, mime_type = google_drive_service.download_file_bytes(uid=uid, file_id=drive_file_id)
    return Response(content=image_bytes, media_type=mime_type)


@router.get("")
def list_images(
    folderId: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
    """Đọc danh sách ảnh theo CONTRACT Gallery (không auto_sync / không ghi Firestore)."""
    return image_service.listImages(
        uid=uid,
        auto_sync=False,
        root_folder_id=folderId,
        cursor=cursor,
        limit=limit,
    )


@router.get("/{image_id}")
def get_image_status(image_id: str, uid: str = Depends(get_current_uid)):
    """Xem chi tiết trạng thái ảnh (kiểm tra ownerId == uid -> 403)."""
    return image_service.getImage(uid=uid, image_id=image_id)


@router.delete("/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_image_endpoint(
    image_id: str,
    uid: str = Depends(get_current_uid),
):
    try:
        await run_in_threadpool(image_service.delete_image, uid, image_id)
    except ImageNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    except ForbiddenImageError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
    except UnsupportedProviderError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported provider")
    except (AdminError, AdminRateLimited, AdminUnavailable) as exc:
        logger.exception("Delete failed for image_id=%s uid=%s: %s", image_id, uid, exc)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Delete unavailable")

    return Response(status_code=status.HTTP_204_NO_CONTENT)