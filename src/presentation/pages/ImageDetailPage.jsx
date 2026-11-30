import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { useGalleryServices } from '../hooks/useGalleryServices';
import { useImageDetail } from '../hooks/useImageDetail';
import { useImageDelete } from '../hooks/useImageDelete';
import { useImageList } from '../hooks/useImageList';
import { ROUTES, editorPath } from '../constants/routes';
import { useSavedImageDownload } from '../hooks/useSavedImageDownload';
import { ERROR_CODE } from '../../application/errors';
import { MOCK_SCENARIOS, deleteImage as deleteMockImage } from '../../services/mock/mockImageService';
import { formatBytes, formatDateTime } from '../utils/format';
import { localPreviewUrl, safePreviewUrl, toCardModel } from '../components/gallery/galleryCardModel';
import { StatusBadge } from '../components/gallery/StatusBadge';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorState } from '../components/common/ErrorState';
import { LoadingState } from '../components/common/LoadingState';
import { MockBadge } from '../components/common/MockBadge';
import { Icon } from '../components/common/Icon';

const VARIANTS = [
  { key: 'thumbnail', label: 'Thumbnail', hint: '≤200px' },
  { key: 'medium', label: 'Medium', hint: '≤800px' },
  { key: 'webp', label: 'Full WebP', hint: 'kích thước gốc' },
];
const PROVIDER_LABEL = { cloudinary: 'Cloudinary', google_drive: 'Google Drive' };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Gộp model hiển thị chung (toCardModel) với các trường chỉ trang chi tiết cần. Thiếu dữ liệu => null => hiển thị "—".
function toDetailModel(image) {
  const card = toCardModel(image);
  const variants = {};
  // REAL: URL https từ Backend. MOCK tải lên trong phiên: object URL cục bộ của blob đã nén (không phải cloud).
  for (const { key } of VARIANTS) variants[key] = safePreviewUrl(image?.variants?.[key]) ?? localPreviewUrl(image, key);
  return {
    ...card,
    variants,
    processedSize: num(image.processedSize),
    processingMs: num(image.processingMs),
    width: num(image.width) ?? num(image.originalWidth),
    height: num(image.height) ?? num(image.originalHeight),
    updatedAt: image.updatedAt instanceof Date ? image.updatedAt : null,
  };
}

function BackLink() {
  return (
    <Link to={ROUTES.gallery} className="back-link">
      <Icon name="arrowLeft" size={16} />
      Thư viện ảnh
    </Link>
  );
}

export function ImageDetailPage() {
  const services = useGalleryServices();
  const { imageId } = useParams();
  if (services.mode === 'invalid') {
    return (
      <section aria-labelledby="detail-title">
        <BackLink />
        <h1 id="detail-title" className="sr-only">Chi tiết ảnh</h1>
        <ErrorState title="Cấu hình Gallery REAL không hợp lệ" error={services.configError} />
      </section>
    );
  }
  if (services.mode === 'real') return <RealDetailKeyed services={services} imageId={imageId} />;
  return <MockImageDetail imageId={imageId} />;
}

// key theo (uid, imageId): đổi tài khoản/ảnh => instance mới; request xóa, hộp thoại và điều hướng của phiên cũ không lọt sang.
function RealDetailKeyed({ services, imageId }) {
  const { user } = useAuth();
  return <RealImageDetail key={`${user?.uid ?? ''}|${imageId}`} services={services} imageId={imageId} />;
}

function RealImageDetail({ services, imageId }) {
  const { user, isMock: authIsMock } = useAuth();
  const navigate = useNavigate();
  const ownerId = authIsMock ? null : (user?.uid ?? null);
  const detail = useImageDetail({ getImage: services.getImage ?? null, imageId, ownerId });
  // Xóa xong (204/404) => về thư viện. Cùng controller xóa với Gallery (xác nhận, single-flight, lỗi rõ ràng).
  const onRemoved = useCallback(() => navigate(ROUTES.gallery, { replace: true }), [navigate]);
  const deletion = useImageDelete({ deleteImage: ownerId ? (services.deleteImage ?? null) : null, onRemoved });

  if (authIsMock) {
    return (
      <section>
        <BackLink />
        <ErrorState
          title="Cấu hình Gallery REAL không hợp lệ"
          error={{ message: 'Gallery REAL cần đăng nhập Firebase thật; phiên hiện tại là đăng nhập MOCK nên không tải dữ liệu.' }}
        />
      </section>
    );
  }
  if (typeof services.getImage !== 'function') {
    return (
      <section>
        <BackLink />
        <ErrorState title="Chưa hỗ trợ xem chi tiết" error={{ message: 'GalleryServices hiện tại không cung cấp getImage.' }} />
      </section>
    );
  }
  if (detail.loading) {
    return (
      <section>
        <BackLink />
        <LoadingState message="Đang tải chi tiết ảnh…" />
      </section>
    );
  }
  if (detail.error) {
    const notFound = detail.error.code === ERROR_CODE.NOT_FOUND;
    return (
      <section>
        <BackLink />
        {notFound ? (
          <EmptyState title="Không tìm thấy ảnh" description="Ảnh không tồn tại hoặc đã bị xóa.">
            <Link to={ROUTES.gallery} className="btn btn--primary">
              Về thư viện ảnh
            </Link>
          </EmptyState>
        ) : (
          <ErrorState
            title={detail.error.code === ERROR_CODE.FORBIDDEN ? 'Không có quyền xem ảnh này' : 'Không tải được chi tiết ảnh'}
            error={detail.error}
            onRetry={detail.reload}
          />
        )}
      </section>
    );
  }
  if (!detail.image) return null;

  const model = toDetailModel(detail.image);
  const canDelete = deletion.enabled === true;
  const deleting = deletion.deletingIds.includes(model.imageId);
  const deleteError = deletion.errors[model.imageId] ?? null;
  return (
    <>
      <DetailView
        model={model}
        image={detail.image}
        actions={
          canDelete && (
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => deletion.requestDelete({ imageId: model.imageId, name: model.name })}
              disabled={deleting}
              aria-busy={deleting ? 'true' : undefined}
            >
              <Icon name="trash" size={18} />
              {deleting ? 'Đang xóa…' : deleteError?.retryable ? 'Thử xóa lại' : 'Xóa ảnh'}
            </button>
          )
        }
        alert={
          deleteError && (
            <p className="notice notice--error" role="alert">
              {deleteError.message}
            </p>
          )
        }
      />
      {canDelete && (
        <ConfirmDialog
          open={deletion.confirm !== null}
          title="Xóa ảnh này?"
          message={
            deletion.confirm
              ? `Ảnh “${deletion.confirm.name}” và các phiên bản đã lưu của nó sẽ bị xóa vĩnh viễn. Không thể hoàn tác.`
              : ''
          }
          confirmLabel="Xóa ảnh"
          busyLabel="Đang xóa…"
          busy={deletion.confirm ? deletion.deletingIds.includes(deletion.confirm.imageId) : false}
          onConfirm={deletion.confirmDelete}
          onCancel={deletion.cancel}
        />
      )}
    </>
  );
}

// MOCK: tra ảnh trong CHÍNH kho MOCK mà Gallery/Dashboard MOCK đang dùng (kho chỉ nằm trong bộ nhớ của phiên).
function MockImageDetail({ imageId }) {
  const { user } = useAuth();
  const { items, loading, error, reload } = useImageList(user?.uid, MOCK_SCENARIOS.NORMAL);
  if (loading) {
    return (
      <section>
        <BackLink />
        <LoadingState message="Đang tải chi tiết ảnh…" />
      </section>
    );
  }
  if (error) {
    return (
      <section>
        <BackLink />
        <ErrorState title="Không tải được chi tiết ảnh" error={error} onRetry={reload} />
      </section>
    );
  }
  const image = items.find((item) => item.imageId === imageId);
  if (!image) {
    return (
      <section>
        <BackLink />
        <EmptyState
          title="Không tìm thấy ảnh"
          description="Ảnh không có trong kho MOCK của tài khoản này. Ảnh tải lên ở chế độ MOCK chỉ nằm trong bộ nhớ trình duyệt nên sẽ mất khi tải lại trang (F5)."
        >
          <Link to={ROUTES.gallery} className="btn btn--primary">
            Về thư viện ảnh
          </Link>
        </EmptyState>
      </section>
    );
  }
  // key theo (uid, imageId): đổi tài khoản hoặc đổi ảnh => instance mới, trạng thái xóa/hộp thoại của phiên cũ không lọt sang.
  return <MockImageDetailBody key={`${user?.uid ?? ''}|${image.imageId}`} image={image} />;
}

/**
 * Phần hiển thị chi tiết một ảnh MOCK đã tìm thấy (ảnh mẫu hoặc ảnh tải lên trong phiên có object URL `localUrls`).
 * Tách riêng để kiểm thử render (SSR) mà không cần chờ tải danh sách.
 */
export function MockImageDetailBody({ image }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const ownerId = user?.uid ?? null;
  const removeMock = useCallback(({ imageId: id }) => deleteMockImage({ ownerId, imageId: id }), [ownerId]);
  const onRemoved = useCallback(() => navigate(ROUTES.gallery, { replace: true }), [navigate]);
  const deletion = useImageDelete({ deleteImage: ownerId ? removeMock : null, onRemoved });
  const model = toDetailModel(image);
  const canDelete = deletion.enabled && image.uploadedInSession === true;
  const deleting = deletion.deletingIds.includes(model.imageId);
  const deleteError = deletion.errors[model.imageId] ?? null;
  return (
    <>
      <DetailView
        model={model}
        image={image}
        badge={<MockBadge />}
        actions={
          canDelete && (
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => deletion.requestDelete({ imageId: model.imageId, name: model.name })}
              disabled={deleting}
              aria-busy={deleting ? 'true' : undefined}
            >
              <Icon name="trash" size={18} />
              {deleting ? 'Đang xóa…' : 'Xóa ảnh'}
            </button>
          )
        }
        alert={
          <>
            <p className="mock-banner" role="note">
              <strong>MOCK</strong> — dữ liệu giả lập, không có file ảnh thật trên Cloudinary.
              {image.uploadedInSession === true ? ' Ảnh này do bạn tải lên trong phiên hiện tại (mất khi tải lại trang).' : ''}
            </p>
            {deleteError && (
              <p className="notice notice--error" role="alert">
                {deleteError.message}
              </p>
            )}
          </>
        }
      />
      {canDelete && (
        <ConfirmDialog
          open={deletion.confirm !== null}
          title="Xóa ảnh này?"
          message={deletion.confirm ? `Ảnh “${deletion.confirm.name}” sẽ bị xóa khỏi kho MOCK của phiên này.` : ''}
          confirmLabel="Xóa ảnh"
          busyLabel="Đang xóa…"
          busy={deleting}
          onConfirm={deletion.confirmDelete}
          onCancel={deletion.cancel}
        />
      )}
    </>
  );
}

function DetailView({ model, image, badge, actions = null, alert = null }) {
  const tools = useSavedImageDownload();
  const openable = tools.enabled && tools.canOpen(image);
  const available = VARIANTS.filter((v) => model.variants[v.key]);
  const defaultKey = model.variants.medium ? 'medium' : (available[0]?.key ?? null);
  const [selected, setSelected] = useState(defaultKey);
  const [failed, setFailed] = useState(null);
  const current = selected ? model.variants[selected] : null;
  const selectedMeta = VARIANTS.find((v) => v.key === selected);

  const rows = [
    ['Trạng thái', <StatusBadge key="s" status={model.status} />],
    ['Tạo lúc', model.createdAt ? `${formatDateTime(model.createdAt)}${model.createdAtEstimated ? ' (ước lượng)' : ''}` : '—'],
    ['Cập nhật', model.updatedAt ? formatDateTime(model.updatedAt) : '—'],
    ['Dung lượng gốc', model.originalSize !== null ? formatBytes(model.originalSize) : '—'],
    ['Sau xử lý', model.processedSize !== null ? formatBytes(model.processedSize) : '—'],
    ['Tiết kiệm', model.savedText ?? '—'],
    ['Thời gian nén', model.processingMs !== null ? `${model.processingMs} ms` : '—'],
    ['Kích thước', model.width && model.height ? `${model.width}×${model.height}` : '—'],
    ['Nguồn', PROVIDER_LABEL[model.provider] ?? '—'],
    ['Mã ảnh', <code key="id">{model.imageId}</code>],
  ];

  return (
    <section aria-labelledby="detail-title">
      <BackLink />
      <header className="page-header page-header--row">
        <div style={{ minWidth: 0 }}>
          <h1 id="detail-title" style={{ overflowWrap: 'anywhere' }}>
            {model.name} {badge}
          </h1>
        </div>
        <div className="page-header__actions">
          {current && (
            <a className="btn btn--ghost" href={current} target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={18} />
              Mở ảnh {selectedMeta?.label}
            </a>
          )}
          {openable && (
            <>
              <Link to={editorPath(model.imageId)} className="btn btn--ghost">
                <Icon name="edit" size={18} />
                Chỉnh sửa ảnh
              </Link>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => tools.download({ imageId: model.imageId, name: model.name, variant: selected ?? 'webp' })}
                disabled={tools.busyId !== null}
                aria-busy={tools.busyId ? 'true' : undefined}
              >
                <Icon name="download" size={18} />
                {tools.busyId ? 'Đang tải…' : 'Tải xuống'}
              </button>
            </>
          )}
          {actions}
        </div>
      </header>
      {alert}
      {tools.error && (
        <p className="notice notice--error" role="alert">
          {tools.error.message}
        </p>
      )}

      <div className="detail">
        <div className="card detail__viewer">
          <div className="detail__stage">
            {current && failed !== current ? (
              <img
                src={current}
                alt={`${model.name} — ${selectedMeta?.label ?? ''}`}
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setFailed(current)}
              />
            ) : (
              <div className="state__icon" role="img" aria-label={failed ? 'Không tải được ảnh xem trước' : 'Chưa có ảnh xem trước'}>
                <Icon name="image" size={26} />
              </div>
            )}
          </div>
          {available.length > 0 && (
            <div className="segmented" role="group" aria-label="Chọn phiên bản ảnh">
              {available.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  className="segmented__btn"
                  aria-pressed={selected === v.key}
                  onClick={() => setSelected(v.key)}
                >
                  {v.label} <span className="upload-status__muted">({v.hint})</span>
                </button>
              ))}
            </div>
          )}
          {available.length === 0 && (
            <p className="upload-status__muted">Ảnh này không có phiên bản xem trước nào dùng được.</p>
          )}
        </div>

        <aside className="card detail__panel" aria-label="Thông tin ảnh">
          <h2 className="profile__section-title">Thông tin ảnh</h2>
          <dl className="meta-list">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {model.errorReason && <p className="image-card__error">Lý do lỗi: {model.errorReason}</p>}
          <p className="upload-status__muted">
            So sánh trước/sau chỉ có ngay sau khi tải lên, vì ảnh gốc không được lưu trên cloud.
          </p>
        </aside>
      </div>
    </section>
  );
}
