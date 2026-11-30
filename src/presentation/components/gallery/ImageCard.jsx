import { useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { IMAGE_STATUS } from '../../../domain/constants/imageStatus';
import { formatBytes, formatDateTime } from '../../utils/format';
import { StatusBadge } from './StatusBadge';
import { localPreviewUrl, safePreviewUrl, shouldShowPreview, toCardModel } from './galleryCardModel';
import { Icon } from '../common/Icon';
import { imageDetailPath, editorPath } from '../../constants/routes';

// Màu nền placeholder cố định theo imageId (MOCK chưa có ảnh thật để hiển thị).
// Nhân với "góc vàng" (~137.5°) để hai id gần giống nhau vẫn ra màu khác xa nhau.
function placeholderHue(imageId) {
  let hash = 0;
  for (const ch of imageId) hash = (hash * 31 + ch.charCodeAt(0)) % 100003;
  return Math.round((hash * 137.508) % 360);
}

const PROVIDER_NOTE = { google_drive: 'Ảnh từ Google Drive (chưa có bản xem trước)' };

// Ảnh dữ liệu THẬT: <img> chỉ nhận URL https đã được xác thực; lỗi tải => placeholder. Không có nhãn MOCK.
function RealThumb({ model, mediumUrl }) {
  const [failedUrl, setFailedUrl] = useState(null);
  if (shouldShowPreview(model.previewUrl, failedUrl)) {
    // Thẻ hiển thị ~260-400px: cho trình duyệt chọn thumbnail (200w) hoặc medium (800w). Không bao giờ tải bản full.
    const srcSet = mediumUrl && mediumUrl !== model.previewUrl ? `${model.previewUrl} 200w, ${mediumUrl} 800w` : undefined;
    return (
      <img
        className="image-card__img"
        src={model.previewUrl}
        srcSet={srcSet}
        sizes={srcSet ? '(min-width: 1600px) 25vw, (min-width: 1024px) 33vw, 50vw' : undefined}
        alt={model.name}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(model.previewUrl)}
      />
    );
  }
  const note = PROVIDER_NOTE[model.provider] ?? (failedUrl ? 'Không tải được ảnh xem trước' : 'Chưa có ảnh xem trước');
  return (
    <div className="image-card__thumb image-card__thumb--placeholder" role="img" aria-label={`${note}: ${model.name}`}>
      <span className="image-card__placeholder-icon" aria-hidden="true">
        <Icon name="image" size={28} />
      </span>
      <span className="image-card__placeholder-text">{note}</span>
    </div>
  );
}

function MockThumb({ model }) {
  return (
    <div
      className="image-card__thumb"
      role="img"
      aria-label={`Ảnh minh họa MOCK cho ${model.name}`}
      style={{ '--thumb-hue': placeholderHue(model.imageId) }}
    >
      <span className="image-card__thumb-label">MOCK</span>
    </div>
  );
}

/**
 * `image`: model MOCK cũ (có originalPath) hoặc GalleryImage từ Backend.
 * `onDelete` (tùy chọn, chỉ Gallery REAL truyền): có thì hiện nút Xóa; `deleting` vô hiệu hóa nút; `deleteError` = { message, retryable }.
 * `tools` (tùy chọn): { canOpen(image), onDownload(image), busyId, error } — nút Chỉnh sửa / Tải xuống cho ảnh có bản lưu trữ.
 */
export function ImageCard({ image, onDelete = null, deleting = false, deleteError = null, tools = null }) {
  const model = toCardModel(image);
  const detailPath = imageDetailPath(model.imageId);
  // Ngoài Router (vd render độc lập) thì không có link chi tiết thay vì lỗi.
  const linked = useInRouterContext();
  let thumb;
  if (!model.isMock) {
    thumb = <RealThumb model={model} mediumUrl={safePreviewUrl(image?.variants?.medium)} />;
  } else if (model.previewUrl) {
    // Ảnh MOCK tải lên trong phiên: hiển thị blob đã nén thật (object URL cục bộ), vẫn gắn nhãn MOCK.
    thumb = (
      <>
        <RealThumb model={model} mediumUrl={localPreviewUrl(image, 'medium')} />
        <span className="image-card__thumb-label image-card__mock-tag">MOCK</span>
      </>
    );
  } else {
    thumb = <MockThumb model={model} />;
  }

  return (
    <article className="image-card">
      {linked ? (
        <Link to={detailPath} className="image-card__media" tabIndex={-1} aria-hidden="true">
          {thumb}
        </Link>
      ) : (
        <div className="image-card__media">{thumb}</div>
      )}

      <div className="image-card__body">
        <div className="image-card__row">
          <h3 className="image-card__name" title={model.name}>
            {linked ? <Link to={detailPath}>{model.name}</Link> : model.name}
          </h3>
          <StatusBadge status={model.status} />
        </div>

        <dl className="image-card__meta">
          {model.showOriginalSize && (
            <div>
              <dt>Dung lượng gốc</dt>
              <dd>{formatBytes(model.originalSize)}</dd>
            </div>
          )}
          {model.savedText && (
            <div>
              <dt>Tiết kiệm</dt>
              <dd>{model.savedText}</dd>
            </div>
          )}
          {model.showCreatedAt && (
            <div>
              <dt>Tạo lúc</dt>
              <dd>
                {formatDateTime(model.createdAt)}
                {model.createdAtEstimated ? ' (ước lượng)' : ''}
              </dd>
            </div>
          )}
        </dl>

        {model.status === IMAGE_STATUS.FAILED && model.errorReason && (
          <p className="image-card__error">Lý do: {model.errorReason}</p>
        )}

        <div className="image-card__actions">
          {linked && (
            <Link to={detailPath} className="btn btn--ghost btn--sm" aria-label={`Xem chi tiết ảnh ${model.name}`}>
              Xem chi tiết
            </Link>
          )}
          {linked && tools?.canOpen(image) && (
            <>
              <Link to={editorPath(model.imageId)} className="btn btn--ghost btn--sm" aria-label={`Chỉnh sửa ảnh ${model.name}`}>
                Chỉnh sửa
              </Link>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => tools.onDownload(image)}
                disabled={tools.busyId !== null}
                aria-busy={tools.busyId === model.imageId ? 'true' : undefined}
                aria-label={`Tải xuống ảnh ${model.name}`}
              >
                {tools.busyId === model.imageId ? 'Đang tải…' : 'Tải xuống'}
              </button>
              {tools.error?.imageId === model.imageId && (
                <p className="image-card__error" role="alert">
                  {tools.error.message}
                </p>
              )}
            </>
          )}
          {onDelete && (
            <>
            {deleteError && (
              <p className="image-card__error" role="alert">
                {deleteError.message}
              </p>
            )}
            <button
              type="button"
              className="btn btn--danger btn--sm"
              onClick={() => onDelete({ imageId: model.imageId, name: model.name })}
              disabled={deleting}
              aria-busy={deleting ? 'true' : undefined}
              aria-label={`${deleting ? 'Đang xóa' : 'Xóa'} ảnh ${model.name}`}
            >
              {deleting ? 'Đang xóa…' : deleteError?.retryable ? 'Thử xóa lại' : 'Xóa'}
            </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
