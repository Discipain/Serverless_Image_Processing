import { Outlet, useLocation } from 'react-router';
import { Header } from './Header';
import { ErrorBoundary } from '../common/ErrorBoundary';

// App Shell cho các trang sau đăng nhập: sidebar cố định bên trái + nội dung trang.
// ErrorBoundary chỉ bọc NỘI DUNG trang (key theo đường dẫn => đổi trang là reset): lỗi một trang không làm sập sidebar/ứng dụng.
export function AppLayout() {
  const { pathname } = useLocation();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Bỏ qua tới nội dung
      </a>
      <Header />
      <main className="main" id="main-content" tabIndex={-1}>
        <ErrorBoundary key={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}
