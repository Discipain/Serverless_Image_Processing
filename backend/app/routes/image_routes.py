import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from app.auth import get_current_uid, require_admin_claims
from app.services.cloudinary_admin import AdminError, AdminRateLimited, AdminUnavailable
from app.services.image_service import (
    ForbiddenImageError,
    ImageAlreadyDeletedError,
    ImageNotFoundError,
    UnsupportedProviderError,
    image_service,
)

logger = logging.getLogger(__name__)

root_router = APIRouter(tags=["Contract Core"])
router = APIRouter(prefix="/images", tags=["Images"])


class RequestUploadPayload(BaseModel):
    fileName: str
    contentType: str
    size: int


class CloudinaryConfirmPayload(BaseModel):
    imageId: str
    fileName: str
    originalSize: int
    processedSize: int = 0
    thumbnail: str | None = Field(default=None)
    medium: str | None = Field(default=None)
    webp: str | None = Field(default=None)
    thumbnailPublicId: str | None = Field(default=None)
    mediumPublicId: str | None = Field(default=None)
    webpPublicId: str | None = Field(default=None)
    processingMs: int | float = 0
    contentType: str | None = None

    def resolved_variants(self) -> tuple[str | None, str | None, str | None]:
        return (
            self.thumbnail or self.thumbnailPublicId,
            self.medium or self.mediumPublicId,
            self.webp or self.webpPublicId,
        )


@root_router.post("/upload-url", status_code=status.HTTP_200_OK)
def requestUpload(
    payload: RequestUploadPayload,
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
    return image_service.requestUpload(
        uid=uid,
        fileName=payload.fileName,
        contentType=payload.contentType,
        size=payload.size,
    )


@root_router.get("/admin/stats", status_code=status.HTTP_200_OK)
def getStats(
    _admin_claims: dict = Depends(require_admin_claims),
) -> dict[str, Any]:
    return image_service.getStats()


@router.get("")
def listImages(
    limit: int = Query(default=20, ge=1),
    cursor: str | None = Query(default=None),
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
    return image_service.listImages(uid=uid, limit=limit, cursor=cursor)


@router.get("/{image_id}")
def getImage(
    image_id: str,
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
    return image_service.getImage(uid=uid, image_id=image_id)


@router.get("/{image_id}/download")
def getDownloadUrl(
    image_id: str,
    variant: str = Query(default="webp"),
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
    return image_service.getDownloadUrl(uid=uid, image_id=image_id, variant=variant)


@router.post("/{image_id}/retry", status_code=status.HTTP_202_ACCEPTED)
def retryImage(
    image_id: str,
    uid: str = Depends(get_current_uid),
) -> dict[str, str]:
    try:
        return image_service.retryImage(uid=uid, image_id=image_id)
    except ImageAlreadyDeletedError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Image has already been deleted",
        )


@router.post("/cloudinary/confirm", status_code=status.HTTP_200_OK)
def confirmCloudinaryUpload(
    payload: CloudinaryConfirmPayload,
    uid: str = Depends(get_current_uid),
) -> dict[str, Any]:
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


@router.delete("/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deleteImage(
    image_id: str,
    uid: str = Depends(get_current_uid),
) -> Response:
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