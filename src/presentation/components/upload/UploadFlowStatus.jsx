import { useEffect, useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { ERROR_CODE } from '../../../application/errors';
import { sumProcessedSize } from '../../../domain/models/image';
import { ROUTES, editorPath } from '../../constants/routes';
import { formatBytes, formatSavedPercent, remainingSeconds } from '../../utils/format';
import { MockBadge } from '../common/MockBadge';
import { Icon } from '../common/Icon';
import { ImageComparison } from './ImageComparison';

// Hai bộ chữ: MOCK (giữ NGUYÊN từng chữ của H4A) và REAL (Signed Upload, H4B-5). `mode` mặc định 'mock' để tương thích.
const STAGE_TEXT = {
  mock: {
    VALIDATING: 'Đang kiểm tra file…',
    COMPRESSING: 'Đang nén thành 3 bản WebP (thumbnail, medium, full) ngay trên trình duyệt…',
    UPLOADING: 'Đang upload giả lập (MOCK) 3 biến thể…',
    CONFIRMING: 'Đang xác nhận với Backend giả lập (MOCK)…',
  },
  real: {
    VALIDATING: 'Đang kiểm tra file…',
    COMPRESSING: 'Đang nén thành 3 bản WebP (thumbnail, medium, full) ngay trên trình duyệt…',
    AUTHORIZING: 'Đang xin quyền tải ảnh lên…',
    UPLOADING: 'Đang tải 3 phiên bản ảnh lên…',
    CONFIRMING: 'Đang lưu ảnh vào thư viện…',
  },
};

const RETRY_TEXT = {
  mock: {
    CONFIRMING: 'Thử lại xác nhận (không upload lại)',
    UPLOADING: 'Thử lại upload (MOCK)',
    COMPRESSING: 'Thử lại nén',
  },
  real: {
    CONFIRMING: 'Thử lại xác nhận (không upload lại)',
    UPLOADING: 'Thử lại upload (chỉ biến thể còn thiếu)',
    AUTHORIZING: 'Thử lại xin quyền tải ảnh lên',
    COMPRESSING: 'Thử lại nén',
  },
};

const ERROR_TITLE = {
  [ERROR_CODE.VALIDATION]: 'File hoặc dữ liệu không hợp lệ',
  [ERROR_CODE.UNAUTHENTICATED]: 'Chưa xác thực',
  [ERROR_CODE.FORBIDDEN]: 'Không có quyền',
  [ERROR_CODE.NETWORK]: 'Lỗi kết nối',
  [ERROR_CODE.QUOTA_EXCEEDED]: 'Gọi quá nhanh hoặc vượt hạn mức',
  [ERROR_CODE.CANCELLED]: 'Đã hủy',
  [ERROR_CODE.CONFIG]: 'Lỗi cấu hình',
};

// Tiêu đề theo `details.kind` của luồng Signed Upload (ưu tiên hơn tiêu đề theo code).
const KIND_TITLE = {
  GRANT_EXPIRED: 'Quyền upload đã hết hạn',
  AUTHORIZE_UNSUPPORTED: 'Hệ thống tải ảnh chưa sẵn sàng',
  SIGNED_UNAVAILABLE: 'Chức năng tải ảnh đang tạm tắt',
  ASSETS_NOT_FOUND: 'Chưa xác minh được ảnh đã tải lên',
  AUTH_CHANGED: 'Tài khoản đã thay đổi',
  SESSION_OWNER_MISMATCH: 'Phiên upload không thuộc tài khoản này',
};

const VARIANT_LABEL = { thumbnail: 'Thumbnail (≤200px)', medium: 'Medium (≤800px)', webp: 'Full WebP' };

function ModeBadge({ mode }) {
  return mode === 'real' ? null : <MockBadge />;
}

// Đếm ngược tới `notBefore`. Interval chỉ chạy khi còn thời gian; dọn khi hết giờ, khi đổi mốc hoặc khi unmount. KHÔNG gọi gì khi về 0.
function useRemainingSeconds(notBefore) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!Number.isFinite(notBefore) || Date.now() >= notBefore) return undefined;
    const id = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= notBefore) clearInterval(id);
    }, 250);
    return () => clearInterval(id);
  }, [notBefore]);
  return remainingSeconds(notBefore, now);
}

function Row({ label, children }) {
  return (
    <div className="upload-result__row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const dims = (v) => (v?.width && v?.height ? ` · ${v.width}×${v.height}` : '');

// Thứ tự các bước của luồng (dùng để hiển thị bước nào đã qua). Luồng chạy tuần tự nên suy ra từ bước hiện tại là đúng.
const STAGE_ORDER = {
  mock: ['VALIDATING', 'COMPRESSING', 'UPLOADING', 'CONFIRMING'],
  real: ['VALIDATING', 'COMPRESSING', 'AUTHORIZING', 'UPLOADING', 'CONFIRMING'],
};
const STAGE_SHORT = { VALIDATING: 'Kiểm tra', COMPRESSING: 'Nén', AUTHORIZING: 'Xin quyền', UPLOADING: 'Tải lên', CONFIRMING: 'Xác nhận' };

function StageSteps({ mode, stage }) {
  const order = STAGE_ORDER[mode] ?? STAGE_ORDER.mock;
  const current = order.indexOf(stage);
  return (
    <ol className="stage-steps" aria-label="Các bước xử lý">
      {order.map((key, index) => {
        const status = current < 0 ? '' : index < current ? 'done' : index === current ? 'current' : '';
        return (
          <li
            key={key}
            className={`stage-steps__item${status ? ` stage-steps__item--${status}` : ''}`}
            aria-current={status === 'current' ? 'step' : undefined}
          >
            {status === 'done' && <Icon name="check" size={14} />}
            {STAGE_SHORT[key]}
          </li>
        );
      })}
    </ol>
  );
}

function TechDetails({ children }) {
  return (
    <details className="tech-details">
      <summary>Chi tiết kỹ thuật</summary>
      <div className="tech-details__body">{children}</div>
    </details>
  );
}

function ProgressBlock({ state, mode, onCancel }) {
  const { stage, progress } = state;
  const real = mode === 'real';
  const showCancel = stage === 'UPLOADING' || stage === 'CONFIRMING' || (real && stage === 'AUTHORIZING');
  const loading = stage === 'COMPRESSING' || stage === 'CONFIRMING' || (real && stage === 'AUTHORIZING');
  const uploading = stage === 'UPLOADING' && Boolean(progress);
  return (
    <div className="upload-status" role="status" aria-live="polite">
      <div className="file-card">
        <div className="file-card__thumb" aria-hidden="true">
          <Icon name="image" size={28} />
        </div>
        <div className="file-card__body">
          <p className="upload-status__title">
            {STAGE_TEXT[mode]?.[stage] ?? 'Đang xử lý…'} <ModeBadge mode={mode} />
          </p>
          {state.fileName && (
            <p className="upload-status__muted">
              File: {state.fileName}
              {Number.isFinite(state.fileSize) ? ` · ${formatBytes(state.fileSize)} (ảnh gốc)` : ''}
            </p>
          )}
          <StageSteps mode={mode} stage={stage} />
          {uploading && (
            <>
              <progress className="upload-status__bar" max={100} value={progress.overallPercent} aria-label={real ? 'Tiến độ upload' : 'Tiến độ upload giả lập'} />
              <p className="upload-status__muted">
                {real ? 'Tiến độ upload' : 'Tiến độ giả lập (MOCK)'}: {progress.overallPercent}%
                {progress.variant ? ` · đang gửi ${VARIANT_LABEL[progress.variant] ?? progress.variant}: ${progress.variantPercent}%` : ''}
              </p>
            </>
          )}
          {loading && (
            <>
              <div className="progress-indeterminate" aria-hidden="true" />
              <p className="sr-only">Vui lòng chờ…</p>
            </>
          )}
          {state.variants && (
            <ul className="variant-list" aria-label="Kết quả xử lý các biến thể">
              {Object.keys(VARIANT_LABEL).map((key) => {
                // Chỉ biến thể ĐANG gửi được đánh dấu (dữ liệu tiến độ thật chỉ có biến thể hiện tại).
                const active = uploading && progress.variant === key;
                return (
                  <li key={key} className={`variant-list__item${active ? ' variant-list__item--active' : ''}`}>
                    <span className="variant-list__meta">
                      {VARIANT_LABEL[key]}: {formatBytes(state.variants[key]?.bytes ?? 0)}
                      {dims(state.variants[key])}
                    </span>
                    {active && <span className="variant-list__label">Đang gửi {progress.variantPercent}%</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {showCancel && (
            <div className="upload-status__actions">
              <button type="button" className="btn btn--ghost" onClick={onCancel}>
                Hủy
              </button>
            </div>
          )}
          {!real && state.imageId && (
            <TechDetails>
              <p className="upload-status__muted">
                imageId (tạo một lần trước khi nén): <code>{state.imageId}</code>
              </p>
            </TechDetails>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, accent = false }) {
  return (
    <div className={`result-metric${accent ? ' result-metric--accent' : ''}`}>
      <div className="result-metric__label">{label}</div>
      <div className="result-metric__value">{value}</div>
    </div>
  );
}

function ResultBlock({ result, onReset }) {
  const inRouter = useInRouterContext();
  const { file, processed, assets, confirm, imageId } = result;
  const blobs = processed.blobs;
  const total = sumProcessedSize({ thumbnail: blobs.thumbnail.size, medium: blobs.medium.size, webp: blobs.webp.size });
  const saved = formatSavedPercent(file.size, total);
  return (
    <div className="upload-result" role="status">
      <h2 className="upload-result__title">
        <Icon name="check" size={22} />
        Hoàn tất (MOCK) <MockBadge />
      </h2>
      <p className="mock-banner">
        Đây là kết quả GIẢ LẬP: không có ảnh nào được gửi lên Cloudinary và không có gì được ghi vào Firestore.
      </p>
      <div className="upload-result__layout">
        <ImageComparison before={file} after={blobs.webp} beforeLabel="Gốc" afterLabel="WebP full" />
        <div className="result-metrics">
          <Metric label="Ảnh gốc" value={formatBytes(file.size)} />
          <Metric label="Full WebP" value={formatBytes(blobs.webp.size)} />
          <Metric label="Kích thước" value={`${processed.width}×${processed.height}`} />
          <Metric label="Thời gian nén" value={`${processed.processingMs} ms`} />
          <Metric label="Tiết kiệm (cục bộ, 3 biến thể)" value={saved ?? '—'} accent={Boolean(saved)} />
        </div>
      </div>
      <TechDetails>
        <dl className="upload-result__list">
          <Row label="imageId"><code>{imageId}</code></Row>
          <Row label="Trạng thái">DONE (do Backend GIẢ LẬP xác nhận — không phải Backend thật)</Row>
          <Row label="File gốc">{file.name} · {formatBytes(file.size)} · {processed.width}×{processed.height}</Row>
          {Object.keys(VARIANT_LABEL).map((key) => (
            <Row key={key} label={VARIANT_LABEL[key]}>
              {formatBytes(blobs[key].size)} · URL giả: <code>{assets[key].secureUrl}</code> · public_id giả: <code>{assets[key].publicId}</code>
            </Row>
          ))}
          <Row label="Thời gian nén">{processed.processingMs} ms</Row>
          <Row label="Tiết kiệm (tính cục bộ)">
            {saved ?? '—'} <span className="upload-status__muted">(tổng 3 biến thể so với file gốc; không phải số của Backend)</span>
          </Row>
          <Row label="savedPercent từ Backend giả">
            {confirm.savedPercent === null ? 'không có (Backend không trả)' : `${confirm.savedPercent}% (MOCK tính từ originalSize và processedSize)`}
          </Row>
        </dl>
        <p className="upload-status__muted">Các URL ở trên chỉ là chuỗi giả lập, không tồn tại trên Cloudinary và không được mở.</p>
      </TechDetails>
      <div className="upload-status__actions">
        <button type="button" className="btn btn--primary" onClick={onReset}>
          Tải ảnh khác
        </button>
        {imageId && inRouter && (
          <Link className="btn btn--ghost" to={editorPath(imageId)}>
            Chỉnh sửa ảnh này
          </Link>
        )}
      </div>
    </div>
  );
}

// Kết quả REAL: chỉ hiển thị khi use case đã nhận DONE hợp lệ từ Backend. Không hiển thị chữ ký, token, session hay response authorize.
function RealResultBlock({ result, onReset }) {
  const { file, processed, confirm } = result;
  const blobs = processed.blobs;
  const existing = Array.isArray(result.existingVariants) ? result.existingVariants : [];
  return (
    <div className="upload-result" role="status">
      <h2 className="upload-result__title">
        <Icon name="check" size={22} />
        Hoàn tất
      </h2>
      <p className="upload-status__muted">Ảnh đã được tối ưu và lưu vào thư viện của bạn.</p>
      <div className="upload-result__layout">
        <ImageComparison before={file} after={blobs.webp} beforeLabel="Gốc" afterLabel="WebP full" />
        <div className="result-metrics">
          <Metric label="Ảnh gốc" value={formatBytes(file.size)} />
          <Metric label="Full WebP" value={formatBytes(blobs.webp.size)} />
          <Metric label="Kích thước" value={`${processed.width}×${processed.height}`} />
          <Metric label="Thời gian nén" value={`${processed.processingMs} ms`} />
          <Metric
            label="Tiết kiệm dung lượng"
            value={confirm.savedPercent === null ? '—' : `${confirm.savedPercent}%`}
            accent={confirm.savedPercent !== null}
          />
        </div>
      </div>
      <dl className="upload-result__list">
        <Row label="Tên ảnh">{file.name}</Row>
        {Object.keys(VARIANT_LABEL).map((key) => (
          <Row key={key} label={VARIANT_LABEL[key]}>{formatBytes(blobs[key].size)}</Row>
        ))}
      </dl>
      {existing.length > 0 && (
        <p className="upload-status__muted">
          Phiên bản {existing.join(', ')} đã có sẵn từ lần tải trước; ảnh vẫn được lưu thành công.
        </p>
      )}
      <div className="upload-status__actions">
        <Link className="btn btn--primary" to={ROUTES.gallery}>
          Xem thư viện ảnh
        </Link>
        {result.imageId && (
          <Link className="btn btn--ghost" to={editorPath(result.imageId)}>
            Chỉnh sửa ảnh này
          </Link>
        )}
        <button type="button" className="btn btn--ghost" onClick={onReset}>
          Tải ảnh khác
        </button>
      </div>
    </div>
  );
}

// Nút "Thử lại": bị vô hiệu hóa trong thời gian Backend yêu cầu chờ (Retry-After). Hết giờ chỉ MỞ nút, KHÔNG tự gửi request.
function RetryButton({ label, notBefore, onClick }) {
  const wait = useRemainingSeconds(notBefore);
  return (
    <button type="button" className="btn btn--primary" onClick={onClick} disabled={wait > 0}>
      {wait > 0 ? `${label} (chờ ${wait} giây)` : label}
    </button>
  );
}

function ErrorBlock({ error, mode, onRetry, onRestart, onReset }) {
  const real = mode === 'real';
  const title = KIND_TITLE[error.kind] ?? ERROR_TITLE[error.code] ?? 'Không hoàn tất được';
  const retryLabel = RETRY_TEXT[mode]?.[error.stage] ?? 'Thử lại';
  const orphan = error.uploadedVariants.length;
  return (
    <div className="upload-status upload-status--error" role="alert">
      <p className="upload-status__title">
        <Icon name="alert" size={20} />
        {title} <ModeBadge mode={mode} />
      </p>
      <p>{error.message}</p>
      {error.stage === 'UPLOADING' && orphan > 0 && (
        <p className="upload-status__muted">
          {real
            ? `Đã tải lên ${orphan}/3 phiên bản (${error.uploadedVariants.join(', ')}) nhưng ảnh chưa được lưu. Hãy thử lại.`
            : `${orphan} biến thể đã “upload” giả lập (${error.uploadedVariants.join(', ')}). Với Cloudinary thật, đây sẽ là ảnh mồ côi cần Backend xử lý.`}
        </p>
      )}
      {error.stage === 'CONFIRMING' && !real && (
        <p className="upload-status__muted">Ảnh chưa được coi là hoàn tất (chưa DONE). Các biến thể đã “upload” được giữ lại; thử lại chỉ gửi xác nhận, dùng lại cùng imageId.</p>
      )}
      {error.stage === 'CONFIRMING' && real && error.retryable && (
        <p className="upload-status__muted">
          Ảnh chưa được lưu xong. Bấm thử lại để hoàn tất — không cần tải ảnh lên lại.
        </p>
      )}
      {real && error.code === ERROR_CODE.CANCELLED && error.kind !== 'AUTH_CHANGED' && (
        <p className="upload-status__muted">
          Yêu cầu đã gửi đi trước khi hủy vẫn có thể được hệ thống xử lý.
        </p>
      )}
      {error.retryAfterSeconds && (
        <p className="upload-status__muted">Vui lòng chờ khoảng {error.retryAfterSeconds} giây trước khi thử lại.</p>
      )}
      {error.imageId && (
        <p className="upload-status__muted">
          Mã tham chiếu: <code>{error.imageId}</code>
        </p>
      )}
      <div className="upload-status__actions">
        {error.retryable && <RetryButton label={retryLabel} notBefore={error.retryNotBefore ?? null} onClick={onRetry} />}
        {error.restartable && (
          <button type="button" className="btn btn--primary" onClick={onRestart}>
            Bắt đầu lại (phiên upload mới)
          </button>
        )}
        <button type="button" className="btn btn--ghost" onClick={onReset}>
          Chọn ảnh khác
        </button>
      </div>
    </div>
  );
}

/** Hiển thị trạng thái của luồng upload theo state của uploadFlowReducer. Idle: không hiển thị gì. `mode`: 'mock' (mặc định) | 'real'. */
export function UploadFlowStatus({ state, mode = 'mock', onRetry, onRestart, onCancel, onReset }) {
  if (state.phase === 'running') return <ProgressBlock state={state} mode={mode} onCancel={onCancel} />;
  if (state.phase === 'done' && state.result) {
    return mode === 'real' ? <RealResultBlock result={state.result} onReset={onReset} /> : <ResultBlock result={state.result} onReset={onReset} />;
  }
  if (state.phase === 'error' && state.error) {
    return <ErrorBlock error={state.error} mode={mode} onRetry={onRetry} onRestart={onRestart} onReset={onReset} />;
  }
  return null;
}
