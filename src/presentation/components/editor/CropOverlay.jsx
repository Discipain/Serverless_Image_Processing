import { useRef } from 'react';
import { constrainCropRect } from '../../../domain/editor/raster';

const HANDLES = ['nw', 'ne', 'sw', 'se'];

/**
 * Khung crop kéo được, đặt chồng lên ảnh xem trước. `rect` theo pixel ẢNH (không phải pixel màn hình); `scale` = px màn hình / px ảnh.
 * Kéo thân khung = di chuyển; kéo 4 góc = đổi kích thước (giữ tỷ lệ nếu `ratio` khác null). Dùng Pointer Events nên chạy cả cảm ứng.
 */
export function CropOverlay({ rect, onChange, width, height, ratio, scale, disabled = false }) {
  const drag = useRef(null);

  function start(event, handle) {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { handle, startX: event.clientX, startY: event.clientY, rect };
  }

  function move(event) {
    const d = drag.current;
    if (!d) return;
    const dx = (event.clientX - d.startX) / scale;
    const dy = (event.clientY - d.startY) / scale;
    const r = d.rect;
    if (!d.handle) {
      onChange(constrainCropRect({ ...r, x: r.x + dx, y: r.y + dy }, width, height));
      return;
    }
    const west = d.handle.includes('w');
    const north = d.handle.includes('n');
    const next = {
      x: west ? r.x + dx : r.x,
      y: north ? r.y + dy : r.y,
      width: west ? r.width - dx : r.width + dx,
      height: north ? r.height - dy : r.height + dy,
    };
    onChange(constrainCropRect(next, width, height, { ratio, handle: d.handle }));
  }

  function end(event) {
    if (!drag.current) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    drag.current = null;
  }

  const style = { left: rect.x * scale, top: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
  return (
    <div className="crop-overlay" aria-hidden="true">
      <div
        className="crop-overlay__box"
        style={style}
        onPointerDown={(e) => start(e, null)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <span className="crop-overlay__grid" />
        {HANDLES.map((h) => (
          <span
            key={h}
            className={`crop-overlay__handle crop-overlay__handle--${h}`}
            onPointerDown={(e) => start(e, h)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        ))}
      </div>
    </div>
  );
}
