"""Firebase ID token: dung sai lệch đồng hồ (clock skew) và log chẩn đoán khi token bị từ chối.

Bối cảnh (đã đo trên máy dev): đồng hồ máy chạy Backend CHẬM hơn Google ~10 giây vì dịch vụ đồng bộ giờ bị tắt.
Token vừa được Google cấp có `iat` "ở tương lai" so với Backend => firebase-admin (mặc định clock_skew_seconds=0) ném
InvalidIdTokenError "Token used too early" => 401, rồi tự hết sau vài giây (đúng hiện tượng "lúc được lúc không").

Các test dùng verifier THẬT của firebase-admin/google-auth; CHỈ thay nguồn chứng chỉ công khai của Google bằng chứng chỉ
sinh cục bộ. Không gọi mạng, không dùng credential thật, không in token.
"""
import datetime
import logging
import time

import firebase_admin
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from firebase_admin import auth as fb_auth
from firebase_admin import credentials as fb_credentials
from google.auth import crypt
from google.auth import jwt as google_jwt
from google.auth.credentials import AnonymousCredentials
import google.oauth2.id_token as google_id_token
from pydantic import ValidationError

import app.auth as auth_module
from app.config import Settings, settings

REAL_VERIFY = auth_module._verify_id_token
PROJECT = "qa-skew-project"
KID = "qa-skew-kid"
UID = "qa-skew-user"


# ------------------------------------------------------------------ cấu hình
def test_clock_skew_setting_defaults_to_five_seconds():
    assert Settings.model_fields["FIREBASE_CLOCK_SKEW_SECONDS"].default == 5


@pytest.mark.parametrize("value", [-1, 61, 3600])
def test_clock_skew_setting_rejects_values_outside_firebase_range(value):
    with pytest.raises(ValidationError):
        Settings(FIREBASE_CLOCK_SKEW_SECONDS=value, _env_file=None)


@pytest.mark.parametrize("value", [0, 5, 60])
def test_clock_skew_setting_accepts_firebase_range(value):
    assert Settings(FIREBASE_CLOCK_SKEW_SECONDS=value, _env_file=None).FIREBASE_CLOCK_SKEW_SECONDS == value


def test_verify_passes_configured_clock_skew_to_firebase_admin(monkeypatch):
    seen = {}
    monkeypatch.setattr(auth_module, "_verify_id_token", REAL_VERIFY)
    monkeypatch.setattr(auth_module, "_ensure_firebase_app", lambda: None)
    monkeypatch.setattr(settings, "FIREBASE_PROJECT_ID", PROJECT)
    monkeypatch.setattr(settings, "FIREBASE_CLOCK_SKEW_SECONDS", 7)

    def fake_verify(token, **kwargs):
        seen.update(kwargs)
        return {"uid": "u"}

    monkeypatch.setattr(fb_auth, "verify_id_token", fake_verify)
    assert auth_module._verify_id_token("anything") == {"uid": "u"}
    assert seen == {"clock_skew_seconds": 7}


# ------------------------------------------------------------------ verifier THẬT, token ký cục bộ
class _AnonymousCredential(fb_credentials.Base):
    def get_credential(self):
        return AnonymousCredentials()


@pytest.fixture
def local_signer(monkeypatch):
    """Khóa RSA cục bộ + app firebase-admin mặc định với projectId giả; chứng chỉ Google được thay bằng chứng chỉ cục bộ."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "qa-skew")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(1)
        .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    pem = cert.public_bytes(serialization.Encoding.PEM).decode()
    monkeypatch.setattr(google_id_token, "_fetch_certs", lambda request, url: {KID: pem})
    private_pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    signer = crypt.RSASigner.from_string(private_pem, key_id=KID)

    assert firebase_admin._DEFAULT_APP_NAME not in firebase_admin._apps, "test cần app mặc định trống"
    app = firebase_admin.initialize_app(_AnonymousCredential(), {"projectId": PROJECT})
    monkeypatch.setattr(auth_module, "_verify_id_token", REAL_VERIFY)
    monkeypatch.setattr(settings, "FIREBASE_PROJECT_ID", PROJECT)
    try:
        def make(iat_offset=0, **overrides):
            iat = int(time.time()) + iat_offset
            claims = {"iss": f"https://securetoken.google.com/{PROJECT}", "aud": PROJECT, "sub": UID, "user_id": UID,
                      "iat": iat, "auth_time": iat, "exp": iat + 3600}
            claims.update(overrides)
            return google_jwt.encode(signer, claims).decode()

        yield make
    finally:
        firebase_admin.delete_app(app)


def gallery(client, token):
    return client.get("/images?limit=20", headers={"Authorization": f"Bearer {token}"})


def test_token_issued_by_a_clock_a_few_seconds_ahead_is_accepted(client, local_signer, monkeypatch):
    monkeypatch.setattr(settings, "FIREBASE_CLOCK_SKEW_SECONDS", 5)
    res = gallery(client, local_signer(iat_offset=3))
    assert res.status_code == 200, res.text


def test_without_tolerance_the_same_token_is_rejected_as_used_too_early(client, local_signer, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG, logger="app.auth")
    monkeypatch.setattr(settings, "FIREBASE_CLOCK_SKEW_SECONDS", 0)
    token = local_signer(iat_offset=3)
    res = gallery(client, token)
    assert res.status_code == 401 and res.json() == {"detail": "Missing token"}
    assert "token_used_too_early" in caplog.text
    assert token not in caplog.text and token.split(".")[1] not in caplog.text


def test_large_skew_is_still_rejected_tolerance_does_not_hide_a_broken_clock(client, local_signer, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG, logger="app.auth")
    monkeypatch.setattr(settings, "FIREBASE_CLOCK_SKEW_SECONDS", 5)
    res = gallery(client, local_signer(iat_offset=10))
    assert res.status_code == 401
    assert "token_used_too_early" in caplog.text
    # Log cho biết token "sớm" bao nhiêu giây so với đồng hồ server => chỉ ra đồng hồ lệch (không cần đọc token).
    assert "iat_minus_server_s=+10" in caplog.text or "iat_minus_server_s=+9" in caplog.text or "iat_minus_server_s=+11" in caplog.text


def test_expired_token_is_rejected_with_reason(client, local_signer, caplog):
    caplog.set_level(logging.DEBUG, logger="app.auth")
    res = gallery(client, local_signer(iat_offset=-7200))
    assert res.status_code == 401
    assert "token_expired" in caplog.text


def test_token_for_another_project_is_rejected_with_reason(client, local_signer, caplog):
    caplog.set_level(logging.DEBUG, logger="app.auth")
    res = gallery(client, local_signer(aud="some-other-project"))
    assert res.status_code == 401
    assert "incorrect_audience" in caplog.text
    assert "some-other-project" not in caplog.text  # không chép nguyên thông điệp ngoại lệ


def test_garbage_token_is_rejected_with_reason_and_never_logged(client, local_signer, caplog):
    caplog.set_level(logging.DEBUG, logger="app.auth")
    res = gallery(client, "not-a-jwt-SECRETMARK")
    assert res.status_code == 401
    assert "malformed_token" in caplog.text
    assert "SECRETMARK" not in caplog.text


def test_valid_token_still_returns_the_callers_gallery(client, local_signer):
    res = gallery(client, local_signer())
    assert res.status_code == 200
    assert res.json()["items"] == []
