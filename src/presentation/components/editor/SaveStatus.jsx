import { Link } from 'react-router';
import { imageDetailPath, editorPath } from '../../constants/routes';
import { Icon } from '../common/Icon';

const STAGE_TEXT = {
  VALIDATING: 'Đang kiểm tra ảnh…',
  COMPRESSING: 'Đang tạo 3 phiên bản WebP…',
  AUTHORIZING: 'Đang xin quyền tải ảnh lên…',
  UPLOADING: 'Đang tải ảnh lên…',
  CONFIRMING: 'Đang lưu vào thư viện…',
};

/**
 * Trạng thái lưu bản chỉnh sửa (dùng lại state của luồng upload hiện có). Chỉ báo thành công khi luồng trả DONE.
 * `isMock`: lưu ở chế độ demo (chỉ tồn tại trong phiên).
 */
export function SaveStatus({ preparing, state, isMock, stale = false, onRetry, onRestart, onDismiss }) {
  if (preparing) {
    return (
      <div className="editor-save editor-save--busy" role="status">
        <span className="spinner spinner--sm" aria-hidden="true" />
        Đang xuất ảnh đã chỉnh sửa…
      </div>
    );
  }
  if (state.phase === 'running') {
    const pct = state.stage === 'UPLOADING' ? (state.progress?.overallPercent ?? 0) : null;
    return (
      <div className="editor-save editor-save--busy" role="status" aria-live="polite">
        <span className="spinner spinner--sm" aria-hidden="true" />
        <span>{STAGE_TEXT[state.stage] ?? 'Đang lưu…'}</span>
        {pct !== null && (
          <>
            <progress className="editor-save__bar" max={100} value={pct} aria-label="Tiến độ tải lên" />
            <span>{pct}%</span>
          </>
        )}
      </div>
    );
  }
  if (state.phase === 'done' && state.result?.imageId) {
    const id = state.result.imageId;
    return (
      <div className="editor-save editor-save--done" role="status">
        <Icon name="check" size={18} />
        <span>{isMock ? 'Đã lưu bản chỉnh sửa mới (chế độ demo, chỉ trong phiên này).' : 'Đã lưu bản chỉnh sửa mới vào thư viện.'}</span>
        <Link to={imageDetailPath(id)} className="editor-save__link">
          Xem ảnh
        </Link>
        <Link to={editorPath(id)} className="editor-save__link">
          Mở bản đã lưu
        </Link>
        <button type="button" className="notice__dismiss" onClick={onDismiss} aria-label="Ẩn thông báo">
          ×
        </button>
      </div>
    );
  }
  if (state.phase === 'error' && state.error) {
    const e = state.error;
    return (
      <div className="editor-save editor-save--error" role="alert">
        <Icon name="alert" size={18} />
        <span>Chưa lưu được: {e.message}</span>
        {stale && <span>Ảnh đã thay đổi sau lần lưu này. Bấm “Lưu ảnh” để lưu bản mới nhất.</span>}
        {!stale && e.retryable && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
            Thử lại
          </button>
        )}
        {!stale && e.restartable && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRestart}>
            Lưu lại từ đầu
          </button>
        )}
        <button type="button" className="notice__dismiss" onClick={onDismiss} aria-label="Ẩn thông báo">
          ×
        </button>
      </div>
    );
  }
  return null;
}
