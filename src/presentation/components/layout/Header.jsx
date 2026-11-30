import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { useAuth } from '../../hooks/useAuth';
import { ROUTES } from '../../constants/routes';
import { MockBadge } from '../common/MockBadge';
import { Icon, Logo } from '../common/Icon';
import { AccountMenu } from '../auth/AccountMenu';
import { Avatar } from '../common/Avatar';

const NAV_ITEMS = [
  { to: ROUTES.dashboard, label: 'Tổng quan', icon: 'dashboard' },
  { to: ROUTES.upload, label: 'Tải ảnh lên', icon: 'upload' },
  { to: ROUTES.gallery, label: 'Thư viện', icon: 'gallery' },
  { to: ROUTES.editor, label: 'Chỉnh sửa ảnh', icon: 'edit' },
];

// Mục "Quản trị" CHỈ hiện khi tài khoản có custom claim admin=true (AuthProvider đọc claim). Ẩn link chỉ là tiện ích giao diện:
// route /admin vẫn được AdminRoute chặn và Backend vẫn trả 403 cho người không phải admin.

const navClass = ({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`;

/**
 * Sidebar của App Shell (giữ tên export `Header` để không đổi chỗ dùng/kiểm thử).
 * Desktop: rộng 248px có nhãn. < 1280px: thanh icon 76px, nhãn thành tooltip (vẫn là tên truy cập của link).
 */
export function Header() {
  const { user, isMock, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(null);

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      navigate(ROUTES.login, { replace: true });
    } catch (error) {
      setLogoutError(error?.message || 'Đăng xuất thất bại, vui lòng thử lại.');
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <aside className="sidebar">
      <Link to={ROUTES.dashboard} className="sidebar__brand" aria-label="Image Processing — Tổng quan">
        <Logo />
        <span className="sidebar__brand-text">
          Image Processing
          <small>Tối ưu &amp; quản lý ảnh</small>
        </span>
      </Link>

      <nav className="sidebar__nav" aria-label="Điều hướng chính">
        <p className="sidebar__section-label">Ứng dụng</p>
        {NAV_ITEMS.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to !== ROUTES.gallery && item.to !== ROUTES.editor} className={navClass}>
            <Icon name={item.icon} />
            <span className="tip-label">{item.label}</span>
          </NavLink>
        ))}
        <p className="sidebar__section-label" style={{ marginTop: 16 }}>
          Cá nhân
        </p>
        <NavLink to={ROUTES.profile} className={navClass}>
          <Icon name="user" />
          <span className="tip-label">Hồ sơ</span>
        </NavLink>
        {isAdmin && (
          <>
            <p className="sidebar__section-label" style={{ marginTop: 16 }}>
              Quản trị
            </p>
            <NavLink to={ROUTES.admin} className={navClass}>
              <Icon name="shield" />
              <span className="tip-label">Thống kê hệ thống</span>
            </NavLink>
          </>
        )}
      </nav>

      {user && (
        <div className="sidebar__footer">
          {isMock && (
            <div className="sidebar__mode">
              <MockBadge />
            </div>
          )}
          <Link to={ROUTES.profile} className="sidebar__user">
            <Avatar user={user} />
            <span className="sidebar__user-text">
              <span className="sidebar__user-name">{user.displayName || 'Chưa có tên hiển thị'}</span>
              <span className="sidebar__user-email">{user.email || 'Không có email'}</span>
            </span>
            <span className="tip-label sidebar__user-tip">Hồ sơ</span>
          </Link>
          <AccountMenu />
          <button
            type="button"
            className="btn sidebar__logout"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            <Icon name="logout" />
            <span className="tip-label">{loggingOut ? 'Đang thoát…' : 'Đăng xuất'}</span>
          </button>
          {logoutError && (
            <span className="header__error" role="alert">
              {logoutError}
            </span>
          )}
        </div>
      )}
    </aside>
  );
}
