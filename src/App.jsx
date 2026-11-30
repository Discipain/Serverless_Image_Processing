import { Route, Routes } from 'react-router';
import { ROUTES } from './presentation/constants/routes';
import { ProtectedRoute } from './presentation/components/layout/ProtectedRoute';
import { AppLayout } from './presentation/components/layout/AppLayout';
import { LandingPage } from './presentation/pages/LandingPage';
import { LoginPage } from './presentation/pages/LoginPage';
import { DashboardPage } from './presentation/pages/DashboardPage';
import { UploadPage } from './presentation/pages/UploadPage';
import { GalleryPage } from './presentation/pages/GalleryPage';
import { ImageDetailPage } from './presentation/pages/ImageDetailPage';
import { ProfilePage } from './presentation/pages/ProfilePage';
import { NotFoundPage } from './presentation/pages/NotFoundPage';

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
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
