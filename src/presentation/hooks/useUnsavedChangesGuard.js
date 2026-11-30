import { useEffect } from 'react';

/**
 * Cảnh báo khi rời trang mà chưa lưu:
 *  - đóng tab / tải lại / gõ URL khác: sự kiện beforeunload của trình duyệt;
 *  - bấm link nội bộ (sidebar, nút quay lại dạng link): hỏi xác nhận trước khi React Router điều hướng.
 * Nút Back của trình duyệt trong cùng ứng dụng KHÔNG chặn được với BrowserRouter (giới hạn đã ghi trong Known Issues).
 */
export function useUnsavedChangesGuard(active, message = 'Ảnh đã chỉnh sửa chưa được lưu. Bạn có chắc muốn rời trang?') {
  useEffect(() => {
    if (!active) return undefined;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = message;
      return message;
    };
    const onClick = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('click', onClick, true); // capture: chạy trước React Router
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('click', onClick, true);
    };
  }, [active, message]);
}
