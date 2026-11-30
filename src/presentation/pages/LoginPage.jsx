import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { ROUTES } from '../constants/routes';
import { ERROR_CODE } from '../../application/errors';
import { MockBadge } from '../components/common/MockBadge';
import { LoadingState } from '../components/common/LoadingState';
import { Logo, Icon } from '../components/common/Icon';
import { PipelineIllustration } from '../components/common/PipelineIllustration';

// Phân biệt các loại lỗi đăng nhập để người dùng biết phải làm gì.
// CANCELLED (đóng popup) KHÔNG phải lỗi đăng nhập thật nên chỉ hiện thông tin trung tính.
const ERROR_TITLES = {
  [ERROR_CODE.POPUP_BLOCKED]: 'Trình duyệt đã chặn cửa sổ đăng nhập',
  [ERROR_CODE.NETWORK]: 'Lỗi kết nối mạng',
  [ERROR_CODE.CONFIG]: 'Lỗi cấu hình Firebase',
  [ERROR_CODE.PERMISSION_DENIED]: 'Tài khoản không được phép',
};

function describeError(error) {
  if (error?.code === ERROR_CODE.CANCELLED) {
    return { tone: 'info', title: null, text: 'Bạn đã đóng cửa sổ đăng nhập. Bạn chưa được đăng nhập.' };
  }
  return {
    tone: 'error',
    title: ERROR_TITLES[error?.code] ?? 'Đăng nhập thất bại',
    text: error?.message || 'Đăng nhập thất bại, vui lòng thử lại.',
  };
}

export function LoginPage() {
  const { user, initializing, isMock, mode, configError, authError, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  // Trang người dùng định vào trước khi bị chuyển sang /login.
  const from = location.state?.from;
  const redirectTo = from?.pathname ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}` : ROUTES.dashboard;

  if (initializing) {
    return <LoadingState message="Đang kiểm tra đăng nhập…" fullPage />;
  }

  if (user) {
    return <Navigate to={redirectTo} replace />;
  }

  async function handleLogin() {
    setSubmitting(true);
    setError(null);
    try {
      await login();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err);
      setSubmitting(false);
    }
  }

  const misconfigured = mode === 'misconfigured';
  // Lỗi cấu hình đã có khung riêng bên dưới, tránh hiển thị trùng.
  const shownError = error ?? (misconfigured ? null : authError);
  const described = shownError ? describeError(shownError) : null;

  return (
    <main className="login">
      <div className="login__panel">
        <section className="login__card" aria-labelledby="login-title">
          <Link to={ROUTES.home} className="login__brand">
            <Logo />
            Image Processing
          </Link>
          <h1 id="login-title" className="login__title">
            Chào mừng trở lại
          </h1>
          <p className="login__subtitle">
            Đăng nhập để tải ảnh lên và xem thư viện ảnh của bạn.
          </p>

          <button
            type="button"
            className="btn btn--primary btn--block login__google"
            onClick={handleLogin}
            disabled={submitting || misconfigured}
            aria-busy={submitting ? 'true' : undefined}
          >
            {submitting ? (
              <span className="spinner spinner--sm" aria-hidden="true" />
            ) : (
              <span className="login__google-mark" aria-hidden="true">
                <GoogleMark />
              </span>
            )}
            {submitting ? 'Đang đăng nhập…' : isMock ? 'Đăng nhập (MOCK)' : 'Đăng nhập với Google'}
          </button>

          {misconfigured && configError && (
            <div className="login__error" role="alert">
              <strong className="login__error-title">Lỗi cấu hình Firebase</strong>
              <p className="login__error-text">{configError.message}</p>
              <p className="login__error-text">
                Ứng dụng KHÔNG tự chuyển sang MOCK vì bạn đã điền cấu hình Firebase. Muốn chạy MOCK, hãy xóa hết
                các biến VITE_FIREBASE_* trong .env.local.
              </p>
            </div>
          )}

          {described && described.tone === 'error' && (
            <div className="login__error" role="alert">
              <strong className="login__error-title">{described.title}</strong>
              <p className="login__error-text">{described.text}</p>
            </div>
          )}

          {described && described.tone === 'info' && (
            <p className="login__info" role="status">
              {described.text}
            </p>
          )}

          {isMock && (
            <p className="login__note">
              <MockBadge /> Đây là đăng nhập giả lập: không dùng Firebase Authentication và không có Firebase ID
              token thật. Để đăng nhập Google thật, tạo .env.local với các biến VITE_FIREBASE_* (xem .env.example).
            </p>
          )}

          {mode === 'firebase' && (
            <p className="login__note">Đăng nhập bằng Firebase Authentication (Google).</p>
          )}

          <Link to={ROUTES.home} className="login__back">
            <Icon name="arrowLeft" size={16} />
            Về trang giới thiệu
          </Link>
        </section>
      </div>

      <aside className="login__visual" aria-hidden="true">
        <PipelineIllustration />
        <div className="login__visual-caption">
          <h2>Một ảnh, ba phiên bản tối ưu</h2>
          <p>Ảnh được nén ngay trên trình duyệt thành thumbnail, medium và full WebP trước khi tải lên.</p>
        </div>
      </aside>
    </main>
  );
}

// Logo "G" của Google (4 màu) cho nút đăng nhập.
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
