import { useEffect, useRef } from 'react';
import { CropOverlay } from './CropOverlay';

/**
 * Vùng xem ảnh ở giữa Editor. `paint(canvas)` vẽ nội dung (ảnh xem trước đã áp chỉnh sửa, hoặc ảnh gốc khi so sánh).
 * Kích thước hiển thị = kích thước ảnh × zoom; buffer canvas là bản xem trước (đã thu nhỏ) nên thao tác vẫn nhanh.
 * `onViewport({width, height})` báo kích thước vùng chứa để tính "Vừa màn hình".
 */
export function EditorCanvas({ paint, displayWidth, displayHeight, zoom, crop, onCropChange, onViewport, label, disabled }) {
  const canvasRef = useRef(null);
  const viewportRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const id = requestAnimationFrame(() => paint(canvas));
    return () => cancelAnimationFrame(id);
  }, [paint]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      onViewport({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onViewport]);

  const w = Math.max(1, Math.round(displayWidth * zoom));
  const h = Math.max(1, Math.round(displayHeight * zoom));
  return (
    <div className="editor-stage" ref={viewportRef}>
      <div className="editor-stage__frame" style={{ width: w, height: h }}>
        <canvas ref={canvasRef} className="editor-stage__canvas" style={{ width: w, height: h }} role="img" aria-label={label} />
        {crop && (
          <CropOverlay
            rect={crop.rect}
            ratio={crop.ratio}
            width={displayWidth}
            height={displayHeight}
            scale={zoom}
            onChange={onCropChange}
            disabled={disabled}
          />
        )}
      </div>
    </div>
  );
}
