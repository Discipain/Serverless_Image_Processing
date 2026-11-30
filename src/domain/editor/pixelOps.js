// DOMAIN — điều chỉnh màu và bộ lọc xử lý TRỰC TIẾP trên pixel RGBA (không dùng CSS filter).
// renderEdits(raster, params) trả về raster MỚI; raster đầu vào không bị sửa. Kênh alpha giữ nguyên.
//
// Thứ tự: [LUT kênh: phơi sáng -> độ sáng -> tương phản] -> nhiệt độ màu -> bão hòa -> bộ lọc -> làm mờ -> làm sắc nét.
// Làm mờ/sắc nét dùng bán kính theo pixel ẢNH GỐC; ảnh xem trước thu nhỏ truyền `scale` để kết quả nhìn giống ảnh xuất.

import { createRaster } from './raster';

export const ADJUSTMENTS = Object.freeze([
  Object.freeze({ key: 'brightness', label: 'Độ sáng', min: -100, max: 100, step: 1 }),
  Object.freeze({ key: 'contrast', label: 'Tương phản', min: -100, max: 100, step: 1 }),
  Object.freeze({ key: 'saturation', label: 'Bão hòa màu', min: -100, max: 100, step: 1 }),
  Object.freeze({ key: 'exposure', label: 'Phơi sáng', min: -100, max: 100, step: 1 }),
  Object.freeze({ key: 'temperature', label: 'Nhiệt độ màu', min: -100, max: 100, step: 1 }),
  Object.freeze({ key: 'sharpness', label: 'Độ sắc nét', min: 0, max: 100, step: 1 }),
  Object.freeze({ key: 'blur', label: 'Làm mờ', min: 0, max: 20, step: 1, unit: 'px' }),
]);

export const FILTERS = Object.freeze([
  Object.freeze({ key: 'original', label: 'Gốc' }),
  Object.freeze({ key: 'grayscale', label: 'Đen trắng' }),
  Object.freeze({ key: 'sepia', label: 'Sepia' }),
  Object.freeze({ key: 'vintage', label: 'Cổ điển' }),
  Object.freeze({ key: 'warm', label: 'Ấm' }),
  Object.freeze({ key: 'cool', label: 'Lạnh' }),
  Object.freeze({ key: 'highContrast', label: 'Tương phản cao' }),
]);

export const DEFAULT_ADJUSTMENTS = Object.freeze(Object.fromEntries(ADJUSTMENTS.map((a) => [a.key, 0])));
export const DEFAULT_PARAMS = Object.freeze({ adjustments: DEFAULT_ADJUSTMENTS, filter: 'original' });

const FILTER_KEYS = new Set(FILTERS.map((f) => f.key));

/** Kẹp mọi giá trị về đúng miền; khóa lạ bị bỏ. Luôn trả về object đông cứng mới. */
export function normalizeParams(params) {
  const adjustments = {};
  for (const def of ADJUSTMENTS) {
    const v = Number(params?.adjustments?.[def.key]);
    adjustments[def.key] = Number.isFinite(v) ? Math.min(def.max, Math.max(def.min, v)) : 0;
  }
  const filter = FILTER_KEYS.has(params?.filter) ? params.filter : 'original';
  return Object.freeze({ adjustments: Object.freeze(adjustments), filter });
}

export function isNeutral(params) {
  const p = normalizeParams(params);
  return p.filter === 'original' && ADJUSTMENTS.every((a) => p.adjustments[a.key] === 0);
}

export function sameParams(a, b) {
  const x = normalizeParams(a);
  const y = normalizeParams(b);
  return x.filter === y.filter && ADJUSTMENTS.every((d) => x.adjustments[d.key] === y.adjustments[d.key]);
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Bảng tra 256 giá trị cho phép biến đổi từng kênh: phơi sáng (±2 stop), độ sáng (±50%), tương phản. */
function buildChannelLut({ exposure, brightness, contrast }) {
  const lut = new Uint8ClampedArray(256);
  const gain = 2 ** (exposure / 50);
  const shift = (brightness / 100) * 127.5;
  const c = contrast * 2.55;
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  for (let v = 0; v < 256; v += 1) {
    let x = v * gain + shift;
    x = factor * (x - 128) + 128;
    lut[v] = clamp255(x);
  }
  return lut;
}

const LUMA = [0.2126, 0.7152, 0.0722];

// Bộ lọc dạng ma trận 3×3 + độ lệch; áp dụng sau điều chỉnh.
const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
function filterPixel(key, r, g, b) {
  switch (key) {
    case 'grayscale': {
      const y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
      return [y, y, y];
    }
    case 'sepia':
      return [
        SEPIA[0] * r + SEPIA[1] * g + SEPIA[2] * b,
        SEPIA[3] * r + SEPIA[4] * g + SEPIA[5] * b,
        SEPIA[6] * r + SEPIA[7] * g + SEPIA[8] * b,
      ];
    case 'vintage': {
      // 55% sepia + giảm tương phản + nâng vùng tối (ảnh "bạc màu").
      const sr = SEPIA[0] * r + SEPIA[1] * g + SEPIA[2] * b;
      const sg = SEPIA[3] * r + SEPIA[4] * g + SEPIA[5] * b;
      const sb = SEPIA[6] * r + SEPIA[7] * g + SEPIA[8] * b;
      const mix = (v, s) => (v * 0.45 + s * 0.55) * 0.85 + 24;
      return [mix(r, sr), mix(g, sg), mix(b, sb) - 6];
    }
    case 'warm':
      return [r * 1.08 + 12, g * 1.02 + 4, b * 0.88 - 8];
    case 'cool':
      return [r * 0.9 - 8, g * 1.0, b * 1.1 + 12];
    case 'highContrast': {
      const f = (v) => 1.6 * (v - 128) + 128;
      return [f(r), f(g), f(b)];
    }
    default:
      return [r, g, b];
  }
}

/** Làm mờ một dãy pixel (hàng hoặc cột): `line` là bản sao dãy gốc, kết quả ghi về `data` tại `index(i)`. */
function blurLine(data, line, count, radius, index) {
  const span = radius * 2 + 1;
  for (let c = 0; c < 4; c += 1) {
    let acc = 0;
    for (let k = -radius; k <= radius; k += 1) acc += line[Math.min(count - 1, Math.max(0, k)) * 4 + c];
    for (let i = 0; i < count; i += 1) {
      data[index(i) + c] = acc / span;
      acc += line[Math.min(count - 1, i + radius + 1) * 4 + c] - line[Math.max(0, i - radius) * 4 + c];
    }
  }
}

/**
 * Làm mờ hộp tách lớp (ngang rồi dọc) bán kính `radius` cho cả 4 kênh; 3 lượt xấp xỉ Gaussian.
 * Chỉ dùng bộ đệm cỡ MỘT hàng/cột (không cấp bộ nhớ bằng cả ảnh) để ảnh 16 MP không làm tràn bộ nhớ.
 */
function boxBlurInPlace(data, width, height, radius, passes = 3) {
  if (radius < 1) return;
  const rowBuf = new Uint8ClampedArray(width * 4);
  const colBuf = new Uint8ClampedArray(height * 4);
  for (let pass = 0; pass < passes; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const start = y * width * 4;
      rowBuf.set(data.subarray(start, start + width * 4));
      blurLine(data, rowBuf, width, radius, (x) => start + x * 4);
    }
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const i = (y * width + x) * 4;
        colBuf[y * 4] = data[i];
        colBuf[y * 4 + 1] = data[i + 1];
        colBuf[y * 4 + 2] = data[i + 2];
        colBuf[y * 4 + 3] = data[i + 3];
      }
      blurLine(data, colBuf, height, radius, (y) => (y * width + x) * 4);
    }
  }
}

/** Unsharp mask: v + amount × (v − mờ(v)), chỉ trên RGB. */
function sharpenInPlace(data, width, height, amount, radius) {
  if (amount <= 0) return;
  const blurred = new Uint8ClampedArray(data);
  boxBlurInPlace(blurred, width, height, Math.max(1, radius), 1);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i] + amount * (data[i] - blurred[i]);
    data[i + 1] = data[i + 1] + amount * (data[i + 1] - blurred[i + 1]);
    data[i + 2] = data[i + 2] + amount * (data[i + 2] - blurred[i + 2]);
  }
}

/**
 * Áp dụng điều chỉnh + bộ lọc lên raster. `scale` = (cạnh ảnh đang xử lý) / (cạnh ảnh gốc), để bán kính mờ/sắc nét tương ứng.
 * @returns {{width: number, height: number, data: Uint8ClampedArray}} raster mới
 */
export function renderEdits(raster, params, { scale = 1 } = {}) {
  const p = normalizeParams(params);
  const a = p.adjustments;
  const out = createRaster(raster.width, raster.height, new Uint8ClampedArray(raster.data));
  if (isNeutral(p)) return out;
  const d = out.data;

  const lut = buildChannelLut(a);
  const useLut = a.exposure !== 0 || a.brightness !== 0 || a.contrast !== 0;
  const temp = (a.temperature / 100) * 40;
  const sat = 1 + a.saturation / 100;
  const filter = p.filter;
  const perPixel = temp !== 0 || sat !== 1 || filter !== 'original';

  if (useLut || perPixel) {
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i];
      let g = d[i + 1];
      let b = d[i + 2];
      if (useLut) {
        r = lut[r];
        g = lut[g];
        b = lut[b];
      }
      if (perPixel) {
        if (temp !== 0) {
          r += temp;
          b -= temp;
        }
        if (sat !== 1) {
          const y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
          r = y + (r - y) * sat;
          g = y + (g - y) * sat;
          b = y + (b - y) * sat;
        }
        if (filter !== 'original') [r, g, b] = filterPixel(filter, clamp255(r), clamp255(g), clamp255(b));
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
  }

  const blurRadius = Math.round(a.blur * scale);
  if (blurRadius >= 1) boxBlurInPlace(d, out.width, out.height, blurRadius);
  if (a.sharpness > 0) sharpenInPlace(d, out.width, out.height, (a.sharpness / 100) * 2, Math.max(1, Math.round(scale)));
  return out;
}
