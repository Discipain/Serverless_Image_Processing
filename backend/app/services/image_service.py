import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from google.cloud import firestore

from app.config import settings
from app.exceptions import (
    ForbiddenAccessException,
    InvalidFileException,
    NotFoundException,
)
from app.repositories.image_repository import image_repo
from app.services.cloudinary_admin import (
    asset_doc_id,
    delete_resources,
    extract_three_public_ids,
)
from app.services.cloudinary_service import cloudinary_service
from app.services.google_drive import google_drive_service

try:
    from app.services.cloudinary_admin import (
        AdminError,
        AdminRateLimited,
        AdminUnavailable,
    )
except ImportError:
    class AdminError(Exception):
        """Lỗi chung khi gọi Cloudinary Admin API."""

    class AdminRateLimited(AdminError):
        """Cloudinary Admin API vượt giới hạn request (429 / rate limit)."""

    class AdminUnavailable(AdminError):
        """Cloudinary Admin API lỗi, timeout hoặc không khả dụng (5xx / network)."""


class ImageNotFoundError(Exception):
    pass


class ForbiddenImageError(Exception):
    pass


class UnsupportedProviderError(Exception):
    pass


class ImageAlreadyDeletedError(Exception):
    pass


def ensure_grant_not_deleted(grant_doc: dict | None) -> None:
    """Trả 409 (qua ImageAlreadyDeletedError) nếu imageId đã bị xóa."""
    if grant_doc and str(grant_doc.get("status", "")).upper() == "DELETED":
        raise ImageAlreadyDeletedError("Image grant has been deleted")


def createImageId() -> str:
    return str(uuid.uuid4())


def checkFile(filename: str, content_type: str | None, size_bytes: int) -> None:
    if not filename:
        raise InvalidFileException("Tên file không hợp lệ.")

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
        raise InvalidFileException("File rỗng (0 bytes).")

    if size_bytes > settings.MAX_FILE_SIZE_BYTES:
        raise InvalidFileException(
            f"Dung lượng file vượt quá giới hạn 10MB ({size_bytes} bytes)."
        )


def verifyOwner(doc: dict[str, Any], uid: str) -> None:
    if doc.get("ownerId") != uid:
        raise ForbiddenAccessException(
            f"403 Forbidden: User '{uid}' không có quyền truy cập ảnh của '{doc.get('ownerId')}'."
        )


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
        # Bỏ các segment transform nếu có (ví dụ w_200,h_200,c_fill/v123/folder/id.webp)
        parts = [p for p in after.split("/") if p]
        filtered: list[str] = []
        seen_version = False
        for part in parts:
            if not seen_version and re.fullmatch(r"v\d+", part):
                seen_version = True
                continue
            if not seen_version and ("," in part or "_" in part and len(parts) > 2):
                continue
            filtered.append(part)
        joined = "/".join(filtered)
        return re.sub(r"\.(jpg|jpeg|png|webp)$", "", joined, flags=re.IGNORECASE)
    return val


class ImageService:
    def __init__(self, db: firestore.Client | None = None) -> None:
        self.db = db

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

    def requestUpload(
        self,
        uid: str,
        filename: str,
        content_type: str | None,
        size_bytes: int,
        provider: str = "cloudinary",
        drive_file_id: str | None = None,
        pipeline_folders: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        checkFile(filename=filename, content_type=content_type, size_bytes=size_bytes)

        image_id = createImageId()
        ext = os.path.splitext(filename)[1].lower()
        now = datetime.now(timezone.utc).isoformat()

        doc = {
            "imageId": image_id,
            "ownerId": uid,
            "provider": provider,
            "originalName": filename,
            "mimeType": content_type,
            "sizeBytes": size_bytes,
            "status": "PENDING",
            "currentFolder": "upload",
            "storagePath": f"upload/{uid}/{image_id}{ext}",
            "driveFileId": drive_file_id,
            "cloudinaryPublicId": None,
            "previewUrl": f"/images/preview/{drive_file_id}" if drive_file_id else None,
            "pipelineFolders": pipeline_folders or {},
            "variants": {
                "thumbnail": None,
                "medium": None,
                "webp": None,
            },
            "processingMs": None,
            "createdAt": now,
            "updatedAt": now,
        }
        image_repo.save(doc)

        return {
            "imageId": image_id,
            "uploadUrl": f"https://api.cloudinary.com/v1_1/{settings.CLOUDINARY_CLOUD_NAME}/image/upload",
            "cloudinaryConfig": {
                "cloudName": settings.CLOUDINARY_CLOUD_NAME,
                "uploadPreset": settings.CLOUDINARY_UPLOAD_PRESET,
                "folder": f"uploads/{uid}",
                "publicId": image_id,
            },
            "image": doc,
        }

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
            raise InvalidFileException(
                "Thiếu đủ 3 biến thể: thumbnail, medium, webp."
            )

        checkFile(
            filename=file_name,
            content_type=content_type or "image/jpeg",
            size_bytes=original_size,
        )

        grant_doc = self._get_upload_grant(image_id, db=db)
        ensure_grant_not_deleted(grant_doc)

        existing = image_repo.get_by_id(image_id)
        if existing and str(existing.get("status", "")).upper() == "DELETED":
            verifyOwner(existing, uid)
            raise ImageAlreadyDeletedError("Image has already been deleted")

        cloud_name = settings.CLOUDINARY_CLOUD_NAME
        thumbnail_url = _normalize_variant_url_or_id(thumbnail_public_id, cloud_name, is_webp=False)
        medium_url = _normalize_variant_url_or_id(medium_public_id, cloud_name, is_webp=False)
        webp_url = _normalize_variant_url_or_id(webp_public_id, cloud_name, is_webp=True)

        medium_pub_id = _extract_public_id_from_value(medium_public_id)
        now = datetime.now(timezone.utc).isoformat()

        if existing:
            verifyOwner(existing, uid)
            doc = existing
        else:
            doc = {
                "imageId": image_id,
                "ownerId": uid,
                "provider": "cloudinary",
                "originalName": file_name,
                "mimeType": content_type or "image/jpeg",
                "sizeBytes": original_size,
                "currentFolder": "processed",
                "storagePath": f"processed/{uid}/{file_name}",
                "driveFileId": None,
                "cloudinaryPublicId": medium_pub_id,
                "pipelineFolders": {},
                "createdAt": now,
            }

        doc["status"] = "DONE"
        doc["currentFolder"] = "processed"
        doc["processedSize"] = processed_size
        doc["previewUrl"] = webp_url or medium_url or thumbnail_url
        doc["thumbnail"] = thumbnail_url
        doc["medium"] = medium_url
        doc["webp"] = webp_url
        doc["variants"] = {
            "thumbnail": thumbnail_url,
            "medium": medium_url,
            "webp": webp_url,
        }
        doc["processingMs"] = processing_ms
        doc["updatedAt"] = now

        image_repo.save(doc)
        return doc

    def syncExternalImages(self, uid: str, root_folder_id: str | None = None) -> dict[str, int]:
        existing_docs = image_repo.list_by_owner(uid)
        known_drive_ids = {d.get("driveFileId") for d in existing_docs if d.get("driveFileId")}
        known_cloud_ids = {
            d.get("cloudinaryPublicId") for d in existing_docs if d.get("cloudinaryPublicId")
        }

        added_drive = 0
        added_cloudinary = 0
        now = datetime.now(timezone.utc).isoformat()

        try:
            drive_files = google_drive_service.list_all_pipeline_images(uid, root_folder_id)
            for df in drive_files:
                d_id = df["driveFileId"]
                if d_id in known_drive_ids:
                    continue
                img_id = f"drive_{d_id}"
                preview = f"/images/preview/{d_id}"
                doc = {
                    "imageId": img_id,
                    "ownerId": uid,
                    "provider": "google_drive",
                    "originalName": df["name"],
                    "mimeType": df["mimeType"],
                    "sizeBytes": df["sizeBytes"],
                    "status": df["status"],
                    "currentFolder": df["stage"],
                    "storagePath": f"{df['stage']}/{uid}/{df['name']}",
                    "driveFileId": d_id,
                    "cloudinaryPublicId": None,
                    "previewUrl": preview,
                    "pipelineFolders": df["pipelineFolders"],
                    "variants": {
                        "thumbnail": preview if df["stage"] == "processed" else None,
                        "medium": preview if df["stage"] == "processed" else None,
                        "webp": preview if df["stage"] == "processed" else None,
                    },
                    "processingMs": None,
                    "createdAt": df.get("createdTime") or now,
                    "updatedAt": df.get("modifiedTime") or now,
                }
                image_repo.save(doc)
                known_drive_ids.add(d_id)
                added_drive += 1
        except Exception:
            pass

        cloud_files = cloudinary_service.list_images(prefix=f"uploads/{uid}")
        if not cloud_files:
            cloud_files = cloudinary_service.list_images(prefix="")

        for cf in cloud_files:
            pub_id = cf["publicId"]
            if pub_id in known_cloud_ids:
                continue
            img_id = pub_id.split("/")[-1]
            doc = {
                "imageId": img_id,
                "ownerId": uid,
                "provider": "cloudinary",
                "originalName": cf["filename"],
                "mimeType": cf["mimeType"],
                "sizeBytes": cf["sizeBytes"],
                "status": "DONE",
                "currentFolder": "processed",
                "storagePath": f"processed/{uid}/{cf['filename']}",
                "driveFileId": None,
                "cloudinaryPublicId": pub_id,
                "previewUrl": cf["secureUrl"],
                "pipelineFolders": {},
                "variants": cf["variants"],
                "processingMs": None,
                "createdAt": cf.get("createdAt") or now,
                "updatedAt": now,
            }
            image_repo.save(doc)
            known_cloud_ids.add(pub_id)
            added_cloudinary += 1

        return {
            "syncedFromGoogleDrive": added_drive,
            "syncedFromCloudinary": added_cloudinary,
        }

    def getImage(self, uid: str, image_id: str) -> dict[str, Any]:
        doc = image_repo.get_by_id(image_id)
        if not doc:
            raise NotFoundException(f"Không tìm thấy ảnh với imageId='{image_id}'")
        verifyOwner(doc, uid)
        return doc

    def _normalize_gallery_item(self, raw: dict[str, Any]) -> dict[str, Any]:
        variants = raw.get("variants") if isinstance(raw.get("variants"), dict) else {}
        image_id = raw.get("imageId") or raw.get("id") or ""
        drive_file_id = raw.get("driveFileId") or raw.get("drive_file_id")

        thumbnail = raw.get("thumbnail") or variants.get("thumbnail") or variants.get("thumb")
        medium = raw.get("medium") or variants.get("medium")
        webp = raw.get("webp") or variants.get("webp") or variants.get("full")

        preview_url = (
            raw.get("previewUrl")
            or webp
            or medium
            or thumbnail
            or raw.get("url")
            or (f"/images/preview/{drive_file_id}" if drive_file_id else None)
        )

        return {
            **raw,
            "id": image_id,
            "imageId": image_id,
            "filename": raw.get("filename") or raw.get("originalName") or raw.get("name") or image_id,
            "driveFileId": drive_file_id,
            "thumbnail": thumbnail,
            "medium": medium,
            "webp": webp,
            "previewUrl": preview_url,
            "variants": {
                "thumbnail": thumbnail,
                "medium": medium,
                "webp": webp,
            },
        }

    def listImages(
        self,
        uid: str,
        auto_sync: bool = False,
        root_folder_id: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> dict[str, Any]:
        if auto_sync:
            self.syncExternalImages(uid=uid, root_folder_id=root_folder_id)

        raw_items = image_repo.list_by_owner(uid)
        all_items = [self._normalize_gallery_item(item) for item in raw_items if isinstance(item, dict)]

        start_idx = 0
        if cursor:
            try:
                start_idx = max(0, int(cursor))
            except ValueError:
                start_idx = 0

        paged_items = all_items[start_idx : start_idx + limit]
        next_idx = start_idx + len(paged_items)
        has_more = next_idx < len(all_items)
        next_cursor = str(next_idx) if has_more else None

        return {
            "ownerId": uid,
            "total": len(all_items),
            "items": paged_items,
            "images": paged_items,
            "nextCursor": next_cursor,
            "hasMore": has_more,
        }

    def _extract_drive_file_id(self, doc: dict[str, Any], image_id: str) -> str | None:
        raw_id = doc.get("driveFileId") or doc.get("drive_file_id")
        if isinstance(raw_id, str) and raw_id.strip():
            return raw_id.strip()
        if image_id.startswith("drive_") and len(image_id) > len("drive_"):
            return image_id[len("drive_") :].strip()
        return None

    def _collect_cloudinary_public_ids(self, doc: dict[str, Any], image_id: str) -> list[str]:
        """Lấy public_id từ cả biến thể mới (thumbnail/medium/webp) lẫn biến thể cũ (thumb/medium/full)."""
        ids = extract_three_public_ids(doc, image_id)
        variants = doc.get("variants") if isinstance(doc.get("variants"), dict) else {}

        extra_candidates: list[str] = []
        for key in ("thumbnail", "medium", "webp", "thumb", "full"):
            val = doc.get(key) or variants.get(key)
            if isinstance(val, str) and val.strip():
                extra_candidates.append(_extract_public_id_from_value(val))

        merged: list[str] = []
        for item in [*ids, *extra_candidates]:
            if item and item not in merged:
                merged.append(item)
        return merged or [image_id]

    def delete_image(self, uid: str, image_id: str, db: firestore.Client | None = None) -> None:
        firestore_db = self._resolve_db(db)
        image_ref = firestore_db.collection("images").document(image_id)
        snap = image_ref.get()
        if not snap.exists:
            raise ImageNotFoundError("Image not found")

        doc = snap.to_dict() or {}
        if doc.get("ownerId") != uid:
            raise ForbiddenImageError("Forbidden")

        provider = (doc.get("provider") or "").strip().lower()

        if provider == "cloudinary":
            public_ids = self._collect_cloudinary_public_ids(doc, image_id)
            delete_resources(public_ids=public_ids)

            batch = firestore_db.batch()
            batch.delete(image_ref)

            for pid in public_ids:
                asset_ref = firestore_db.collection("cloudinaryAssets").document(asset_doc_id(pid))
                batch.delete(asset_ref)

            grant_ref = firestore_db.collection("uploadGrants").document(image_id)
            batch.set(
                grant_ref,
                {
                    "status": "DELETED",
                    "deletedAt": datetime.now(timezone.utc).isoformat(),
                },
                merge=True,
            )
            batch.commit()
            return

        if provider in {"google_drive", "drive"}:
            drive_file_id = self._extract_drive_file_id(doc, image_id)
            if not drive_file_id:
                raise AdminUnavailable("Missing Google Drive fileId")

            google_drive_service.delete_file(uid=uid, file_id=drive_file_id)

            batch = firestore_db.batch()
            batch.delete(image_ref)
            grant_ref = firestore_db.collection("uploadGrants").document(image_id)
            if grant_ref.get().exists:
                batch.set(
                    grant_ref,
                    {
                        "status": "DELETED",
                        "deletedAt": datetime.now(timezone.utc).isoformat(),
                    },
                    merge=True,
                )
            batch.commit()
            return

        raise UnsupportedProviderError("Unsupported provider")


image_service = ImageService()