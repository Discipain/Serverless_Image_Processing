import { Component } from 'react';
import { Icon } from './Icon';

/**
 * Chặn lỗi render của MỘT trang để không làm trắng toàn bộ ứng dụng (sidebar vẫn dùng được).
 * AppLayout gắn `key` theo đường dẫn => chuyển trang là tự reset. Không nuốt lỗi: vẫn log ra console để debug.
 */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.reset = this.reset.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Lỗi hiển thị trang:', error, info?.componentStack);
  }

  reset() {
    this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="state state--error" role="alert">
        <div className="state__icon" aria-hidden="true">
          <Icon name="alert" size={26} />
        </div>
        <h2 className="state__title">Trang này gặp lỗi khi hiển thị</h2>
        <p className="state__text">
          {error?.message || 'Lỗi không xác định.'} Các trang khác vẫn dùng được từ thanh bên trái.
        </p>
        <div className="state__actions">
          <button type="button" className="btn btn--primary" onClick={this.reset}>
            Thử hiển thị lại
          </button>
          <a className="btn btn--ghost" href="/gallery">
            Về thư viện ảnh
          </a>
        </div>
      </div>
    );
  }
}
