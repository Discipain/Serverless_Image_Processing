"""DELETE /images/{imageId} (CONTRACT mục 7) và GET /admin/stats (CONTRACT mục 8).

Port các ý kiểm thử của tests/test_delete_image.py (Duy) sang kiến trúc signed (grant + cloudinaryAssets + Admin API giả), bổ sung các ca an toàn:
không coi asset là đã xóa khi Cloudinary không xác nhận, không xóa asset của ảnh khác, Drive => 400, ghi một WriteBatch, CORS cho DELETE.
Admin API là GIẢ, không mạng ra ngoài, key/secret GIẢ.
"""
import copy
from datetime import datetime, timedelta, timezone

import pytest
from fakes import FakeFirestore
from helpers import bearer

from app.repositories.image_repository import FirestoreImageStore, image_repo
from app.services.cloudinary_admin import AdminRateLimited, AdminUnavailable, HttpCloudinaryAdminClient
from app.services.cloudinary_confirm import asset_key
from app.services.image_delete import image_delete_service
from app.services.admin_stats import admin_stats_service

# Dùng lại môi trường signed đã kiểm chứng (authorize -> upload giả -> confirm) của test_signed_confirm.
from test_signed_confirm import IMAGE_ID, IMAGE_ID_2, VARIANTS, authorize_body, env, loopback_only  # noqa: F401

DELETE_UNAVAILABLE = {"detail": "Delete unavailable"}


class DeletingAdmin:
    """Thêm `delete_resources` cho FakeAdmin: mặc định xóa thật trong kho giả; có thể ép lỗi/thiếu/trạng thái lạ."""

    def __init__(self, admin) -> None:
        self.admin = admin
        self.calls: list[list[str]] = []
        self.raises: Exception | None = None
        self.response: dict | None = None

    def __call__(self, public_ids, *, timeout):
        self.calls.append(list(public_ids))
        if self.raises is not None:
            raise self.raises
        if self.response is not None:
            return copy.deepcopy(self.response)
        result = {}
        for pid in public_ids:
            result[pid] = "deleted" if self.admin.resources.pop(pid, None) is not None else "not_found"
        return result


@pytest.fixture
def denv(env, monkeypatch):
    deleter = DeletingAdmin(env.admin)
    env.admin.delete_resources = deleter
    monkeypatch.setattr(image_delete_service, "_admin_factory", lambda cfg: env.admin)
    env.deleter = deleter
    return env


def done_image(denv, uid="user_A", image_id=IMAGE_ID):
    auth, body = denv.ready(uid, image_id)
    res = denv.confirm(body, uid=uid)
    assert res.status_code == 200, res.text
    return auth


def public_ids(auth):
    return [auth["uploads"][v]["fields"]["public_id"] for v in VARIANTS]


def delete(denv, image_id=IMAGE_ID, uid="user_A"):
    return denv.client.delete(f"/images/{image_id}", headers=bearer(uid))


# ======================================================================= DELETE: luồng chính
def test_owner_delete_returns_204_removes_doc_assets_and_marks_grant_deleted(denv, fresh_store):
    auth = done_image(denv)
    ids = public_ids(auth)
    res = delete(denv)
    assert res.status_code == 204 and res.content == b""
    assert denv.deleter.calls == [ids]  # đúng 3 public_id, MỘT lời gọi Admin API
    assert IMAGE_ID not in fresh_store._docs
    assert all(asset_key(pid) not in fresh_store._assets for pid in ids)
    assert fresh_store._grants[IMAGE_ID]["status"] == "DELETED"  # grant giữ lại để imageId không dùng lại được
    assert denv.client.get(f"/images/{IMAGE_ID}", headers=bearer("user_A")).status_code == 404
    assert denv.client.get("/images", headers=bearer("user_A")).json()["items"] == []


def test_reconfirm_and_reauthorize_after_delete_are_409(denv):
    auth = done_image(denv)
    body = denv.confirm_body(auth)
    assert delete(denv).status_code == 204
    again = denv.confirm(body)
    assert again.status_code == 409 and again.json() == {"detail": "Upload grant is not active"}
    reauth = denv.client.post("/images/cloudinary/authorize", headers=bearer("user_A"), json=authorize_body(IMAGE_ID))
    assert reauth.status_code == 409


def test_delete_twice_returns_404(denv):
    done_image(denv)
    assert delete(denv).status_code == 204
    second = delete(denv)
    assert second.status_code == 404 and second.json() == {"detail": "Image not found"}


def test_assets_already_gone_on_cloudinary_count_as_deleted(denv, fresh_store):
    auth = done_image(denv)
    for pid in public_ids(auth):
        denv.admin.resources.pop(pid)
    res = delete(denv)
    assert res.status_code == 204 and IMAGE_ID not in fresh_store._docs


# ======================================================================= DELETE: quyền / lỗi người dùng
def test_non_owner_delete_returns_403_without_touching_anything(denv, fresh_store):
    done_image(denv)
    before = copy.deepcopy((fresh_store._docs, fresh_store._assets, fresh_store._grants))
    res = delete(denv, uid="user_B")
    assert res.status_code == 403 and res.json() == {"detail": "Forbidden"} and "user_A" not in res.text
    assert denv.deleter.calls == [] and (fresh_store._docs, fresh_store._assets, fresh_store._grants) == before


def test_missing_token_returns_401_before_anything(denv):
    done_image(denv)
    res = denv.client.delete(f"/images/{IMAGE_ID}")
    assert res.status_code == 401 and res.json() == {"detail": "Missing token"} and denv.deleter.calls == []


def test_nonexistent_image_returns_404(denv):
    res = delete(denv, image_id=IMAGE_ID_2)
    assert res.status_code == 404 and res.json() == {"detail": "Image not found"} and denv.deleter.calls == []


def test_drive_image_returns_400_unsupported_provider_and_never_calls_cloudinary(denv, fresh_store):
    fresh_store.save({"imageId": "drive-1", "ownerId": "user_A", "provider": "google_drive", "status": "DONE", "driveFileId": "f1"})
    res = delete(denv, image_id="drive-1")
    assert res.status_code == 400 and res.json() == {"detail": "Unsupported provider"}
    assert denv.deleter.calls == [] and "drive-1" in fresh_store._docs


# ======================================================================= DELETE: Cloudinary lỗi => doc Firestore giữ nguyên
@pytest.mark.parametrize("error", [AdminUnavailable("x"), AdminRateLimited(30)])
def test_cloudinary_failure_returns_503_and_preserves_everything(denv, fresh_store, error):
    done_image(denv)
    before = copy.deepcopy((fresh_store._docs, fresh_store._assets, fresh_store._grants))
    denv.deleter.raises = error
    res = delete(denv)
    assert res.status_code == 503 and res.json() == DELETE_UNAVAILABLE
    assert (fresh_store._docs, fresh_store._assets, fresh_store._grants) == before


def test_missing_asset_status_in_cloudinary_response_is_never_assumed_deleted(denv, fresh_store):
    auth = done_image(denv)
    ids = public_ids(auth)
    denv.deleter.response = {ids[0]: "deleted", ids[1]: "deleted"}  # thiếu biến thể thứ ba
    res = delete(denv)
    assert res.status_code == 503 and res.json() == DELETE_UNAVAILABLE and IMAGE_ID in fresh_store._docs


def test_unexpected_asset_status_is_503(denv, fresh_store):
    auth = done_image(denv)
    denv.deleter.response = {pid: "deleted" for pid in public_ids(auth)} | {public_ids(auth)[2]: "error"}
    res = delete(denv)
    assert res.status_code == 503 and IMAGE_ID in fresh_store._docs


# ======================================================================= DELETE: chọn public_id đáng tin
def test_legacy_doc_without_public_ids_derives_them_from_secure_urls(denv, fresh_store):
    auth = done_image(denv)
    ids = public_ids(auth)
    doc = fresh_store._docs[IMAGE_ID]
    doc.pop("publicIds")
    assert delete(denv).status_code == 204 and denv.deleter.calls == [ids]


def test_public_ids_pointing_to_another_image_are_rejected_and_nothing_is_deleted(denv, fresh_store):
    other = done_image(denv, image_id=IMAGE_ID_2)
    done_image(denv)
    tampered = {v: other["uploads"][v]["fields"]["public_id"] for v in VARIANTS}
    fresh_store._docs[IMAGE_ID]["publicIds"] = tampered
    fresh_store._docs[IMAGE_ID]["variants"] = {v: f"https://res.cloudinary.com/test-cloud/image/upload/v1/{tampered[v]}.webp" for v in VARIANTS}
    res = delete(denv)
    assert res.status_code == 503 and denv.deleter.calls == []  # không bao giờ xóa asset của ảnh khác
    assert IMAGE_ID in fresh_store._docs and IMAGE_ID_2 in fresh_store._docs


def test_delete_is_unavailable_when_signed_config_is_missing(denv, fresh_store, monkeypatch):
    from app.config import settings

    done_image(denv)
    monkeypatch.setattr(settings, "CLOUDINARY_API_SECRET", "")
    res = delete(denv)
    assert res.status_code == 503 and res.json() == DELETE_UNAVAILABLE and IMAGE_ID in fresh_store._docs


# ======================================================================= DELETE: Firestore một WriteBatch
def test_firestore_store_deletes_image_assets_and_marks_grant_in_one_batch():
    db = FakeFirestore()
    db.collections["uploadGrants"] = {}  # fake chỉ mở sẵn images/cloudinaryAssets; khai báo tường minh collection grant
    store = FirestoreImageStore(client_factory=lambda: db)
    db.collections["images"]["img-1"] = {"imageId": "img-1", "ownerId": "u"}
    for key in ("k1", "k2", "k3"):
        db.collections["cloudinaryAssets"][key] = {"imageId": "img-1"}
    db.collections["uploadGrants"]["img-1"] = {"status": "CONFIRMED", "ownerId": "u"}
    commits = db.batch_commits
    assert store.delete_image_with_assets("img-1", ["k1", "k2", "k3"], {"status": "DELETED"}) is True
    assert db.batch_commits == commits + 1
    assert "img-1" not in db.collections["images"] and not any(k in db.collections["cloudinaryAssets"] for k in ("k1", "k2", "k3"))
    assert db.collections["uploadGrants"]["img-1"]["status"] == "DELETED" and db.collections["uploadGrants"]["img-1"]["ownerId"] == "u"


# ======================================================================= Admin API thật: DELETE resources
class _Resp:
    def __init__(self, status, body: bytes) -> None:
        self.status, self.headers, self._body = status, {}, body

    def read1(self, n):
        chunk, self._body = self._body[:n], self._body[n:]
        return chunk

    def close(self):
        pass

    def release_conn(self):
        pass


class _Pool:
    def __init__(self, status, body) -> None:
        self.status, self.body, self.calls = status, body, []

    def request(self, method, url, **kw):
        self.calls.append((method, url, kw.get("headers", {})))
        return _Resp(self.status, self.body)


def test_http_admin_delete_sends_one_delete_with_all_public_ids_and_parses_statuses():
    pool = _Pool(200, b'{"deleted": {"a/1": "deleted", "a/2": "not_found", "a/3": "deleted"}}')
    client = HttpCloudinaryAdminClient("cloud", "key", "secret", pool=pool)
    assert client.delete_resources(["a/1", "a/2", "a/3"], timeout=5.0) == {"a/1": "deleted", "a/2": "not_found", "a/3": "deleted"}
    method, url, headers = pool.calls[0]
    assert method == "DELETE" and "/v1_1/cloud/resources/image/upload?" in url and url.count("public_ids%5B%5D=") == 3
    assert "authorization" in {k.lower() for k in headers} and "secret" not in url


@pytest.mark.parametrize("status, body", [(200, b'{"deleted": {"a/1": "deleted"}}'), (200, b"not json"), (500, b"{}"), (200, b'{"deleted": []}')])
def test_http_admin_delete_never_reports_success_without_explicit_confirmation(status, body):
    client = HttpCloudinaryAdminClient("cloud", "key", "secret", pool=_Pool(status, body))
    with pytest.raises(AdminUnavailable):
        client.delete_resources(["a/1", "a/2"], timeout=5.0)


def test_cors_allows_delete_preflight_from_frontend(client):
    res = client.options(
        f"/images/{IMAGE_ID}",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "DELETE", "Access-Control-Request-Headers": "authorization"},
    )
    assert res.status_code == 200 and "DELETE" in res.headers.get("access-control-allow-methods", "")


# ======================================================================= GET /admin/stats
NOW = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def admin_auth(monkeypatch):
    def fake_verify(id_token: str) -> dict:
        if id_token.startswith("token-"):
            uid = id_token[len("token-"):]
            claims = {"uid": uid, "sub": uid}
            if uid.startswith("admin"):
                claims["admin"] = True
            if uid.startswith("fakeadmin"):
                claims["admin"] = "true"  # chuỗi, không phải boolean => KHÔNG phải admin
            return claims
        raise ValueError("bad")

    monkeypatch.setattr("app.auth._verify_id_token", fake_verify)
    monkeypatch.setattr(admin_stats_service, "_clock", lambda: NOW)
    monkeypatch.setattr(admin_stats_service, "_monotonic", lambda: 1000.0)
    admin_stats_service.clear_cache()
    yield
    admin_stats_service.clear_cache()


def seed(store, image_id, *, hours_ago, status="DONE", ms=None, original=None, processed=None, owner="user_A"):
    doc = {"imageId": image_id, "ownerId": owner, "status": status, "createdAt": NOW - timedelta(hours=hours_ago), "provider": "cloudinary"}
    if ms is not None:
        doc["processingMs"] = ms
    if original is not None:
        doc["original"] = {"size": original, "width": 10, "height": 10}
    if processed is not None:
        doc["processedSize"] = processed
    store.save(doc)


def stats(client, uid="admin_1", window="24h"):
    return client.get(f"/admin/stats?window={window}", headers=bearer(uid))


def test_admin_stats_requires_token_and_boolean_admin_claim(client, admin_auth):
    assert client.get("/admin/stats").status_code == 401
    assert stats(client, uid="user_A").status_code == 403 and stats(client, uid="user_A").json() == {"detail": "Forbidden"}
    assert stats(client, uid="fakeadmin_1").status_code == 403
    assert stats(client).status_code == 200


def test_admin_stats_counts_only_last_24h_all_owners_with_exact_schema(client, fresh_store, admin_auth):
    seed(fresh_store, "a", hours_ago=1, ms=1000, original=1000, processed=200)
    seed(fresh_store, "b", hours_ago=2, ms=3000, original=3000, processed=600, owner="user_B")
    seed(fresh_store, "c", hours_ago=3, status="FAILED")
    seed(fresh_store, "old", hours_ago=25, ms=99999, original=10, processed=1)
    body = stats(client).json()
    assert set(body) == {"byStatus", "total", "avgProcessingMs", "p95ProcessingMs", "savedPercent", "window"}
    assert body["byStatus"] == {"DONE": 2, "FAILED": 1} and body["total"] == 3 and body["window"] == "24h"
    assert body["avgProcessingMs"] == 2000 and body["p95ProcessingMs"] == 3000
    assert body["savedPercent"] == 80.0  # 1 - (200+600)/(1000+3000), theo dung lượng (không lấy trung bình từng ảnh)


def test_admin_stats_empty_window_has_nulls_not_fake_numbers(client, admin_auth):
    body = stats(client).json()
    assert body == {"byStatus": {}, "total": 0, "avgProcessingMs": None, "p95ProcessingMs": None, "savedPercent": None, "window": "24h"}


def test_admin_stats_rejects_other_windows(client, admin_auth):
    res = stats(client, window="7d")
    assert res.status_code == 400


def test_admin_stats_is_cached_for_five_minutes(client, fresh_store, admin_auth, monkeypatch):
    seed(fresh_store, "a", hours_ago=1, ms=1000)
    assert stats(client).json()["total"] == 1
    seed(fresh_store, "b", hours_ago=1, ms=1000)
    assert stats(client).json()["total"] == 1  # còn trong cache
    monkeypatch.setattr(admin_stats_service, "_monotonic", lambda: 1000.0 + 301)
    assert stats(client).json()["total"] == 2
