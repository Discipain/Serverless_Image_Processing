import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { validateImageFile } from '../../domain/validators/validateImageFile';
import { ALLOWED_EXTENSIONS_LABEL, ALLOWED_TYPES, MAX_SIZE_BYTES } from '../../domain/constants/imageRules';
import { ROUTES } from '../constants/routes';
import { formatBytes } from '../utils/format';
import { useAuth } from '../hooks/useAuth';
import { useEditorServices } from '../hooks/useEditorServices';
import { useUploadServices } from '../hooks/useUploadServices';
import { EditorWorkspace } from '../components/editor/EditorWorkspace';
import { ErrorState } from '../components/common/ErrorState';
import { Icon } from '../components/common/Icon';
import { MockBadge } from '../components/common/MockBadge';
import '../../styles/editor.css';

/**
 * Image Editor.
 *   /editor            : chọn ảnh từ máy tính.
 *   /editor/:imageId   : mở ảnh đã lưu (REAL: GET /images/{imageId} -> bản WebP đầy đủ trên Cloudinary; MOCK: ảnh tải lên trong phiên).
 * Lưu luôn tạo ảnh MỚI (imageId mới) qua pipeline upload hiện có; ảnh nguồn không bị ghi đè hay xóa.
 */
export function EditorPage() {
  const { imageId } = useParams();
  return imageId ? <SavedImageEditor key={imageId} imageId={imageId} /> : <LocalImageEditor />;
}

function LocalImageEditor() {
  const services = useEditorServices();
  const [state, setState] = useState({ status: 'idle', source: null, error: null });

  async function openFile(file) {
    if (!file || state.status === 'decoding') return;
    const check = validateImageFile(file);
    if (!check.valid) {
      setState({ status: 'idle', source: null, error: check.message });
      return;
    }
    setState({ status: 'decoding', source: null, error: null });
    try {
      const decoded = await services.imaging.decode(file);
      setState({ status: 'ready', source: { ...decoded, name: file.name, sourceImageId: null }, error: null });
    } catch (error) {
      setState({ status: 'idle', source: null, error: error?.message ?? 'Không mở được ảnh.' });
    }
  }

  if (state.status === 'ready') {
    return <EditorWorkspace source={state.source} onReplace={() => setState({ status: 'idle', source: null, error: null })} />;
  }
  return <EditorStart onFile={openFile} busy={state.status === 'decoding'} error={state.error} />;
}

function EditorStart({ onFile, busy, error }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const uploadServices = useUploadServices();
  const services = useEditorServices();
  const demo = uploadServices.mode === 'mock' || services.isMock;
  return (
    <section aria-labelledby="editor-start-title">
      <header className="page-header page-header--row">
        <div>
          <h1 id="editor-start-title">Chỉnh sửa ảnh {demo && <MockBadge />}</h1>
          <p className="page-header__text">Cắt, xoay, chỉnh màu và áp bộ lọc ngay trên trình duyệt, rồi lưu thành bản mới hoặc tải về máy.</p>
        </div>
        <div className="page-header__actions">
          <Link to={ROUTES.gallery} className="btn btn--ghost">
            <Icon name="gallery" size={18} />
            Chọn từ thư viện
          </Link>
        </div>
      </header>
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      <div
        className={`dropzone${dragging ? ' dropzone--active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          onFile(e.dataTransfer?.files?.[0]);
        }}
      >
        <div className="dropzone__icon" aria-hidden="true">
          <Icon name="edit" size={28} />
        </div>
        <p className="dropzone__title">{busy ? 'Đang mở ảnh…' : 'Kéo thả ảnh vào đây hoặc bấm để chọn'}</p>
        <p className="dropzone__hint">
          Định dạng {ALLOWED_EXTENSIONS_LABEL} · Tối đa {formatBytes(MAX_SIZE_BYTES)}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_TYPES.join(',')}
          className="dropzone__input"
          aria-label="Chọn ảnh để chỉnh sửa"
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn btn--primary btn--lg" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Icon name="image" size={18} />
          Chọn ảnh từ máy
        </button>
        <p className="dropzone__hint">Ảnh được xử lý trên máy của bạn; chỉ khi bấm Lưu thì bản chỉnh sửa mới được tải lên.</p>
      </div>
    </section>
  );
}

function SavedImageEditor({ imageId }) {
  const services = useEditorServices();
  const { user, isMock: authIsMock } = useAuth();
  const ownerId = services.mode === 'real' && authIsMock ? null : (user?.uid ?? null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null, source: null, error: null });
  const key = `${ownerId}|${imageId}|${attempt}`;
  const enabled = services.mode !== 'invalid' && Boolean(ownerId);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    (async () => {
      try {
        const { blob, name } = await services.loadImage({ imageId, ownerId, variant: 'webp', signal: controller.signal });
        const decoded = await services.imaging.decode(blob);
        if (!controller.signal.aborted) setResult({ key, source: { ...decoded, name, sourceImageId: imageId }, error: null });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, source: null, error });
      }
    })();
    return () => controller.abort();
  }, [enabled, services, imageId, ownerId, key]);

  if (services.mode === 'invalid' || (services.mode === 'real' && authIsMock)) {
    return (
      <EditorError
        title="Chưa mở được ảnh đã lưu"
        error={services.configError ?? { message: 'Thư viện REAL cần đăng nhập Google thật.' }}
      />
    );
  }
  if (result.key !== key) {
    return (
      <section className="state" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Đang tải ảnh để chỉnh sửa…</p>
      </section>
    );
  }
  if (result.error) return <EditorError title="Không mở được ảnh để chỉnh sửa" error={result.error} onRetry={() => setAttempt((n) => n + 1)} />;
  return <EditorWorkspace source={result.source} />;
}

function EditorError({ title, error, onRetry }) {
  return (
    <section aria-labelledby="editor-error-title">
      <header className="page-header">
        <h1 id="editor-error-title">Chỉnh sửa ảnh</h1>
      </header>
      <ErrorState title={title} error={error} onRetry={onRetry} />
      <p>
        <Link to={ROUTES.gallery} className="btn btn--ghost">
          <Icon name="arrowLeft" size={18} />
          Về thư viện
        </Link>
      </p>
    </section>
  );
}
