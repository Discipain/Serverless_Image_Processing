import { Link } from 'react-router';
import { ROUTES } from '../../constants/routes';
import { PAGE_SIZE } from '../../../domain/constants/imageRules';
import { GallerySkeleton } from '../common/GallerySkeleton';
import { Icon } from '../common/Icon';
import { EmptyState } from '../common/EmptyState';
import { ErrorState } from '../common/ErrorState';
import { RealBadge } from '../common/RealBadge';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { GalleryGrid } from './GalleryGrid';

/**
 * Giao diện Gallery chế độ REAL (thuần trình bày: nhận state từ useGalleryList).
 * Không có nhãn MOCK, không có thanh kịch bản MOCK. Lỗi (kể cả 503) luôn hiện thành lỗi, không bao giờ thành "Chưa có ảnh".
 * `deletion` (tùy chọn): state + hành động của useImageDelete. Có và `enabled` => mỗi thẻ có nút Xóa, kèm hộp thoại xác nhận.
 * @param {{list: object, onReload: () => void, onLoadMore: () => void, deletion?: object|null}} props
 */
export function RealGalleryView({ list, onReload, onLoadMore, deletion = null }) {
  const { status, items, hasMore, loadingMore, error, loadMoreError } = list;
  const canDelete = deletion?.enabled === true;
  const confirm = canDelete ? deletion.confirm : null;
  const confirmBusy = confirm ? deletion.deletingIds.includes(confirm.imageId) : false;
  const initialLoading = status === 'loading' || status === 'idle';

  let content;
  if (initialLoading) {
    content = <GallerySkeleton message="Đang tải danh sách ảnh…" />;
  } else if (status === 'error') {
    content = <ErrorState title="Không tải được thư viện" error={error} onRetry={onReload} />;
  } else if (items.length === 0 && !hasMore) {
    content = (
      <EmptyState title="Chưa có ảnh nào" description="Hãy tải ảnh đầu tiên lên để bắt đầu.">
        <Link to={ROUTES.upload} className="btn btn--primary">
          Tải ảnh lên
        </Link>
      </EmptyState>
    );
  } else {
    content = (
      <>
        {canDelete ? (
          <GalleryGrid
            images={items}
            onDelete={deletion.requestDelete}
            deletingIds={deletion.deletingIds}
            deleteErrors={deletion.errors}
          />
        ) : (
          <GalleryGrid images={items} />
        )}
        <div className="gallery-more">
          {loadMoreError && (
            <p className="gallery-more__error" role="alert">
              Không tải thêm được: {loadMoreError.message || 'vui lòng thử lại.'} Các ảnh đã tải vẫn được giữ lại.
            </p>
          )}
          {hasMore ? (
            <button type="button" className="btn btn--ghost" onClick={onLoadMore} disabled={loadingMore} aria-busy={loadingMore ? 'true' : undefined}>
              {loadingMore ? 'Đang tải thêm…' : loadMoreError ? 'Thử tải thêm lại' : 'Tải thêm'}
            </button>
          ) : (
            <p className="gallery-more__end">Đã hiển thị hết ảnh.</p>
          )}
        </div>
      </>
    );
  }

  return (
    <section aria-labelledby="gallery-title">
      <header className="page-header page-header--row">
        <div>
          <h1 id="gallery-title">
            Thư viện ảnh <RealBadge />
          </h1>
          <p className="page-header__text">
            {initialLoading || status === 'error'
              ? 'Ảnh của bạn, mới nhất trước.'
              : `${items.length} ảnh đã tải${hasMore ? ' · còn nữa' : ''} · mỗi lần tải tối đa ${PAGE_SIZE} ảnh.`}
          </p>
        </div>
        <div className="page-header__actions">
          <button type="button" className="btn btn--ghost" onClick={onReload} disabled={initialLoading}>
            Làm mới
          </button>
          <Link to={ROUTES.upload} className="btn btn--primary">
            <Icon name="plus" size={18} />
            Tải ảnh lên
          </Link>
        </div>
      </header>
      {canDelete && deletion.notice && (
        <p className={`notice notice--${deletion.notice.kind} toast`} role="status">
          {deletion.notice.message}{' '}
          <button type="button" className="notice__dismiss" onClick={deletion.dismissNotice} aria-label="Ẩn thông báo">
            ×
          </button>
        </p>
      )}
      {content}
      {canDelete && (
        <ConfirmDialog
          open={confirm !== null}
          title="Xóa ảnh này?"
          message={
            confirm
              ? `Ảnh “${confirm.name}” và các phiên bản đã lưu của nó sẽ bị xóa vĩnh viễn. Không thể hoàn tác.`
              : ''
          }
          confirmLabel="Xóa ảnh"
          busyLabel="Đang xóa…"
          busy={confirmBusy}
          onConfirm={deletion.confirmDelete}
          onCancel={deletion.cancel}
        />
      )}
    </section>
  );
}
