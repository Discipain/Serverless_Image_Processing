import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import { createEditorSession } from '../../../application/editor/createEditorSession';
import { buildEditedFile } from '../../../application/editor/buildEditedFile';
import { ASPECT_RATIOS, PREVIEW_MAX_EDGE, baseName } from '../../../domain/editor/editorRules';
import { DEFAULT_ADJUSTMENTS, isNeutral, renderEdits } from '../../../domain/editor/pixelOps';
import { initialCropRect } from '../../../domain/editor/raster';
import { ROUTES } from '../../constants/routes';
import { useEditorServices } from '../../hooks/useEditorServices';
import { useUploadServices } from '../../hooks/useUploadServices';
import { useUploadFlow } from '../../hooks/useUploadFlow';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { Icon } from '../common/Icon';
import { MockBadge } from '../common/MockBadge';
import { EditorCanvas } from './EditorCanvas';
import { AdjustPanel, CropPanel, FilterPanel, ResizePanel, TransformPanel } from './EditorPanels';
import { ExportDialog } from './ExportDialog';
import { SaveStatus } from './SaveStatus';

const TOOLS = [
  { key: 'crop', label: 'Cắt', icon: 'crop' },
  { key: 'transform', label: 'Xoay / Lật', icon: 'rotateRight' },
  { key: 'resize', label: 'Kích thước', icon: 'resize' },
  { key: 'adjust', label: 'Điều chỉnh', icon: 'sliders' },
  { key: 'filter', label: 'Bộ lọc', icon: 'filter' },
];
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 4;
// Nhường một nhịp cho trình duyệt vẽ trạng thái đang xuất (setTimeout vẫn chạy khi tab ở nền, khác requestAnimationFrame).
const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 30));
// Thiết bị ít RAM (navigator.deviceMemory <= 4 GB): giảm ngân sách bộ nhớ của Undo.
const historyBudget = () =>
  typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory <= 4 ? 128 * 1024 * 1024 : undefined;

/**
 * Không gian chỉnh sửa một ảnh đã giải mã.
 * @param {{source: {raster: object, name: string, sourceImageId: string|null, downscaled?: boolean, sourceWidth?: number, sourceHeight?: number}, onReplace?: () => void}} props
 */
export function EditorWorkspace({ source, onReplace }) {
  const navigate = useNavigate();
  const services = useEditorServices();
  const uploadServices = useUploadServices();
  const imaging = services.imaging;
  const [session] = useState(() => createEditorSession({ raster: source.raster, resize: imaging.resize, maxBytes: historyBudget() }));
  const disposeTimer = useRef(null);
  useEffect(() => {
    clearTimeout(disposeTimer.current); // StrictMode gắn lại ngay: không giải phóng
    return () => {
      disposeTimer.current = setTimeout(() => session.dispose(), 0);
    };
  }, [session]);

  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [draft, setDraftState] = useState(null); // thông số đang kéo, chưa ghi Undo
  const draftRef = useRef(null);
  const setDraft = useCallback((value) => {
    draftRef.current = value;
    setDraftState(value);
  }, []);
  const params = draft ?? snap.params;
  const [tool, setTool] = useState('adjust');
  const [compare, setCompare] = useState(false);
  const [zoom, setZoom] = useState({ mode: 'fit', value: 1 });
  const [viewport, setViewport] = useState(null);
  const [crop, setCrop] = useState(null); // { base, ratioKey, rect } — chỉ hợp lệ khi base === ảnh hiện tại
  const [exportOpen, setExportOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const upload = useUploadFlow();
  const saving = preparing || upload.state.phase === 'running';
  const saveTarget = useRef(null);
  const uploadUnavailable = uploadServices.mode === 'invalid';
  const demo = uploadServices.mode === 'mock' || services.isMock;

  useUnsavedChangesGuard(snap.dirty || saving);

  // Đánh dấu đã lưu CHỈ khi luồng upload trả DONE (Backend xác nhận), đúng phiên bản đã gửi đi (kể cả sau khi Thử lại).
  useEffect(() => {
    if (upload.state.phase === 'done' && saveTarget.current) {
      session.markSaved(saveTarget.current);
      saveTarget.current = null;
    }
  }, [upload.state.phase, session]);
  // Lưu lỗi rồi người dùng sửa tiếp: Thử lại sẽ gửi bản CŨ => ẩn Thử lại, yêu cầu bấm Lưu ảnh để lưu bản mới nhất.
  const [savingEntry, setSavingEntry] = useState(null);
  const staleRetry = upload.state.phase === 'error' && savingEntry !== null && savingEntry !== snap.entry;

  // ---- xem trước ----
  const preview = useMemo(() => imaging.preview(snap.base, PREVIEW_MAX_EDGE), [imaging, snap.base]);
  const before = useMemo(() => imaging.preview(session.original, PREVIEW_MAX_EDGE), [imaging, session]);
  const thumb = useMemo(() => imaging.preview(snap.base, 96), [imaging, snap.base]);
  const shown = compare ? session.original : snap.base;
  const paint = useCallback(
    (canvas) => imaging.paint(canvas, compare ? before.raster : renderEdits(preview.raster, params, { scale: preview.scale })),
    [imaging, compare, before, preview, params],
  );
  const fitZoom = viewport ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, (viewport.width - 32) / shown.width, (viewport.height - 32) / shown.height)) : 1;
  const zoomValue = zoom.mode === 'fit' ? fitZoom : zoom.value;
  const setZoomBy = (factor) => setZoom({ mode: 'manual', value: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomValue * factor)) });

  // ---- crop ----
  const activeCrop = tool === 'crop' && !compare ? (crop?.base === snap.base ? crop : { base: snap.base, ratioKey: 'free', rect: initialCropRect(snap.width, snap.height, null) }) : null;
  const cropRatio = ASPECT_RATIOS.find((r) => r.key === activeCrop?.ratioKey)?.ratio ?? null;

  // ---- thao tác (bị khóa khi đang lưu) ----
  const run = (fn) => {
    if (saving) return;
    try {
      setNotice(null);
      fn();
    } catch (error) {
      setNotice({ kind: 'error', message: error?.message ?? 'Thao tác không thực hiện được.' });
    }
  };
  const commitDraft = useCallback(() => {
    const d = draftRef.current;
    if (!d) return;
    setDraft(null);
    session.setParams(d);
  }, [session, setDraft]);
  // Undo/Redo bỏ thông số đang kéo dở (chưa thành một bước).
  const undo = () =>
    run(() => {
      setDraft(null);
      session.undo();
    });
  const redo = () =>
    run(() => {
      setDraft(null);
      session.redo();
    });

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        setDraft(null);
        session.undo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        setDraft(null);
        session.redo();
      }
    };
    if (saving || exportOpen) return undefined; // không đổi ảnh khi đang lưu hoặc khi hộp thoại tải xuống đang mở
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session, saving, exportOpen, setDraft]);

  // ---- lưu: dùng lại đúng pipeline upload hiện có (signed ở REAL), luôn là ảnh MỚI với imageId mới ----
  async function save() {
    if (saving || uploadUnavailable) return;
    commitDraft();
    setPreparing(true);
    setNotice(null);
    try {
      await yieldToBrowser();
      const current = session.getSnapshot(); // sau commitDraft: đúng phiên bản sẽ lưu
      const file = await buildEditedFile({
        raster: renderEdits(current.base, current.params, { scale: 1 }),
        sourceName: source.name,
        encode: imaging.encode,
      });
      saveTarget.current = current.entry;
      setSavingEntry(current.entry);
      setPreparing(false);
      if (upload.state.phase !== 'idle') upload.reset(); // bỏ kết quả/lỗi của lần lưu trước
      upload.selectFile(file);
    } catch (error) {
      setPreparing(false);
      setNotice({ kind: 'error', message: error?.message ?? 'Không xuất được ảnh để lưu.' });
    }
  }

  const getFullRaster = useCallback(() => renderEdits(snap.base, params, { scale: 1 }), [snap.base, params]);
  const closeExport = useCallback(() => setExportOpen(false), []);

  function back() {
    if ((snap.dirty || saving) && !window.confirm('Ảnh đã chỉnh sửa chưa được lưu. Bạn có chắc muốn rời trang?')) return;
    if (source.sourceImageId) navigate(ROUTES.gallery);
    else if (onReplace) onReplace();
    else navigate(ROUTES.gallery);
  }

  const busy = saving;
  return (
    <section className="editor" aria-labelledby="editor-title">
      <header className="editor__top">
        <button type="button" className="btn btn--ghost btn--icon" onClick={back} aria-label="Quay lại">
          <Icon name="arrowLeft" />
        </button>
        <div className="editor__name">
          <h1 id="editor-title" title={source.name}>
            {source.name}
          </h1>
          <p>
            {snap.width} × {snap.height} px{snap.dirty ? ' · Chưa lưu' : ''} {demo && <MockBadge />}
          </p>
        </div>
        <div className="editor__actions">
          <button type="button" className="btn btn--ghost" onClick={() => setExportOpen(true)} disabled={busy}>
            <Icon name="download" size={18} />
            <span className="editor__btn-label">Tải xuống</span>
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={busy || uploadUnavailable} aria-busy={busy ? 'true' : undefined}>
            {busy ? <span className="spinner spinner--sm" aria-hidden="true" /> : <Icon name="save" size={18} />}
            <span className="editor__btn-label">{busy ? 'Đang lưu…' : 'Lưu ảnh'}</span>
          </button>
        </div>
      </header>

      {source.downscaled && (
        <p className="notice" role="note">
          <Icon name="info" size={18} />
          <span>
            Ảnh gốc {source.sourceWidth} × {source.sourceHeight} px vượt giới hạn chỉnh sửa nên được thu nhỏ còn {source.raster.width} × {source.raster.height} px.
          </span>
        </p>
      )}
      {uploadUnavailable && (
        <p className="notice notice--error" role="alert">
          Chưa lưu được lên thư viện: {uploadServices.configError?.message ?? 'cấu hình tải ảnh chưa đúng.'} Bạn vẫn có thể tải ảnh về máy.
        </p>
      )}
      {notice && (
        <p className={`notice notice--${notice.kind}`} role="alert">
          {notice.message}
        </p>
      )}
      <SaveStatus
        preparing={preparing}
        state={upload.state}
        isMock={uploadServices.mode === 'mock'}
        stale={staleRetry}
        onRetry={upload.retry}
        onRestart={upload.restart}
        onDismiss={() => {
          saveTarget.current = null;
          setSavingEntry(null);
          upload.reset();
        }}
      />

      <div className="editor__body">
        <nav className="editor__tools" aria-label="Công cụ chỉnh sửa">
          {TOOLS.map((t) => (
            <button
              key={t.key}
              type="button"
              className="editor-tool"
              aria-pressed={tool === t.key}
              onClick={() => {
                commitDraft();
                setTool(t.key);
              }}
              disabled={busy}
            >
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        <EditorCanvas
          paint={paint}
          displayWidth={shown.width}
          displayHeight={shown.height}
          zoom={zoomValue}
          crop={activeCrop ? { rect: activeCrop.rect, ratio: cropRatio } : null}
          onCropChange={(rect) => setCrop({ ...activeCrop, rect })}
          onViewport={setViewport}
          label={compare ? 'Ảnh gốc trước khi chỉnh sửa' : 'Ảnh đang chỉnh sửa'}
          disabled={busy}
        />

        <aside className="editor__panel" aria-label="Thông số">
          {tool === 'crop' && activeCrop && (
            <CropPanel
              ratioKey={activeCrop.ratioKey}
              rect={activeCrop.rect}
              onRatio={(ratioKey) => {
                const ratio = ASPECT_RATIOS.find((r) => r.key === ratioKey)?.ratio ?? null;
                setCrop({ base: snap.base, ratioKey, rect: initialCropRect(snap.width, snap.height, ratio) });
              }}
              onApply={() => run(() => session.crop(activeCrop.rect))}
              onCancel={() => {
                setCrop(null);
                setTool('adjust');
              }}
              disabled={busy}
            />
          )}
          {tool === 'crop' && compare && <p className="editor-panel__hint">Tắt chế độ so sánh để cắt ảnh.</p>}
          {tool === 'transform' && <TransformPanel onRotate={(d) => run(() => session.rotate(d))} onFlip={(a) => run(() => session.flip(a))} disabled={busy} />}
          {tool === 'resize' && (
            <ResizePanel key={`${snap.width}x${snap.height}`} width={snap.width} height={snap.height} onApply={(w, h) => run(() => session.resize(w, h))} disabled={busy} />
          )}
          {tool === 'adjust' && (
            <AdjustPanel
              adjustments={params.adjustments}
              onDraft={(key, value) => setDraft({ ...params, adjustments: { ...params.adjustments, [key]: value } })}
              onCommit={commitDraft}
              onResetAll={() => run(() => session.setParams({ ...params, adjustments: DEFAULT_ADJUSTMENTS }))}
              disabled={busy}
            />
          )}
          {tool === 'filter' && (
            <FilterPanel
              thumb={thumb}
              adjustments={params.adjustments}
              filter={params.filter}
              paint={imaging.paint}
              onSelect={(filter) => run(() => session.setParams({ ...params, filter }))}
              disabled={busy}
            />
          )}
        </aside>
      </div>

      <footer className="editor__bottom" aria-label="Điều khiển">
        <div className="editor__group">
          <button type="button" className="btn btn--ghost btn--icon" onClick={undo} disabled={busy || !snap.canUndo} aria-label="Hoàn tác (Ctrl+Z)" title="Hoàn tác (Ctrl+Z)">
            <Icon name="undo" />
          </button>
          <button type="button" className="btn btn--ghost btn--icon" onClick={redo} disabled={busy || !snap.canRedo} aria-label="Làm lại (Ctrl+Y)" title="Làm lại (Ctrl+Y)">
            <Icon name="redo" />
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => run(() => session.reset())} disabled={busy || (snap.base === session.original && isNeutral(params))}>
            Đặt lại tất cả
          </button>
        </div>
        <div className="editor__group">
          <button type="button" className="btn btn--ghost btn--icon" onClick={() => setZoomBy(1 / 1.25)} aria-label="Thu nhỏ">
            <Icon name="zoomOut" />
          </button>
          <span className="editor__zoom" aria-live="polite">
            {Math.round(zoomValue * 100)}%
          </span>
          <button type="button" className="btn btn--ghost btn--icon" onClick={() => setZoomBy(1.25)} aria-label="Phóng to">
            <Icon name="zoomIn" />
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setZoom({ mode: 'fit', value: 1 })} aria-pressed={zoom.mode === 'fit'}>
            <Icon name="fit" size={18} />
            <span className="editor__btn-label">Vừa màn hình</span>
          </button>
        </div>
        <div className="editor__group">
          <button type="button" className="btn btn--ghost" onClick={() => setCompare((v) => !v)} aria-pressed={compare}>
            <Icon name="compare" size={18} />
            {compare ? 'Đang xem: Trước' : 'Trước / Sau'}
          </button>
        </div>
      </footer>

      {/* Chỉ mount khi mở: mỗi lần mở là trạng thái mới, không bao giờ tải nhầm bản cũ. */}
      {exportOpen && (
        <ExportDialog
          open
          onClose={closeExport}
          getRaster={getFullRaster}
          encode={imaging.encode}
          defaultName={`${baseName(source.name).replace(/(-edited)+$/i, '')}-edited`}
        />
      )}
    </section>
  );
}
