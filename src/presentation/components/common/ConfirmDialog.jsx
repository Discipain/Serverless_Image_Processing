import { useEffect, useId, useRef } from 'react';

/**
 * Hộp thoại xác nhận thao tác nguy hiểm (vd xóa ảnh). Modal đơn giản, không phụ thuộc thư viện ngoài.
 *  - Mở ra thì focus vào nút "Hủy" (an toàn mặc định); Esc hoặc bấm nền = Hủy (trừ khi đang xử lý).
 *  - `busy`: hiện trạng thái đang xử lý, vô hiệu hóa CẢ HAI nút để không gửi request trùng và không đóng giữa chừng.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Xác nhận',
  busyLabel = 'Đang xử lý…',
  cancelLabel = 'Hủy',
  busy = false,
  onConfirm,
  onCancel,
}) {
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);

  // Ghi nhớ phần tử đang focus khi mở, trả focus lại khi đóng (nếu phần tử đó còn trong trang).
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
    };
  }, [open]);

  // Đang xử lý: cả hai nút bị vô hiệu => giữ focus trên hộp thoại thay vì rơi về <body>.
  useEffect(() => {
    if (open && busy) dialogRef.current?.focus();
  }, [open, busy]);

  useEffect(() => {
    if (!open) return undefined;
    if (!busy) cancelRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onCancel?.();
      // Giữ focus trong hộp thoại (focus trap) khi nhấn Tab / Shift+Tab.
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = [...dialogRef.current.querySelectorAll('button:not([disabled])')];
        if (focusable.length === 0) {
          event.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        } else if (!dialogRef.current.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="confirm-dialog__backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel?.();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        aria-busy={busy ? 'true' : undefined}
      >
        <h2 id={titleId} className="confirm-dialog__title">
          {title}
        </h2>
        <p id={messageId} className="confirm-dialog__message">
          {message}
        </p>
        <div className="confirm-dialog__actions">
          <button ref={cancelRef} type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn--danger" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
