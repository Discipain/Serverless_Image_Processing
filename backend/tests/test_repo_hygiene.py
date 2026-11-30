"""Ngăn credentials (service account, OAuth client secret/token, private key, .env) bị commit vào repo.

Chỉ đọc: dùng `git check-ignore --no-index` (so luật .gitignore, file không cần tồn tại) và `git ls-files`. Không gọi mạng.
Bỏ qua (skip) nếu không chạy trong git checkout.
"""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]

pytestmark = pytest.mark.skipif(
    shutil.which("git") is None or not (REPO_ROOT / ".git").exists(), reason="cần git checkout"
)

MUST_IGNORE = [
    ".env", ".env.local", "backend/.env", "backend/.env.production",
    "backend/credentials/firebase-adminsdk.json", "backend/credentials/client_secret.json", "credentials/x.json",
    "image-processing-project-firebase-adminsdk-abc12.json", "my-service-account.json", "serviceAccountKey.json",
    "client_secret_123.apps.googleusercontent.com.json", "backend/data/oauth_tokens.json", "oauth_tokens.json",
    "pkce_verifiers.json", "server.pem", "private.key", "cert.p12",
]


def _git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=REPO_ROOT, capture_output=True, text=True, check=False)


@pytest.mark.parametrize("path", MUST_IGNORE)
def test_gitignore_blocks_credentials(path):
    assert _git("check-ignore", "-q", "--no-index", path).returncode == 0, f".gitignore không chặn {path}"


def test_env_example_is_not_ignored():
    assert _git("check-ignore", "-q", "--no-index", "backend/.env.example").returncode != 0


_BAD_NAME = re.compile(
    r"(^|/)(\.env(\.(?!example$)[^/]*)?|[^/]*adminsdk[^/]*\.json|[^/]*service-?account[^/]*\.json|client_secret[^/]*\.json"
    r"|[^/]*oauth_tokens[^/]*\.json|[^/]*pkce_verifiers[^/]*\.json|[^/]*\.(pem|key|p12|pfx))$|(^|/)credentials/",
    re.IGNORECASE,
)
# Ghép chuỗi để chính file này không tự khớp.
_MARKERS = {
    "private key PEM": re.compile("-----BEGIN " + "(RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    "service account private_key": re.compile('"private' + r'_key"\s*:\s*"-----BEGIN'),
    "OAuth refresh token": re.compile('"refresh' + r'_token"\s*:\s*"[^"]{20,}"'),
    "OAuth client secret": re.compile('"client' + r'_secret"\s*:\s*"[^"]{10,}"'),
    "Cloudinary URL có secret": re.compile(r"cloudinary://\d+:" + r"[A-Za-z0-9_-]{10,}@"),
}


def _tracked() -> list[str]:
    out = _git("ls-files", "-z")
    assert out.returncode == 0
    return [f for f in out.stdout.split("\0") if f]


def test_no_credential_files_tracked():
    bad = [f for f in _tracked() if _BAD_NAME.search(f)]
    assert bad == []


def test_no_secret_material_in_tracked_files():
    hits = []
    for f in _tracked():
        p = REPO_ROOT / f
        if not p.is_file() or p.stat().st_size > 2_000_000 or p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".zip"}:
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        hits += [f"{f}: {label}" for label, rx in _MARKERS.items() if rx.search(text)]
    assert hits == []
