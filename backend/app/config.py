from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BASE_DIR / ".env"


class Settings(BaseSettings):
    # App & Security
    APP_NAME: str = Field(default="Image Backend Core")
    SECRET_KEY: str = Field(default="")

    # Google OAuth & Drive
    GOOGLE_CLIENT_SECRETS_FILE: str = Field(default="credentials/client_secret.json")
    GOOGLE_REDIRECT_URI: str = Field(default="http://localhost:8000/oauth/callback")
    FRONTEND_URL: str = Field(default="http://localhost:3000")

    # Firebase Project Config
    FIREBASE_PROJECT_ID: str = Field(default="FIREBASE_PROJECT_ID")
    FIREBASE_STORAGE_BUCKET: str = Field(default="FIREBASE_STORAGE_BUCKET")
    FIREBASE_CREDENTIALS_FILE: str = Field(default="credentials/firebase-adminsdk.json")

    # Cloudinary Config
    CLOUDINARY_CLOUD_NAME: str = Field(default="CLOUDINARY_CLOUD_NAME")
    CLOUDINARY_UPLOAD_PRESET: str = Field(default="CLOUDINARY_UPLOAD_PRESET")
    CLOUDINARY_API_KEY: str = Field(default="CLOUDINARY_API_KEY")
    CLOUDINARY_API_SECRET: str = Field(default="CLOUDINARY_API_SECRET")

    # Google OAuth Scopes & Upload Limits
    GOOGLE_SCOPES: list[str] = Field(
        default=[
            "openid",
            "https://www.googleapis.com/auth/userinfo.email",
            "https://www.googleapis.com/auth/userinfo.profile",
            "https://www.googleapis.com/auth/drive.file",
        ]
    )

    MAX_FILE_SIZE_BYTES: int = Field(default=10 * 1024 * 1024)  # 10MB
    ALLOWED_MIME_TYPES: set[str] = Field(default={"image/jpeg", "image/png", "image/webp"})
    ALLOWED_EXTENSIONS: set[str] = Field(default={".jpg", ".jpeg", ".png", ".webp"})

    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )


settings = Settings()