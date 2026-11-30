import { useEffect, useId, useRef, useState } from 'react';
import { EXPORT_FORMATS, downloadFileName, exportFormat } from '../../../domain/editor/editorRules';
import { formatBytes } from '../../utils/format';
import { saveBlob } from '../../utils/saveBlob';
import { Icon } from '../common/Icon';

/**
 * Tải kết quả ĐANG chỉnh sửa về máy (không cần lưu lên Cloud). Mã hóa thật bằng Canvas (toBlob) ở độ phân giải đầy đủ, hiển thị
 * kích thước và dung lượng THẬT của file sẽ tải. JPG không có kênh trong suốt => tô nền trắng.
 * `getRaster()` trả về ảnh đầy đủ đã áp chỉnh sửa (chỉ tính khi hộp thoại mở).
 */
export function ExportDialog({ open, onClose, getRaster, encode, defaultName }) {
  const ids = { title: useId(), name: useId(), format: useId(), quality: useId() };
  const [format, setFormat] = useState('jpeg');
  const [quality, setQuality] = useState(90);
  const [name, setName] = useState(defaultName);
  const [result, setResult] = useState({ key: null, blob: null, error: null, width: null, height: null });
  const rasterRef = useRef(null);
  const dialogRef = useRef(null);
  const fmt = exportFormat(format);
  const key = `${format}|${fmt.lossy ? quality : ''}`;

  useEffect(() => {
    if (!open) {
      rasterRef.current = null; // giải phóng ảnh đầy đủ khi đóng
      return undefined;
    }
    dialogRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        rasterRef.current ??= getRaster();
        const blob = await encode(rasterRef.current, {
          mime: fmt.mime,
          quality: fmt.lossy ? quality / 100 : undefined,
          background: fmt.opaque ? '#ffffff' : null,
        });
        const { width, height } = rasterRef.current;
        if (!cancelled) setResult({ key, blob, error: null, width, height });
      } catch (error) {
        if (!cancelled) setResult({ key, blob: null, error: error?.message ?? 'Không xuất được ảnh.', width: null, height: null });
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, key, fmt, quality, encode, getRaster]);

  if (!open) return null;
  const ready = result.key === key && result.blob;

  return (
    <div className="confirm-dialog__backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} tabIndex={-1} className="confirm-dialog export-dialog" role="dialog" aria-modal="true" aria-labelledby={ids.title}>
        <h2 id={ids.title} className="confirm-dialog__title">
          Tải ảnh xuống
        </h2>
        <label className="field" htmlFor={ids.name}>
          <span className="field__label">Tên file</span>
          <input id={ids.name} className="field__input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span className="field__label" id={ids.format}>
            Định dạng
          </span>
          <div className="chip-group" role="group" aria-labelledby={ids.format}>
            {EXPORT_FORMATS.map((f) => (
              <button key={f.key} type="button" className="chip-btn" aria-pressed={format === f.key} onClick={() => setFormat(f.key)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        {fmt.lossy && (
          <label className="field" htmlFor={ids.quality}>
            <span className="field__label">Chất lượng: {quality}%</span>
            <input id={ids.quality} type="range" min={40} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
          </label>
        )}
        {fmt.opaque && <p className="editor-panel__hint">JPG không hỗ trợ nền trong suốt: vùng trong suốt sẽ có nền trắng.</p>}
        <p className="export-dialog__meta" aria-live="polite">
          {result.width ? `${result.width} × ${result.height} px` : '…'} ·{' '}
          {result.error && result.key === key ? <span className="text-danger">{result.error}</span> : ready ? formatBytes(result.blob.size) : 'Đang tính dung lượng…'}
        </p>
        <p className="export-dialog__file">{downloadFileName(name, format)}</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Đóng
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!ready}
            onClick={() => {
              saveBlob(result.blob, downloadFileName(name, format));
              onClose();
            }}
          >
            <Icon name="download" size={18} />
            Tải xuống
          </button>
        </div>
      </div>
    </div>
  );
}
