import { Link } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { ROUTES } from '../constants/routes';
import { Icon, Logo } from '../components/common/Icon';
import { PipelineIllustration } from '../components/common/PipelineIllustration';

// Nội dung chỉ mô tả những gì hệ thống THỰC SỰ làm (xem CONTRACT.md trên origin/dev). Không có số liệu hiệu năng/tiết kiệm cố định.
const STEPS = [
  { title: 'Chọn ảnh', text: 'Kéo thả hoặc chọn ảnh JPG, PNG, WebP tối đa 10 MB. File được kiểm tra ngay trên trình duyệt.' },
  { title: 'Nén trên trình duyệt', text: 'Ảnh được nén thành 3 bản WebP: thumbnail (≤200px), medium (≤800px) và full.' },
  { title: 'Upload có chữ ký', text: 'Backend cấp chữ ký, trình duyệt tải 3 bản WebP thẳng lên Cloudinary.' },
  { title: 'Xác minh & lưu', text: 'Backend kiểm tra ảnh trên Cloudinary rồi mới ghi thông tin vào Firestore.' },
];

const FEATURES = [
  {
    icon: 'layers',
    title: 'Đúng kích thước cho từng chỗ',
    text: 'Thư viện dùng ảnh nhỏ, trang chi tiết dùng ảnh vừa, bản full chỉ tải khi bạn cần.',
  },
  {
    icon: 'shield',
    title: 'Ảnh của riêng bạn',
    text: 'Đăng nhập bằng Google qua Firebase Authentication; Backend chỉ trả về ảnh thuộc tài khoản đang đăng nhập.',
  },
  {
    icon: 'gallery',
    title: 'Quản lý gọn gàng',
    text: 'Xem lại ảnh mới nhất trước, tải thêm theo trang, xem chi tiết từng phiên bản và xóa có xác nhận.',
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const primaryTo = user ? ROUTES.dashboard : ROUTES.login;
  const primaryLabel = user ? 'Mở ứng dụng' : 'Bắt đầu sử dụng';

  return (
    <div className="landing">
      <header className="landing__nav">
        <div className="landing__nav-inner">
          <Link to={ROUTES.home} className="landing__brand">
            <Logo />
            Image Processing
          </Link>
          <nav className="landing__nav-actions" aria-label="Trang giới thiệu">
            <a href="#quy-trinh" className="btn btn--ghost">
              Quy trình
            </a>
            <Link to={primaryTo} className="btn btn--primary">
              {user ? 'Mở ứng dụng' : 'Đăng nhập'}
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="landing__inner hero" aria-labelledby="hero-title">
          <div>
            <span className="hero__eyebrow">
              <Icon name="zap" size={16} />
              Đồ án Điện toán đám mây
            </span>
            <h1 id="hero-title" className="hero__title">
              Tối ưu và quản lý ảnh <span>ngay trên trình duyệt</span>
            </h1>
            <p className="hero__text">
              Nén ảnh thành 3 phiên bản WebP trước khi tải lên, lưu trữ trên Cloudinary bằng upload có chữ ký và xem lại
              trong thư viện ảnh riêng của bạn.
            </p>
            <div className="hero__actions">
              <Link to={primaryTo} className="btn btn--primary btn--lg">
                {primaryLabel}
                <Icon name="arrowRight" size={18} />
              </Link>
              <a href="#quy-trinh" className="btn btn--ghost btn--lg">
                Xem quy trình
              </a>
            </div>
          </div>
          <div className="card hero__visual">
            <PipelineIllustration />
          </div>
        </section>

        <section id="quy-trinh" className="landing__inner landing-section" aria-labelledby="steps-title">
          <h2 id="steps-title" className="landing-section__title">
            Quy trình xử lý một ảnh
          </h2>
          <p className="landing-section__text">
            Xử lý ảnh diễn ra ở trình duyệt; Backend chỉ cấp quyền tải lên và xác minh kết quả.
          </p>
          <ol className="steps">
            {STEPS.map((step, index) => (
              <li key={step.title} className="card step">
                <span className="step__num" aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="landing__inner landing-section" aria-labelledby="features-title">
          <h2 id="features-title" className="landing-section__title">
            Lợi ích thực tế
          </h2>
          <div className="features">
            {FEATURES.map((feature) => (
              <article key={feature.title} className="card feature">
                <span className="feature__icon" aria-hidden="true">
                  <Icon name={feature.icon} size={22} />
                </span>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing__inner landing-section">
          <div className="landing__cta">
            <div>
              <h2>Sẵn sàng thử với ảnh của bạn?</h2>
              <p>Đăng nhập bằng tài khoản Google để bắt đầu.</p>
            </div>
            <Link to={primaryTo} className="btn btn--lg">
              {primaryLabel}
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing__footer">
        <div className="landing__inner">
          <span>Image Processing — đồ án Điện toán đám mây</span>
          <span>React · Firebase Authentication · FastAPI · Cloudinary · Firestore</span>
        </div>
      </footer>
    </div>
  );
}
