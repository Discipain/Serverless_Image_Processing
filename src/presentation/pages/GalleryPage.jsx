import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { useImageList } from '../hooks/useImageList';
import { useGalleryList } from '../hooks/useGalleryList';
import { useImageDelete } from '../hooks/useImageDelete';
import { useGalleryServices } from '../hooks/useGalleryServices';
import { useGalleryImageTools } from '../hooks/useSavedImageDownload';
import { ROUTES } from '../constants/routes';
import { PAGE_SIZE } from '../../domain/constants/imageRules';
import { MOCK_SCENARIOS, deleteImage as deleteMockImage } from '../../services/mock/mockImageService';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { GallerySkeleton } from '../components/common/GallerySkeleton';
import { Icon } from '../components/common/Icon';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorState } from '../components/common/ErrorState';
import { MockBadge } from '../components/common/MockBadge';
import { GalleryGrid } from '../components/gallery/GalleryGrid';
import { RealGalleryView } from '../components/gallery/RealGalleryView';

const SCENARIO_LINKS = [
  { value: MOCK_SCENARIOS.NORMAL, label: 'Bình thường' },
  { value: MOCK_SCENARIOS.EMPTY, label: 'Rỗng' },
  { value: MOCK_SCENARIOS.ERROR, label: 'Lỗi' },
];

/**
 * Chọn nguồn dữ liệu theo GalleryServices do composition root cung cấp (src/app/createGalleryServices.js):
 *   - 'mock' (MẶC ĐỊNH): Gallery MOCK như trước INT-3B.
 *   - 'real': đọc từ Backend qua use case INT-3A, có phân trang.
 *   - 'invalid': cấu hình REAL sai => báo lỗi cấu hình; KHÔNG bao giờ tự chuyển sang MOCK.
 * THIẾU Provider (INT-3C.1): useGalleryServices suy ra từ VITE_GALLERY_MODE — trống/"mock" -> MOCK kèm cảnh báo `missingProvider`;
 * "real" hoặc giá trị lạ -> 'invalid' (lỗi cấu hình, không MOCK, không request).
 */
export function GalleryPage() {
  const services = useGalleryServices();
  if (services.mode === 'real') return <RealGalleryPage services={services} />;
  if (services.mode === 'invalid') return <GalleryConfigError error={services.configError} />;
  return <MockGalleryPage missingProviderNotice={services.missingProvider === true ? services.notice : null} />;
}

function GalleryConfigError({ error }) {
  return (
    <section aria-labelledby="gallery-title">
      <header className="page-header">
        <h1 id="gallery-title">Thư viện ảnh</h1>
      </header>
      <ErrorState title="Cấu hình Gallery REAL không hợp lệ" error={error} />
    </section>
  );
}

function RealGalleryPage({ services }) {
  const { user, isMock: authIsMock } = useAuth();
  // REAL chỉ dùng với Firebase Authentication thật. Đăng nhập MOCK => không có ownerId => không có request.
  const ownerId = authIsMock ? null : (user?.uid ?? null);
  const list = useGalleryList({ ownerId, listPage: services.listPage, pageSize: PAGE_SIZE });
  // Xóa ảnh (DELETE /images/{imageId}): chỉ khi có user thật + GalleryServices REAL cung cấp deleteImage. 204/404 => gỡ khỏi lưới, không reload.
  const deletion = useImageDelete({
    deleteImage: ownerId ? (services.deleteImage ?? null) : null,
    onRemoved: list.removeItem,
  });
  const tools = useGalleryImageTools();

  if (authIsMock) {
    return (
      <GalleryConfigError
        error={{ message: 'Gallery REAL cần đăng nhập Firebase thật; phiên hiện tại là đăng nhập MOCK nên không tải dữ liệu.' }}
      />
    );
  }
  return <RealGalleryView list={list} onReload={list.reload} onLoadMore={list.loadMore} deletion={deletion} tools={tools} />;
}

function MockGalleryPage({ missingProviderNotice = null }) {
  const { user, isMock } = useAuth();
  const [searchParams] = useSearchParams();
  const scenario = searchParams.get('mock') || MOCK_SCENARIOS.NORMAL;
  const { items, loading, error, reload } = useImageList(user?.uid, scenario);
  const ownerId = user?.uid ?? null;
  // Xóa trong MOCK: chỉ ảnh tải lên trong phiên (kho MOCK dùng chung). Xóa xong => tải lại danh sách từ CÙNG kho.
  const removeMock = useCallback(({ imageId }) => deleteMockImage({ ownerId, imageId }), [ownerId]);
  const deletion = useImageDelete({ deleteImage: ownerId ? removeMock : null, onRemoved: reload });
  const tools = useGalleryImageTools();

  let content;
  if (loading) {
    content = <GallerySkeleton message="Đang tải danh sách ảnh…" />;
  } else if (error) {
    content = <ErrorState title="Không tải được thư viện" error={error} onRetry={reload} />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        title="Chưa có ảnh nào"
        description="Hãy tải ảnh đầu tiên lên để bắt đầu."
      >
        <Link to={ROUTES.upload} className="btn btn--primary">
          Tải ảnh lên
        </Link>
      </EmptyState>
    );
  } else {
    content = (
      <GalleryGrid
        images={items}
        onDelete={deletion.enabled ? deletion.requestDelete : null}
        deletingIds={deletion.deletingIds}
        deleteErrors={deletion.errors}
        canDelete={(image) => image.uploadedInSession === true}
        tools={tools}
      />
    );
  }

  return (
    <section aria-labelledby="gallery-title">
      <header className="page-header page-header--row">
        <div>
          <h1 id="gallery-title">
            Thư viện ảnh <MockBadge />
          </h1>
          <p className="page-header__text">Quản lý và xem lại những hình ảnh đã được tối ưu.</p>
        </div>
        <div className="page-header__actions">
          <button type="button" className="btn btn--ghost" onClick={reload} disabled={loading}>
            Làm mới
          </button>
          <Link to={ROUTES.upload} className="btn btn--primary">
            <Icon name="plus" size={18} />
            Tải ảnh lên
          </Link>
        </div>
      </header>

      {missingProviderNotice && (
        <p className="notice" role="status">
          {missingProviderNotice}
        </p>
      )}

      {/* Gallery đang ở chế độ MOCK (mặc định). Dữ liệu luôn là MOCK, kể cả khi đã đăng nhập Firebase thật. */}
      {!isMock && (
        <p className="notice" role="note">
          Chế độ demo: thư viện CHƯA kết nối Firestore nên chỉ hiển thị dữ liệu mẫu, không phải ảnh trong tài khoản của
          bạn. Danh sách có thể trống.
        </p>
      )}

      <nav className="scenario-bar" aria-label="Kịch bản dữ liệu MOCK">
        <span>Thử trạng thái MOCK:</span>
        {SCENARIO_LINKS.map((s) => (
          <Link
            key={s.value}
            to={s.value === MOCK_SCENARIOS.NORMAL ? ROUTES.gallery : `${ROUTES.gallery}?mock=${s.value}`}
            className={`scenario-bar__link${scenario === s.value ? ' scenario-bar__link--active' : ''}`}
            aria-current={scenario === s.value ? 'true' : undefined}
          >
            {s.label}
          </Link>
        ))}
      </nav>

      {deletion.enabled && deletion.notice && (
        <p className={`notice notice--${deletion.notice.kind} toast`} role="status">
          {deletion.notice.message}{' '}
          <button type="button" className="notice__dismiss" onClick={deletion.dismissNotice} aria-label="Ẩn thông báo">
            ×
          </button>
        </p>
      )}

      {content}
      {deletion.enabled && (
        <ConfirmDialog
          open={deletion.confirm !== null}
          title="Xóa ảnh này?"
          message={deletion.confirm ? `Ảnh “${deletion.confirm.name}” sẽ bị xóa khỏi kho MOCK của phiên này.` : ''}
          confirmLabel="Xóa ảnh"
          busyLabel="Đang xóa…"
          busy={deletion.confirm ? deletion.deletingIds.includes(deletion.confirm.imageId) : false}
          onConfirm={deletion.confirmDelete}
          onCancel={deletion.cancel}
        />
      )}
    </section>
  );
}
