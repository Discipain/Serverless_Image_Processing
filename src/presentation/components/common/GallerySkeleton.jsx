// Khung xương khi tải lần đầu: giữ đúng hình dạng lưới để không layout shift. Thông điệp vẫn đọc được bởi trình đọc màn hình.
export function GallerySkeleton({ message = 'Đang tải…', count = 8 }) {
  return (
    <div role="status" aria-live="polite">
      <p className="sr-only">{message}</p>
      <ul className="gallery-grid" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <li key={i} className="skeleton-card">
            <div className="skeleton skeleton-card__media" />
            <div className="skeleton-card__body">
              <div className="skeleton" style={{ height: 14, width: '70%' }} />
              <div className="skeleton" style={{ height: 12, width: '45%' }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
