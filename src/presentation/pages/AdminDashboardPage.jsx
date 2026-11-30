import { useAuth } from '../hooks/useAuth';
import { useAdminServices } from '../hooks/useAdminServices';
import { useAdminStats } from '../hooks/useAdminStats';
import { describeAdminError, toAdminStatsView } from '../utils/adminStatsView';
import { ErrorState } from '../components/common/ErrorState';
import { MockBadge } from '../components/common/MockBadge';
import { RealBadge } from '../components/common/RealBadge';
import { Icon } from '../components/common/Icon';
import { AdminAccessDenied } from '../components/layout/AdminRoute';

const WINDOW = '24h';
const timeFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Quản trị — thống kê xử lý ảnh toàn hệ thống trong 24 giờ qua (GET /admin/stats?window=24h, CONTRACT mục 8).
 * Route đã được AdminRoute bảo vệ theo claim admin; Backend vẫn có thể trả 403 (vd quyền vừa bị thu hồi) và trang xử lý trường hợp đó.
 */
export function AdminDashboardPage() {
  const services = useAdminServices();
  if (services.mode === 'invalid' || typeof services.getStats !== 'function') {
    return (
      <AdminFrame>
        <ErrorState title="Cấu hình thống kê quản trị không hợp lệ" error={services.configError} />
      </AdminFrame>
    );
  }
  return <AdminStatsContent services={services} />;
}

function AdminFrame({ badge = null, actions = null, children }) {
  return (
    <section aria-labelledby="admin-title">
      <header className="page-header page-header--row">
        <div>
          <h1 id="admin-title">Quản trị hệ thống {badge}</h1>
          <p className="page-header__text">Thống kê xử lý ảnh của mọi người dùng trong 24 giờ qua.</p>
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Phần nội dung khi đã có nguồn dữ liệu. Export để kiểm thử SSR với `getStats` giả. */
export function AdminStatsContent({ services }) {
  const { refreshAdminAccess } = useAuth();
  const { status, data, error, fetchedAt, reload } = useAdminStats(services.getStats, WINDOW);
  return (
    <AdminStatsView
      isMock={services.isMock}
      status={status}
      data={data}
      error={error}
      fetchedAt={fetchedAt}
      onReload={reload}
      onRecheck={refreshAdminAccess}
    />
  );
}

/** Giao diện thuần theo trạng thái (không gọi mạng) — test được bằng SSR cho mọi trạng thái loading/ready/error. */
export function AdminStatsView({ isMock, status, data, error, fetchedAt = null, onReload, onRecheck }) {
  const loading = status === 'loading';
  const badge = isMock ? <MockBadge /> : <RealBadge />;

  if (status === 'error') {
    const info = describeAdminError(error);
    if (info.kind === 'forbidden') {
      return (
        <AdminFrame badge={badge}>
          <AdminAccessDenied onRecheck={onRecheck} />
        </AdminFrame>
      );
    }
    return (
      <AdminFrame badge={badge}>
        <ErrorState title={info.title} error={error} onRetry={info.kind === 'config' ? undefined : onReload} />
      </AdminFrame>
    );
  }

  const view = data ? toAdminStatsView(data) : null;
  const showSkeleton = loading && !view;
  const actions = (
    <button type="button" className="btn btn--ghost" onClick={onReload} disabled={loading}>
      <Icon name="refresh" size={18} />
      {loading ? 'Đang tải…' : 'Làm mới'}
    </button>
  );

  return (
    <AdminFrame badge={badge} actions={actions}>
      {loading && (
        <p className="sr-only" role="status">
          Đang tải thống kê quản trị…
        </p>
      )}
      <p className="notice" role="note">
        <Icon name="info" size={18} />
        <span>
          Cửa sổ <strong>{view?.windowText ?? '24 giờ qua'}</strong>, tính trên mọi người dùng. Máy chủ lưu đệm kết quả 5 phút nên số liệu
          có thể chậm tối đa 5 phút.
          {fetchedAt && ` Cập nhật lúc ${timeFormat.format(fetchedAt)}.`}
          {isMock && ' Dữ liệu MOCK — tính từ ảnh tải lên trong phiên này, không phải Backend thật.'}
        </span>
      </p>

      <div className="stat-grid">
        <AdminStat icon="gallery" label="Tổng số ảnh" loading={showSkeleton} value={view?.totalText ?? null} hint="Ảnh tạo trong cửa sổ thống kê" />
        <AdminStat
          icon="clock"
          label="Thời gian xử lý TB"
          loading={showSkeleton}
          value={view?.avgText ?? null}
          hint={view?.avgText ? 'Trung bình trên ảnh hoàn tất' : 'Chưa có ảnh hoàn tất'}
        />
        <AdminStat
          icon="zap"
          label="p95 thời gian xử lý"
          loading={showSkeleton}
          value={view?.p95Text ?? null}
          hint={view?.p95Text ? '95% ảnh xử lý nhanh hơn hoặc bằng mức này' : 'Chưa có ảnh hoàn tất'}
        />
        <AdminStat
          icon="layers"
          label="Dung lượng tiết kiệm"
          loading={showSkeleton}
          value={view?.savedText ?? null}
          hint={view?.savedText ? 'Theo tổng dung lượng gốc và sau nén' : 'Cần ảnh có đủ dung lượng gốc và sau nén'}
        />
      </div>

      <section className="card card--padded admin-status" aria-labelledby="admin-status-title">
        <div className="section__header">
          <h2 id="admin-status-title">Phân bố trạng thái</h2>
          {view?.successText && <span className="admin-status__success">Tỷ lệ thành công: {view.successText}</span>}
        </div>
        {showSkeleton ? (
          <div className="skeleton" style={{ height: 96 }} aria-hidden="true" />
        ) : view.isEmpty ? (
          <p className="admin-status__empty">Chưa có ảnh nào được tạo trong {view.windowText}.</p>
        ) : (
          <ul className="admin-status__list">
            {view.statusRows.map((row) => (
              <li key={row.key} className="admin-status__row">
                <div className="admin-status__label">
                  <span className={`admin-status__dot admin-status__dot--${row.key.toLowerCase()}`} aria-hidden="true" />
                  <span>{row.label}</span>
                  <strong>{row.countText}</strong>
                  <span className="admin-status__percent">{`${row.percent}%`}</span>
                </div>
                <div
                  className="admin-status__bar"
                  role="meter"
                  aria-label={`${row.label}: ${row.countText} ảnh`}
                  aria-valuemin={0}
                  aria-valuemax={view.total}
                  aria-valuenow={row.count}
                >
                  <span className={`admin-status__fill admin-status__fill--${row.key.toLowerCase()}`} style={{ width: `${row.percent}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </AdminFrame>
  );
}

function AdminStat({ icon, label, value, hint, loading }) {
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
        <div className={`stat-card__value${unavailable ? ' stat-card__value--muted' : ''}`}>{unavailable ? 'Chưa có dữ liệu' : value}</div>
      )}
      {hint && !loading && <div className="stat-card__hint">{hint}</div>}
    </div>
  );
}
