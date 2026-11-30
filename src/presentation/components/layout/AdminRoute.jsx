import { Outlet } from 'react-router';
import { useAuth } from '../../hooks/useAuth';
import { LoadingState } from '../common/LoadingState';
import { ErrorState } from '../common/ErrorState';
import { Icon } from '../common/Icon';

/**
 * Bảo vệ route /admin ở CLIENT theo custom claim `admin === true` (CONTRACT mục 0.2). Đặt BÊN TRONG ProtectedRoute (đã đăng nhập).
 * Đây chỉ là lớp điều hướng giao diện: Backend vẫn tự kiểm tra claim và trả 403 cho người không phải admin.
 *   checking -> đang đọc claim; granted -> hiện trang; denied -> 403; error -> lỗi + thử lại.
 */
export function AdminRoute() {
  const { adminStatus, adminError, refreshAdminAccess } = useAuth();

  if (adminStatus === 'granted') return <Outlet />;
  if (adminStatus === 'checking') return <LoadingState message="Đang kiểm tra quyền quản trị…" />;
  if (adminStatus === 'error') {
    return <ErrorState title="Không kiểm tra được quyền quản trị" error={adminError} onRetry={refreshAdminAccess} />;
  }
  return <AdminAccessDenied onRecheck={refreshAdminAccess} />;
}

export function AdminAccessDenied({ onRecheck }) {
  return (
    <section className="state state--error" role="alert" aria-labelledby="admin-denied-title">
      <div className="state__icon" aria-hidden="true">
        <Icon name="shield" size={26} />
      </div>
      <h1 id="admin-denied-title" className="state__title">
        Bạn không có quyền truy cập trang Quản trị
      </h1>
      <p className="state__text">
        Trang này chỉ dành cho tài khoản có quyền quản trị (custom claim <code>admin=true</code> do quản trị viên cấp). Nếu quyền vừa
        được cấp, hãy kiểm tra lại để làm mới phiên đăng nhập.
      </p>
      {onRecheck && (
        <div className="state__actions">
          <button type="button" className="btn btn--ghost" onClick={onRecheck}>
            <Icon name="refresh" size={18} />
            Kiểm tra lại quyền
          </button>
        </div>
      )}
    </section>
  );
}
