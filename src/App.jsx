import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { ROUTES } from './presentation/constants/routes';
import { ProtectedRoute } from './presentation/components/layout/ProtectedRoute';
import { AdminRoute } from './presentation/components/layout/AdminRoute';
import { AppLayout } from './presentation/components/layout/AppLayout';
import { LandingPage } from './presentation/pages/LandingPage';
import { LoginPage } from './presentation/pages/LoginPage';
import { DashboardPage } from './presentation/pages/DashboardPage';
import { UploadPage } from './presentation/pages/UploadPage';
import { GalleryPage } from './presentation/pages/GalleryPage';
import { ImageDetailPage } from './presentation/pages/ImageDetailPage';
import { ProfilePage } from './presentation/pages/ProfilePage';
import { AdminDashboardPage } from './presentation/pages/AdminDashboardPage';
import { NotFoundPage } from './presentation/pages/NotFoundPage';

// Image Editor tải theo nhu cầu (lazy) để không làm nặng bundle của các trang khác.
const EditorPage = lazy(() => import('./presentation/pages/EditorPage').then((m) => ({ default: m.EditorPage })));
const editorFallback = (
  <section className="state" role="status">
    <span className="spinner" aria-hidden="true" />
    <p>Đang mở trình chỉnh sửa…</p>
  </section>
);

export default function App() {
  return (
    <Routes>
      {/* Trang công khai */}
      <Route path={ROUTES.home} element={<LandingPage />} />
      <Route path={ROUTES.login} element={<LoginPage />} />

      {/* Các trang cần đăng nhập, dùng chung App Shell có sidebar */}
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path={ROUTES.dashboard} element={<DashboardPage />} />
          <Route path={ROUTES.upload} element={<UploadPage />} />
          <Route path={ROUTES.gallery} element={<GalleryPage />} />
          <Route path={`${ROUTES.gallery}/:imageId`} element={<ImageDetailPage />} />
          <Route path={ROUTES.profile} element={<ProfilePage />} />
          <Route path={ROUTES.editor} element={<Suspense fallback={editorFallback}><EditorPage /></Suspense>} />
          <Route path={`${ROUTES.editor}/:imageId`} element={<Suspense fallback={editorFallback}><EditorPage /></Suspense>} />
          {/* Quản trị: chỉ tài khoản có custom claim admin=true (client chặn để điều hướng; Backend vẫn trả 403). */}
          <Route element={<AdminRoute />}>
            <Route path={ROUTES.admin} element={<AdminDashboardPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
