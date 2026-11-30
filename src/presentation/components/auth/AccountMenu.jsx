import { useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { MockBadge } from '../common/MockBadge';
import { Icon } from '../common/Icon';

async function copyToClipboard(text) {
  if (!navigator.clipboard?.writeText) {
    throw new Error('Trình duyệt không hỗ trợ sao chép tự động (cần https hoặc localhost).');
  }
  await navigator.clipboard.writeText(text);
}

// Menu tài khoản: tên/email, UID (sao chép được). KHÔNG có công cụ lấy/sao chép Firebase ID token: token chỉ đi từ use case xác thực
// thẳng vào header Authorization của Backend client, không bao giờ hiện ra giao diện hay clipboard.
export function AccountMenu() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <details className="account">
      <summary className="btn btn--ghost account__toggle">
        <Icon name="copy" />
        <span className="tip-label">Tài khoản</span>
      </summary>
      <div className="account__panel">
        <AccountDetails />
      </div>
    </details>
  );
}

/** Nội dung tài khoản dùng chung cho menu ở sidebar và trang Hồ sơ (tên, email, UID, sao chép UID). */
export function AccountDetails({ showIdentity = true }) {
  const { user, isMock } = useAuth();
  const [feedback, setFeedback] = useState(null); // { ok: boolean, text: string } | null

  if (!user) return null;

  async function handleCopyUid() {
    try {
      await copyToClipboard(user.uid);
      setFeedback({ ok: true, text: 'Đã sao chép UID.' });
    } catch (error) {
      setFeedback({ ok: false, text: error.message || 'Không sao chép được UID.' });
    }
  }

  return (
    <>
      {showIdentity && (
        <>
          <p className="account__line">
            {isMock && <MockBadge />} <strong>{user.displayName || 'Chưa có tên hiển thị'}</strong>
          </p>
          <p className="account__line account__muted">{user.email || 'Không có email'}</p>
        </>
      )}

      <p className="account__label">UID</p>
      <code className="account__uid">{user.uid}</code>
      <button type="button" className="btn btn--ghost account__btn" onClick={handleCopyUid}>
        Sao chép UID
      </button>

      {feedback && (
        <p className={feedback.ok ? 'account__muted' : 'account__error'} role={feedback.ok ? 'status' : 'alert'}>
          {feedback.text}
        </p>
      )}
    </>
  );
}
