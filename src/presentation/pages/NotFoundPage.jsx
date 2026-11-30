import { Link } from 'react-router';
import { ROUTES } from '../constants/routes';
import { EmptyState } from '../components/common/EmptyState';

export function NotFoundPage() {
  return (
    <main className="main" style={{ maxWidth: 640, paddingTop: 96 }}>
      <EmptyState title="Không tìm thấy trang" description="Đường dẫn bạn mở không tồn tại." icon="alert">
        <Link to={ROUTES.gallery} className="btn btn--primary">
          Về thư viện ảnh
        </Link>
        <Link to={ROUTES.home} className="btn btn--ghost">
          Trang giới thiệu
        </Link>
      </EmptyState>
    </main>
  );
}
