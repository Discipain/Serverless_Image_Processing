import { Link } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { useGalleryServices } from '../hooks/useGalleryServices';
import { useGalleryList } from '../hooks/useGalleryList';
import { useImageList } from '../hooks/useImageList';
import { ROUTES, imageDetailPath } from '../constants/routes';
import { PAGE_SIZE } from '../../domain/constants/imageRules';
import { IMAGE_STATUS } from '../../domain/constants/imageStatus';
import { MOCK_SCENARIOS } from '../../services/mock/mockImageService';
import { computeDashboardMetrics } from '../utils/dashboardMetrics';
import { formatBytes } from '../utils/format';
import { safePreviewUrl, toCardModel } from '../components/gallery/galleryCardModel';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorState } from '../components/common/ErrorState';
import { MockBadge } from '../components/common/MockBadge';
import { RealBadge } from '../components/common/RealBadge';
import { Icon } from '../components/common/Icon';

const RECENT_COUNT = 8;
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const STATUS_ROWS = [
  { key: IMAGE_STATUS.DONE, label: 'Hoàn tất' },
  { key: IMAGE_STATUS.PROCESSING, label: 'Đang xử lý' },
  { key: IMAGE_STATUS.PENDING, label: 'Đang chờ' },
  { key: IMAGE_STATUS.FAILED, label: 'Lỗi' },
];

/**
 * Tổng quan. Nguồn dữ liệu giống hệt Gallery (cùng GalleryServices): REAL => 1 request GET /images?limit=20 (trang đầu),
 * MOCK => kho MOCK. Số liệu CHỈ tính trên các ảnh đã tải, được ghi rõ trên giao diện.
 */
export function DashboardPage() {
  const services = useGalleryServices();
  if (services.mode === 'real') return <RealDashboard services={services} />;
  if (services.mode === 'invalid') {
    return (
      <DashboardFrame>
        <ErrorState title="Cấu hình Gallery REAL không hợp lệ" error={services.configError} />
      </DashboardFrame>
    );
  }
  return <MockDashboard />;
}

function RealDashboard({ services }) {
  const { user, isMock: authIsMock } = useAuth();
  const ownerId = authIsMock ? null : (user?.uid ?? null);
  const list = useGalleryList({ ownerId, listPage: services.listPage, pageSize: PAGE_SIZE });
  if (authIsMock) {
    return (
      <DashboardFrame badge={<RealBadge />}>
        <ErrorState
          title="Cấu hình Gallery REAL không hợp lệ"
          error={{ message: 'Gallery REAL cần đăng nhập Firebase thật; phiên hiện tại là đăng nhập MOCK nên không tải dữ liệu.' }}
        />
      </DashboardFrame>
    );
  }
  const loading = list.status === 'loading' || list.status === 'idle';
  return (
    <DashboardContent
      badge={<RealBadge />}
      loading={loading}
      error={list.status === 'error' ? list.error : null}
      onRetry={list.reload}
      items={list.items}
      hasMore={list.hasMore}
    />
  );
}

function MockDashboard() {
  const { user } = useAuth();
  const { items, loading, error, reload } = useImageList(user?.uid, MOCK_SCENARIOS.NORMAL);
  return (
    <DashboardContent
      badge={<MockBadge />}
      loading={loading}
      error={error}
      onRetry={reload}
      items={items}
      hasMore={items.length >= PAGE_SIZE}
      note="Dữ liệu MOCK — không phải ảnh thật của bạn."
    />
  );
}

function DashboardFrame({ badge = null, children }) {
  return (
    <section aria-labelledby="dashboard-title">
      <header className="page-header page-header--row">
        <div>
          <h1 id="dashboard-title">Tổng quan {badge}</h1>
          <p className="page-header__text">Ảnh mới nhất và số liệu tối ưu của bạn.</p>
        </div>
        <div className="page-header__actions">
          <Link to={ROUTES.upload} className="btn btn--primary">
            <Icon name="plus" size={18} />
            Tải ảnh lên
          </Link>
        </div>
      </header>
      {children}
    </section>
  );
}

function StatCard({ icon, label, value, hint, loading }) {
  const unavailable = value === null;
  return (
    <div className="card stat-card">
      <div className="stat-card__head">
        <span>{label}</span>
        <span className="stat-card__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      </div>
      {loading ? (
        <div className="skeleton" style={{ height: 32, width: '60%' }} aria-hidden="true" />
      ) : (
        <div className={`stat-card__value${unavailable ? ' stat-card__value--muted' : ''}`}>
          {unavailable ? 'Chưa có dữ liệu' : value}
        </div>
      )}
      {hint && !loading && <div className="stat-card__hint">{hint}</div>}
    </div>
  );
}

function DashboardContent({ badge, loading, error, onRetry, items, hasMore, note = null }) {
  if (error) {
    return (
      <DashboardFrame badge={badge}>
        <ErrorState title="Không tải được dữ liệu tổng quan" error={error} onRetry={onRetry} />
      </DashboardFrame>
    );
  }

  const m = computeDashboardMetrics(items, hasMore);
  const recent = items.slice(0, RECENT_COUNT).map((image) => ({ model: toCardModel(image), image }));
  const statusRows = STATUS_ROWS.filter((s) => m.byStatus[s.key]);

  return (
    <DashboardFrame badge={badge}>
      {loading && <p className="sr-only" role="status">Đang tải dữ liệu tổng quan…</p>}
      {!loading && (
        <p className="notice" role="note">
          <Icon name="info" size={18} />
          <span>
            {m.hasMore
              ? `Số liệu tính trên ${m.count} ảnh mới nhất đã tải (tối đa ${PAGE_SIZE} ảnh mỗi lần) — không phải toàn bộ thư viện.`
              : `Số liệu tính trên ${m.count} ảnh của bạn.`}{' '}
            {note}
          </span>
        </p>
      )}

      <div className="stat-grid">
        <StatCard
          icon="gallery"
          label="Số ảnh"
          loading={loading}
          value={loading ? null : `${m.count}${m.hasMore ? '+' : ''}`}
          hint={m.hasMore ? 'Còn ảnh cũ hơn trong thư viện' : 'Ảnh trong thư viện'}
        />
        <StatCard
          icon="image"
          label="Dung lượng gốc"
          loading={loading}
          value={m.originalTotal === null ? null : formatBytes(m.originalTotal)}
          hint={m.originalTotal === null ? 'Backend chưa trả dung lượng gốc' : `Từ ${m.originalCount}/${m.count} ảnh có dữ liệu`}
        />
        <StatCard
          icon="layers"
          label="Sau khi nén"
          loading={loading}
          value={m.processedTotal === null ? null : formatBytes(m.processedTotal)}
          hint={m.processedTotal === null ? 'Backend chưa trả dung lượng sau xử lý' : `Từ ${m.processedCount}/${m.count} ảnh có dữ liệu`}
        />
        <StatCard
          icon="zap"
          label="Tiết kiệm"
          loading={loading}
          value={m.savedPercent === null ? null : `${numberFormat.format(m.savedPercent)}%`}
          hint={m.savedPercent === null ? 'Cần ảnh có cả dung lượng gốc và sau nén' : `Tính trên ${m.savedBasis} ảnh đủ dữ liệu`}
        />
      </div>

      <div className="dashboard-grid">
        <section aria-labelledby="recent-title">
          <div className="section__header">
            <h2 id="recent-title">Ảnh gần đây</h2>
            {recent.length > 0 && (
              <Link to={ROUTES.gallery} className="section__link">
                Xem tất cả <Icon name="arrowRight" size={16} />
              </Link>
            )}
          </div>
          {loading ? (
            <ul className="recent-grid" aria-hidden="true">
              {Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="skeleton" style={{ aspectRatio: '1' }} />
              ))}
            </ul>
          ) : recent.length === 0 ? (
            <EmptyState title="Chưa có ảnh nào" description="Hãy tải ảnh đầu tiên lên để bắt đầu.">
              <Link to={ROUTES.upload} className="btn btn--primary">
                Tải ảnh lên
              </Link>
            </EmptyState>
          ) : (
            <ul className="recent-grid">
              {recent.map(({ model, image }) => (
                <li key={model.imageId}>
                  <RecentTile model={model} image={image} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside>
          <div className="quick-upload">
            <span className="quick-upload__icon" aria-hidden="true">
              <Icon name="upload" size={22} />
            </span>
            <h2>Tải ảnh mới</h2>
            <p>Kéo thả một ảnh JPG, PNG hoặc WebP. Ảnh được nén thành 3 bản WebP ngay trên trình duyệt.</p>
            <Link to={ROUTES.upload} className="btn btn--primary">
              Đến trang tải ảnh
            </Link>
          </div>
          {!loading && statusRows.length > 0 && (
            <div className="card status-summary" aria-label="Trạng thái các ảnh đã tải">
              <h3>Trạng thái</h3>
              {statusRows.map((s) => (
                <div key={s.key} className="status-summary__row">
                  <span>{s.label}</span>
                  <strong>{m.byStatus[s.key]}</strong>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </DashboardFrame>
  );
}

function RecentTile({ model, image }) {
  // REAL: URL https đã xác thực. MOCK: chỉ object URL cục bộ của ảnh tải lên trong phiên (model.previewUrl), ảnh mẫu => ô MOCK.
  const src = model.isMock ? model.previewUrl : (safePreviewUrl(image?.variants?.thumbnail) ?? model.previewUrl);
  return (
    <Link to={imageDetailPath(model.imageId)} className="recent-tile" aria-label={`Xem chi tiết ảnh ${model.name}`}>
      {src ? (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      ) : (
        <span className="recent-tile__placeholder" aria-hidden="true">
          <Icon name="image" size={24} />
        </span>
      )}
      <span className="recent-tile__name" aria-hidden="true">
        {model.name}
      </span>
    </Link>
  );
}
