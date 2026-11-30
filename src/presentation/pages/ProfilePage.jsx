import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { ROUTES } from '../constants/routes';
import { Avatar } from '../components/common/Avatar';
import { MockBadge } from '../components/common/MockBadge';
import { Icon } from '../components/common/Icon';
import { AccountDetails } from '../components/auth/AccountMenu';

// Phương thức đăng nhập suy ra từ CHẾ ĐỘ xác thực của ứng dụng (AuthUser không có trường provider).
// Ứng dụng chỉ có đăng nhập Google qua Firebase, hoặc MOCK.
const PROVIDER_TEXT = {
  firebase: 'Google (Firebase Authentication)',
  mock: 'MOCK — đăng nhập giả lập',
};

// Trang Hồ sơ: chỉ thông tin tài khoản đang có. Không có đổi mật khẩu, sửa email, quản lý quyền (chưa có logic hỗ trợ).
export function ProfilePage() {
  const { user, isMock, mode, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(null);

  if (!user) return null;

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      navigate(ROUTES.login, { replace: true });
    } catch (error) {
      setLogoutError(error?.message || 'Đăng xuất thất bại, vui lòng thử lại.');
      setLoggingOut(false);
    }
  }

  return (
    <section aria-labelledby="profile-title">
      <header className="page-header">
        <h1 id="profile-title">Hồ sơ</h1>
        <p className="page-header__text">Thông tin tài khoản đang đăng nhập.</p>
      </header>

      <div className="profile">
        <div className="card card--padded">
          <div className="profile__identity">
            <Avatar user={user} size="lg" />
            <div style={{ minWidth: 0 }}>
              <h2 className="profile__name">
                {user.displayName || 'Chưa có tên hiển thị'} {isMock && <MockBadge />}
              </h2>
              <p className="profile__email">{user.email || 'Không có email'}</p>
            </div>
          </div>
          <dl className="meta-list" style={{ marginTop: 24 }}>
            <div>
              <dt>Phương thức đăng nhập</dt>
              <dd>{PROVIDER_TEXT[mode] ?? '—'}</dd>
            </div>
          </dl>
        </div>

        <div className="card card--padded">
          <h2 className="profile__section-title">Định danh</h2>
          <div className="account" style={{ display: 'grid', gap: 8, maxWidth: 360 }}>
            <AccountDetails showIdentity={false} showTokenTool={false} />
          </div>
        </div>

        <div className="card card--padded">
          <h2 className="profile__section-title">Phiên đăng nhập</h2>
          <button type="button" className="btn btn--ghost" onClick={handleLogout} disabled={loggingOut}>
            <Icon name="logout" size={18} />
            {loggingOut ? 'Đang thoát…' : 'Đăng xuất'}
          </button>
          {logoutError && (
            <p className="account__error" role="alert" style={{ marginTop: 8 }}>
              {logoutError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
