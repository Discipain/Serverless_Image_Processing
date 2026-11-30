// DOMAIN — thao tác hình học trên raster RGBA thuần: { width, height, data: Uint8ClampedArray } (tương thích ImageData).
// Mọi hàm trả về raster MỚI, không sửa raster đầu vào. Crop/xoay/lật là phép sao chép pixel chính xác (không nội suy).

const isDim = (v) => Number.isInteger(v) && v >= 1;

export function createRaster(width, height, data) {
  if (!isDim(width) || !isDim(height)) throw new RangeError('Kích thước raster phải là số nguyên dương.');
  const size = width * height * 4;
  const pixels = data ?? new Uint8ClampedArray(size);
  if (!(pixels instanceof Uint8ClampedArray) || pixels.length !== size) throw new RangeError('Dữ liệu raster không khớp kích thước.');
  return { width, height, data: pixels };
}

export const rasterBytes = (r) => (r ? r.width * r.height * 4 : 0);

/** View 32-bit (1 phần tử = 1 pixel RGBA) để sao chép nhanh; data luôn căn lề 4 byte. */
function pixels32(r) {
  const d = r.data;
  return d.byteOffset % 4 === 0 ? new Uint32Array(d.buffer, d.byteOffset, r.width * r.height) : new Uint32Array(d.slice().buffer);
}

/** Làm tròn và kẹp vùng chọn vào trong ảnh; luôn ít nhất 1×1. */
export function clampRect(rect, width, height) {
  const x = Math.min(Math.max(0, Math.round(rect?.x ?? 0)), width - 1);
  const y = Math.min(Math.max(0, Math.round(rect?.y ?? 0)), height - 1);
  const w = Math.min(Math.max(1, Math.round(rect?.width ?? width)), width - x);
  const h = Math.min(Math.max(1, Math.round(rect?.height ?? height)), height - y);
  return { x, y, width: w, height: h };
}

export function cropRaster(r, rect) {
  const { x, y, width, height } = clampRect(rect, r.width, r.height);
  const out = createRaster(width, height);
  const rowBytes = width * 4;
  for (let row = 0; row < height; row += 1) {
    const start = ((y + row) * r.width + x) * 4;
    out.data.set(r.data.subarray(start, start + rowBytes), row * rowBytes);
  }
  return out;
}

/** Xoay 90°: 'right' = theo chiều kim đồng hồ, 'left' = ngược chiều. */
export function rotateRaster(r, direction) {
  if (direction !== 'left' && direction !== 'right') throw new RangeError('direction phải là "left" hoặc "right".');
  const { width: w, height: h } = r;
  const out = createRaster(h, w);
  const src = pixels32(r);
  const dst = pixels32(out);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      // right: (x, y) -> (h-1-y, x) ; left: (x, y) -> (y, w-1-x). Ảnh đích rộng h.
      const di = direction === 'right' ? x * h + (h - 1 - y) : (w - 1 - x) * h + y;
      dst[di] = src[y * w + x];
    }
  }
  return out;
}

/** Lật: 'horizontal' = trái↔phải, 'vertical' = trên↔dưới. */
export function flipRaster(r, axis) {
  if (axis !== 'horizontal' && axis !== 'vertical') throw new RangeError('axis phải là "horizontal" hoặc "vertical".');
  const { width: w, height: h } = r;
  const out = createRaster(w, h);
  const src = pixels32(r);
  const dst = pixels32(out);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const di = axis === 'horizontal' ? y * w + (w - 1 - x) : (h - 1 - y) * w + x;
      dst[di] = src[y * w + x];
    }
  }
  return out;
}

/**
 * Resize song tuyến (bilinear) — dùng khi không có Canvas (kiểm thử, môi trường không hỗ trợ). Trong trình duyệt, Infrastructure
 * dùng Canvas chất lượng cao; hàm này là bản tham chiếu đúng kích thước.
 */
export function resizeRasterBilinear(r, width, height) {
  const out = createRaster(width, height);
  const sx = r.width / width;
  const sy = r.height / height;
  const s = r.data;
  const d = out.data;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(r.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(r.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(r.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(r.width - 1, x0 + 1);
      const wx = fx - x0;
      const i00 = (y0 * r.width + x0) * 4;
      const i01 = (y0 * r.width + x1) * 4;
      const i10 = (y1 * r.width + x0) * 4;
      const i11 = (y1 * r.width + x1) * 4;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = s[i00 + c] + (s[i01 + c] - s[i00 + c]) * wx;
        const bottom = s[i10 + c] + (s[i11 + c] - s[i10 + c]) * wx;
        d[o + c] = top + (bottom - top) * wy;
      }
    }
  }
  return out;
}

/**
 * Tính kích thước resize. `changed`: cạnh người dùng vừa sửa. Khóa tỷ lệ => cạnh còn lại suy ra theo tỷ lệ ảnh hiện tại.
 * Kết quả luôn là số nguyên trong [1, maxEdge].
 */
export function computeResize(current, { width, height, lockRatio = true, changed = 'width', maxEdge = 16383 } = {}) {
  const clampEdge = (v) => Math.min(maxEdge, Math.max(1, Math.round(Number(v) || 1)));
  let w = clampEdge(width ?? current.width);
  let h = clampEdge(height ?? current.height);
  if (lockRatio) {
    const ratio = current.width / current.height;
    if (changed === 'height') w = clampEdge(h * ratio);
    else h = clampEdge(w / ratio);
  }
  return { width: w, height: h };
}

/** Tỷ lệ thu nhỏ (≤ 1) để ảnh nằm trong giới hạn cạnh và số điểm ảnh. */
export function fitScale(width, height, { maxEdge = Infinity, maxPixels = Infinity } = {}) {
  return Math.min(1, maxEdge / width, maxEdge / height, Math.sqrt(maxPixels / (width * height)));
}

/** Vùng crop lớn nhất, nằm giữa ảnh, đúng tỷ lệ `ratio` (null = toàn ảnh). */
export function initialCropRect(width, height, ratio) {
  if (!ratio) return { x: 0, y: 0, width, height };
  let w = width;
  let h = Math.round(w / ratio);
  if (h > height) {
    h = height;
    w = Math.round(h * ratio);
  }
  w = Math.max(1, Math.min(w, width));
  h = Math.max(1, Math.min(h, height));
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h };
}

/**
 * Chuẩn hóa vùng crop khi người dùng kéo: giữ trong ảnh, tối thiểu `minSize`, và giữ đúng tỷ lệ nếu có.
 * `handle`: tay nắm đang kéo ('nw' | 'ne' | 'sw' | 'se'); góc đối diện giữ cố định. null = di chuyển cả vùng.
 */
export function constrainCropRect(rect, width, height, { ratio = null, minSize = 8, handle = null } = {}) {
  let { x, y, width: w, height: h } = rect;
  const min = Math.min(minSize, width, height);
  if (!handle) {
    w = Math.min(Math.max(min, w), width);
    h = Math.min(Math.max(min, h), height);
    x = Math.min(Math.max(0, x), width - w);
    y = Math.min(Math.max(0, y), height - h);
    return clampRect({ x, y, width: w, height: h }, width, height);
  }
  // Góc đối diện tay nắm giữ nguyên.
  const ax = handle.includes('w') ? x + w : x;
  const ay = handle.includes('n') ? y + h : y;
  const maxW = handle.includes('w') ? ax : width - ax;
  const maxH = handle.includes('n') ? ay : height - ay;
  w = Math.min(Math.max(min, w), maxW);
  h = Math.min(Math.max(min, h), maxH);
  if (ratio) {
    if (w / h > ratio) w = h * ratio;
    else h = w / ratio;
    if (w > maxW) {
      w = maxW;
      h = w / ratio;
    }
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
  }
  x = handle.includes('w') ? ax - w : ax;
  y = handle.includes('n') ? ay - h : ay;
  return clampRect({ x, y, width: w, height: h }, width, height);
}
