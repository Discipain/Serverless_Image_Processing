import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

from google.cloud import firestore

from app.config import settings
from app.exceptions import (
    FileTooLargeException,
    ForbiddenAccessException,
    InvalidFileException,
    NotFoundException,
)
from app.repositories.image_repository import image_repo
from app.services.cloudinary_admin import (
    AdminError,
    AdminRateLimited,
    AdminUnavailable,
    asset_doc_id,
    delete_resources,
    extract_three_public_ids,
)
from app.services.cloudinary_service import cloudinary_service
from app.services.google_drive import google_drive_service

VALID_DOWNLOAD_VARIANTS = {"thumbnail", "medium", "webp", "original"}
MAX_GALLERY_LIMIT = 20
DEFAULT_GALLERY_LIMIT = 20
STATS_CACHE_TTL_SECONDS = 300


class ImageNotFoundError(Exception):
    pass


class ForbiddenImageError(Exception):
    pass


class UnsupportedProviderError(Exception):
    pass


class ImageAlreadyDeletedError(Exception):
    pass


def ensure_grant_not_deleted(grant_doc: dict | None) -> None:
    if grant_doc and str(grant_doc.get("status", "")).upper() == "DELETED":
        raise ImageAlreadyDeletedError("Image grant has been deleted")


def createImageId() -> str:
    return str(uuid.uuid4())


def checkFile(filename: str, content_type: str | None, size_bytes: int) -> None:
    if not filename or not filename.strip():
        raise InvalidFileException("Thiếu hoặc sai fileName.")

    ext = os.path.splitext(filename)[1].lower()
    if ext not in settings.ALLOWED_EXTENSIONS:
        raise InvalidFileException(
            f"Định dạng file '{ext}' không được hỗ trợ. Chỉ chấp nhận: jpg, png, webp."
        )

    if content_type not in settings.ALLOWED_MIME_TYPES:
        raise InvalidFileException(
            f"MIME type '{content_type}' không hợp lệ. Chỉ chấp nhận image/jpeg, image/png, image/webp."
        )

    if size_bytes <= 0:
        raise InvalidFileException("Kích thước file không hợp lệ.")

    if size_bytes > settings.MAX_FILE_SIZE_BYTES:
        raise FileTooLargeException(
            f"Dung lượng file vượt quá giới hạn 10MB ({size_bytes} bytes)."
        )


def verifyOwner(doc: dict[str, Any], uid: str) -> None:
    if doc.get("ownerId") != uid:
        raise ForbiddenAccessException(
            f"403 Forbidden: User '{uid}' không có quyền truy cập ảnh này."
        )


def _parse_iso_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _normalize_variant_url_or_id(value: str, cloud_name: str, is_webp: bool = False) -> str:
    val = value.strip()
    if val.startswith("http://") or val.startswith("https://"):
        return val
    clean_id = val.lstrip("/")
    if is_webp and not clean_id.lower().endswith(".webp"):
        clean_id = f"{clean_id}.webp"
    return f"https://res.cloudinary.com/{cloud_name}/image/upload/{clean_id}"


def _extract_public_id_from_value(value: str) -> str:
    val = value.strip()
    if not (val.startswith("http://") or val.startswith("https://")):
        return re.sub(r"\.(jpg|jpeg|png|webp)$", "", val.lstrip("/"), flags=re.IGNORECASE)
    path = urlparse(val).path
    marker = "/image/upload/"
    if marker in path:
        after = path.split(marker, 1)[1]
        parts = [p for p in after.split("/") if p]
        filtered: list[str] = []
        seen_version = False
        for part in parts:
            if not seen_version and re.fullmatch(r"v\d+", part):
                seen_version = True
                continue
            if not seen_version and ("," in part or ("_" in part and len(parts) > 2)):
                continue
            filtered.append(part)
        joined = "/".join(filtered)
        return re.sub(r"\.(jpg|jpeg|png|webp)$", "", joined, flags=re.IGNORECASE)
    return val


class ImageService:
    def __init__(self, db: firestore.Client | None = None) -> None:
        self.db = db
        self._stats_cache: tuple[float, dict[str, Any]] | None = None

    def _resolve_db(self, db: firestore.Client | None = None):
        if db is not None:
            return db
        if getattr(self, "db", None) is not None:
            return self.db
        repo_db = getattr(image_repo, "db", None)
        if repo_db is not None:
            return repo_db
        try:
            import firebase_admin
            from firebase_admin import firestore as fb_firestore

            if firebase_admin._apps:
                return fb_firestore.client()
        except Exception:
            pass
        return firestore.Client(
            project=getattr(settings, "FIREBASE_PROJECT_ID", None) or "image-processing-project-ea23d"
        )

    def _get_upload_grant(self, image_id: str, db: firestore.Client | None = None) -> dict[str, Any] | None:
        try:
            firestore_db = self._resolve_db(db)
            snap = firestore_db.collection("uploadGrants").document(image_id).get()
            if snap.exists:
                return snap.to_dict() or {}
        except Exception:
            pass
        return None

    def _build_processed_variants(self, uid: str, image_id: str) -> dict[str, str]:
        base = (
            f"https://res.cloudinary.com/{settings.CLOUDINARY_CLOUD_NAME}/image/upload"
            if settings.CLOUDINARY_CLOUD_NAME
            else ""
        )
        prefix = f"{base}/processed/{uid}/{image_id}" if base else f"processed/{uid}/{image_id}"
        return {
            "thumbnail": f"{prefix}/thumb.webp",
            "medium": f"{prefix}/medium.webp",
            "webp": f"{prefix}/full.webp",
        }

    def requestUpload(
        self,
        uid: str,
        fileName: str | None = None,
        contentType: str | None = None,
        size: int | None = None,
        *,
        filename: str | None = None,
        content_type: str | None = None,
        size_bytes: int | None = None,
    ) -> dict[str, Any]:
        resolved_name = fileName if fileName is not None else (filename or "")
        resolved_type = contentType if contentType is not None else content_type
        resolved_size = size if size is not None else (size_bytes or 0)

        checkFile(filename=resolved_name, content_type=resolved_type, size_bytes=resolved_size)

        image_id = createImageId()
        now = datetime.now(timezone.utc).isoformat()
        original_key = f"uploads/{uid}/{image_id}/{resolved_name}"
        expires_in = 300

        doc = {
            "imageId": image_id,
            "ownerId": uid,
            "provider": "cloudinary",
            "fileName": resolved_name,
            "originalName": resolved_name,
            "mimeType": resolved_type,
            "sizeBytes": resolved_size,
            "status": "PENDING",
            "currentFolder": "upload",
            "storagePath": original_key,
            "original": {
                "size": resolved_size,
                "width": None,
                "height": None,
            },
            "variants": {
                "thumbnail": None,
                "medium": None,
                "webp": None,
            },
            "processedSize": None,
            "processingMs": None,
            "createdAt": now,
            "updatedAt": now,
        }
        image_repo.save(doc)

        upload_url = (
            f"https://storage.googleapis.com/{settings.FIREBASE_STORAGE_BUCKET}/{original_key}"
            if settings.FIREBASE_STORAGE_BUCKET
            else f"https://api.cloudinary.com/v1_1/{settings.CLOUDINARY_CLOUD_NAME}/image/upload"
        )

        return {
            "imageId": image_id,
            "uploadUrl": upload_url,
            "expiresIn": expires_in,
        }

    def getImage(self, uid: str, image_id: str) -> dict[str, Any]:
        doc = image_repo.get_by_id(image_id)
        if not doc:
            raise NotFoundException(f"Không tìm thấy ảnh với imageId='{image_id}'")
        verifyOwner(doc, uid)

        variants = doc.get("variants") or {}
        if doc.get("status") == "DONE" and not any(variants.values()):
            variants = self._build_processed_variants(uid=uid, image_id=image_id)

        original = doc.get("original") or {
            "size": doc.get("sizeBytes", 0),
            "width": doc.get("width"),
            "height": doc.get("height"),
        }

        return {
            "imageId": doc.get("imageId", image_id),
            "status": doc.get("status", "PENDING"),
            "original": {
                "size": original.get("size", doc.get("sizeBytes", 0)),
                "width": original.get("width"),
                "height": original.get("height"),
            },
            "variants": {
                "thumbnail": variants.get("thumbnail"),
                "medium": variants.get("medium"),
                "webp": variants.get("webp"),
            },
            "processedSize": doc.get("processedSize"),
            "processingMs": doc.get("processingMs"),
            "createdAt": doc.get("createdAt"),
        }

    def listImages(
        self,
        uid: str,
        limit: int = DEFAULT_GALLERY_LIMIT,
        cursor: str | None = None,
    ) -> dict[str, Any]:
        effective_limit = min(max(1, limit), MAX_GALLERY_LIMIT)
        raw_items = [d for d in image_repo.list_by_owner(uid) if isinstance(d, dict)]

        sorted_items = sorted(
            raw_items,
            key=lambda x: _parse_iso_dt(x.get("createdAt")) or datetime.min.replace(tzinfo=timezone.utc),
            reverse=True,
        )

        start_idx = 0
        if cursor is not None and cursor != "":
            try:
                start_idx = max(0, int(cursor))
            except ValueError:
                raise InvalidFileException("Cursor không hợp lệ.")

        page = sorted_items[start_idx : start_idx + effective_limit]
        next_idx = start_idx + len(page)
        next_cursor = str(next_idx) if next_idx < len(sorted_items) else None

        items: list[dict[str, Any]] = []
        for item in page:
            img_id = item.get("imageId") or ""
            variants = item.get("variants") or {}
            if item.get("status") == "DONE" and not any(variants.values()) and img_id:
                variants = self._build_processed_variants(uid=uid, image_id=img_id)
            original = item.get("original") or {
                "size": item.get("sizeBytes", 0),
                "width": item.get("width"),
                "height": item.get("height"),
            }
            items.append(
                {
                    "imageId": img_id,
                    "status": item.get("status", "PENDING"),
                    "original": {
                        "size": original.get("size", item.get("sizeBytes", 0)),
                        "width": original.get("width"),
                        "height": original.get("height"),
                    },
                    "variants": {
                        "thumbnail": variants.get("thumbnail"),
                        "medium": variants.get("medium"),
                        "webp": variants.get("webp"),
                    },
                    "processedSize": item.get("processedSize"),
                    "processingMs": item.get("processingMs"),
                    "createdAt": item.get("createdAt"),
                }
            )

        return {
            "items": items,
            "nextCursor": next_cursor,
        }

    def getDownloadUrl(self, uid: str, image_id: str, variant: str = "webp") -> dict[str, Any]:
        if variant not in VALID_DOWNLOAD_VARIANTS:
            raise InvalidFileException(
                f"Variant '{variant}' không hợp lệ. Chỉ chấp nhận: thumbnail, medium, webp, original."
            )

        doc = image_repo.get_by_id(image_id)
        if not doc:
            raise NotFoundException(f"Không tìm thấy ảnh với imageId='{image_id}'")
        verifyOwner(doc, uid)

        expires_in = 900
        if variant == "original":
            file_name = doc.get("fileName") or doc.get("originalName") or "original"
            storage_path = doc.get("storagePath") or f"uploads/{uid}/{image_id}/{file_name}"
            download_url = (
                f"https://storage.googleapis.com/{settings.FIREBASE_STORAGE_BUCKET}/{storage_path}?expires=15m"
                if settings.FIREBASE_STORAGE_BUCKET
                else f"/{storage_path}?expires=15m"
            )
            return {"downloadUrl": download_url, "expiresIn": expires_in}

        variants = doc.get("variants") or {}
        url = variants.get(variant) or doc.get(variant)
        if not url and doc.get("status") == "DONE":
            url = self._build_processed_variants(uid=uid, image_id=image_id).get(variant)

        if not url:
            raise NotFoundException(f"Biến thể '{variant}' chưa sẵn sàng cho ảnh '{image_id}'")

        sep = "&" if "?" in url else "?"
        return {"downloadUrl": f"{url}{sep}expires=15m", "expiresIn": expires_in}

    def retryImage(self, uid: str, image_id: str) -> dict[str, str]:
        doc = image_repo.get_by_id(image_id)
        if not doc:
            raise NotFoundException(f"Không tìm thấy ảnh với imageId='{image_id}'")
        verifyOwner(doc, uid)

        if str(doc.get("status", "")).upper() == "DELETED":
            raise ImageAlreadyDeletedError("Image has already been deleted")

        doc["status"] = "PENDING"
        doc["currentFolder"] = "upload"
        doc["updatedAt"] = datetime.now(timezone.utc).isoformat()
        image_repo.save(doc)
        return {"status": "PENDING"}

    def getStats(self, db: firestore.Client | None = None) -> dict[str, Any]:
        now_ts = time.monotonic()
        if self._stats_cache and (now_ts - self._stats_cache[0]) < STATS_CACHE_TTL_SECONDS:
            return self._stats_cache[1]

        cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
        firestore_db = self._resolve_db(db)

        try:
            snaps = firestore_db.collection(image_repo.COLLECTION_NAME).stream()
            docs = [s.to_dict() or {} for s in snaps]
        except Exception:
            docs = list(image_repo._memory_fallback.values())

        by_status = {"PENDING": 0, "PROCESSING": 0, "DONE": 0, "FAILED": 0}
        processing_times: list[float] = []
        total_orig_size = 0
        total_proc_size = 0
        errors_24h = 0

        for d in docs:
            created_dt = _parse_iso_dt(d.get("createdAt"))
            if created_dt and created_dt < cutoff:
                continue

            st = str(d.get("status", "PENDING")).upper()
            if st in by_status:
                by_status[st] += 1
            if st == "FAILED":
                errors_24h += 1

            proc_ms = d.get("processingMs")
            if isinstance(proc_ms, (int, float)) and proc_ms > 0:
                processing_times.append(float(proc_ms))

            orig_size = (d.get("original") or {}).get("size") or d.get("sizeBytes") or 0
            proc_size = d.get("processedSize") or 0
            if (
                isinstance(orig_size, (int, float))
                and orig_size > 0
                and isinstance(proc_size, (int, float))
                and proc_size > 0
            ):
                total_orig_size += orig_size
                total_proc_size += proc_size

        avg_processing_ms = round(sum(processing_times) / len(processing_times)) if processing_times else 0
        saved_percent = (
            round(((total_orig_size - total_proc_size) / total_orig_size) * 100, 1)
            if total_orig_size > 0 and total_proc_size <= total_orig_size
            else 0.0
        )

        result = {
            "byStatus": by_status,
            "avgProcessingMs": avg_processing_ms,
            "savedPercent": saved_percent,
            "errors24h": errors_24h,
            "window": "24h",
        }
        self._stats_cache = (now_ts, result)
        return result

    def confirmCloudinaryUpload(
        self,
        uid: str,
        image_id: str,
        file_name: str,
        original_size: int,
        processed_size: int,
        thumbnail_public_id: str,
        medium_public_id: str,
        webp_public_id: str,
        processing_ms: int | float = 0,
        content_type: str | None = None,
        db: firestore.Client | None = None,
    ) -> dict[str, Any]:
        if not thumbnail_public_id or not medium_public_id or not webp_public_id:
            raise InvalidFileException("Thiếu đủ 3 biến thể: thumbnail, medium, webp.")

        checkFile(
            filename=file_name,
            content_type=content_type or "image/jpeg",
            size_bytes=original_size,
        )
        ensure_grant_not_deleted(self._get_upload_grant(image_id, db=db))

        existing = image_repo.get_by_id(image_id)
        if existing and str(existing.get("status", "")).upper() == "DELETED":
            verifyOwner(existing, uid)
            raise ImageAlreadyDeletedError("Image has already been deleted")

        cloud_name = settings.CLOUDINARY_CLOUD_NAME
        thumbnail_url = _normalize_variant_url_or_id(thumbnail_public_id, cloud_name, is_webp=False)
        medium_url = _normalize_variant_url_or_id(medium_public_id, cloud_name, is_webp=False)
        webp_url = _normalize_variant_url_or_id(webp_public_id, cloud_name, is_webp=True)
        now = datetime.now(timezone.utc).isoformat()

        if existing:
            verifyOwner(existing, uid)
            doc = existing
        else:
            doc = {
                "imageId": image_id,
                "ownerId": uid,
                "provider": "cloudinary",
                "fileName": file_name,
                "originalName": file_name,
                "mimeType": content_type or "image/jpeg",
                "sizeBytes": original_size,
                "currentFolder": "processed",
                "storagePath": f"processed/{uid}/{image_id}/full.webp",
                "createdAt": now,
            }

        doc.update(
            {
                "status": "DONE",
                "currentFolder": "processed",
                "cloudinaryPublicId": _extract_public_id_from_value(medium_public_id),
                "original": {"size": original_size, "width": None, "height": None},
                "processedSize": processed_size,
                "variants": {
                    "thumbnail": thumbnail_url,
                    "medium": medium_url,
                    "webp": webp_url,
                },
                "processingMs": processing_ms,
                "updatedAt": now,
            }
        )
        image_repo.save(doc)
        return doc

    def syncExternalImages(self, uid: str, root_folder_id: str | None = None) -> dict[str, int]:
        existing_docs = image_repo.list_by_owner(uid)
        known_drive_ids = {d.get("driveFileId") for d in existing_docs if d.get("driveFileId")}
        known_cloud_ids = {d.get("cloudinaryPublicId") for d in existing_docs if d.get("cloudinaryPublicId")}

        added_drive = 0
        added_cloudinary = 0
        now = datetime.now(timezone.utc).isoformat()

        try:
            for df in google_drive_service.list_all_pipeline_images(uid, root_folder_id):
                d_id = df["driveFileId"]
                if d_id in known_drive_ids:
                    continue
                preview = f"/images/preview/{d_id}"
                image_repo.save(
                    {
                        "imageId": f"drive_{d_id}",
                        "ownerId": uid,
                        "provider": "google_drive",
                        "fileName": df["name"],
                        "originalName": df["name"],
                        "mimeType": df["mimeType"],
                        "sizeBytes": df["sizeBytes"],
                        "status": df["status"],
                        "currentFolder": df["stage"],
                        "storagePath": f"{df['stage']}/{uid}/{df['name']}",
                        "driveFileId": d_id,
                        "variants": {
                            "thumbnail": preview if df["stage"] == "processed" else None,
                            "medium": preview if df["stage"] == "processed" else None,
                            "webp": preview if df["stage"] == "processed" else None,
                        },
                        "processedSize": None,
                        "processingMs": None,
                        "createdAt": df.get("createdTime") or now,
                        "updatedAt": df.get("modifiedTime") or now,
                    }
                )
                known_drive_ids.add(d_id)
                added_drive += 1
        except Exception:
            pass

        cloud_files = cloudinary_service.list_images(prefix=f"uploads/{uid}") or cloudinary_service.list_images(prefix="")
        for cf in cloud_files:
            pub_id = cf["publicId"]
            if pub_id in known_cloud_ids:
                continue
            image_repo.save(
                {
                    "imageId": pub_id.split("/")[-1],
                    "ownerId": uid,
                    "provider": "cloudinary",
                    "fileName": cf["filename"],
                    "originalName": cf["filename"],
                    "mimeType": cf["mimeType"],
                    "sizeBytes": cf["sizeBytes"],
                    "status": "DONE",
                    "currentFolder": "processed",
                    "storagePath": f"processed/{uid}/{cf['filename']}",
                    "cloudinaryPublicId": pub_id,
                    "variants": cf["variants"],
                    "processedSize": None,
                    "processingMs": None,
                    "createdAt": cf.get("createdAt") or now,
                    "updatedAt": now,
                }
            )
            known_cloud_ids.add(pub_id)
            added_cloudinary += 1

        return {"syncedFromGoogleDrive": added_drive, "syncedFromCloudinary": added_cloudinary}

    def delete_image(self, uid: str, image_id: str, db: firestore.Client | None = None) -> None:
        firestore_db = self._resolve_db(db)
        image_ref = firestore_db.collection("images").document(image_id)
        snap = image_ref.get()
        if not snap.exists:
            raise ImageNotFoundError("Image not found")

        doc = snap.to_dict() or {}
        if doc.get("ownerId") != uid:
            raise ForbiddenImageError("Forbidden")

        provider = (doc.get("provider") or "cloudinary").strip().lower()
        if provider == "cloudinary":
            public_ids = extract_three_public_ids(doc, image_id)
            delete_resources(public_ids=public_ids)

            batch = firestore_db.batch()
            batch.delete(image_ref)
            for pid in public_ids:
                batch.delete(firestore_db.collection("cloudinaryAssets").document(asset_doc_id(pid)))
            batch.set(
                firestore_db.collection("uploadGrants").document(image_id),
                {"status": "DELETED", "deletedAt": datetime.now(timezone.utc).isoformat()},
                merge=True,
            )
            batch.commit()
            return

        if provider in {"google_drive", "drive"}:
            drive_file_id = doc.get("driveFileId") or doc.get("drive_file_id")
            if not drive_file_id:
                raise AdminUnavailable("Missing Google Drive fileId")
            google_drive_service.delete_file(uid=uid, file_id=drive_file_id)
            image_ref.delete()
            return

        raise UnsupportedProviderError("Unsupported provider")


image_service = ImageService()