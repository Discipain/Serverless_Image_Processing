import { useEffect, useId, useRef, useState } from 'react';

/**
 * <img> hiển thị một Blob/File trong bộ nhớ trình duyệt. Object URL được tạo trong effect, gán thẳng vào thẻ qua ref
 * và giải phóng (revokeObjectURL) khi đổi blob hoặc unmount — an toàn với StrictMode (effect chạy lại thì tạo URL mới).
 */
export function BlobImage({ blob, alt, className }) {
  const ref = useRef(null);
  useEffect(() => {
    const img = ref.current;
    if (!img || !(blob instanceof Blob)) return undefined;
    const url = URL.createObjectURL(blob);
    img.src = url;
    return () => {
      img.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return <img ref={ref} alt={alt} className={className} decoding="async" />;
}

/**
 * So sánh Trước / Sau trong PHIÊN upload hiện tại.
 *  - `before`: File gốc người dùng chọn (không được lưu lên cloud — chỉ còn trong bộ nhớ trình duyệt).
 *  - `after` : Blob WebP đã nén.
 * Không bao giờ dùng biến thể khác làm "Trước". Thiếu một trong hai => không hiển thị.
 */
export function ImageComparison({ before, after, beforeLabel = 'Trước', afterLabel = 'Sau' }) {
  const [mode, setMode] = useState('slider');
  const [split, setSplit] = useState(50);
  const rangeId = useId();

  if (!(before instanceof Blob) || !(after instanceof Blob)) return null;

  return (
    <div className="compare">
      <div className="compare__toolbar">
        <div className="segmented" role="group" aria-label="Kiểu so sánh">
          <button type="button" className="segmented__btn" aria-pressed={mode === 'slider'} onClick={() => setMode('slider')}>
            Thanh trượt
          </button>
          <button type="button" className="segmented__btn" aria-pressed={mode === 'side'} onClick={() => setMode('side')}>
            Cạnh nhau
          </button>
        </div>
        <span className="upload-status__muted">Chỉ xem được trong phiên tải lên này.</span>
      </div>

      {mode === 'slider' ? (
        <>
          <div className="compare__stage" style={{ '--split': `${split}%` }}>
            <BlobImage blob={before} alt={`${beforeLabel}: ảnh gốc`} />
            <BlobImage blob={after} className="compare__after" alt={`${afterLabel}: ảnh WebP đã nén`} />
            <span className="compare__divider" aria-hidden="true" />
            <span className="compare__tag compare__tag--before">{beforeLabel}</span>
            <span className="compare__tag compare__tag--after">{afterLabel}</span>
          </div>
          <label className="sr-only" htmlFor={rangeId}>
            Vị trí thanh so sánh
          </label>
          <input
            id={rangeId}
            className="compare__range"
            type="range"
            min={0}
            max={100}
            value={split}
            onChange={(event) => setSplit(Number(event.target.value))}
          />
        </>
      ) : (
        <div className="compare__side">
          <figure>
            <div className="compare__stage">
              <BlobImage blob={before} alt={`${beforeLabel}: ảnh gốc`} />
            </div>
            <figcaption>{beforeLabel}</figcaption>
          </figure>
          <figure>
            <div className="compare__stage">
              <BlobImage blob={after} alt={`${afterLabel}: ảnh WebP đã nén`} />
            </div>
            <figcaption>{afterLabel}</figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}
