// INFRASTRUCTURE — cầu nối Canvas cho Image Editor: giải mã Blob -> raster RGBA, resize chất lượng cao, vẽ xem trước, xuất file.
// Ảnh luôn được giải mã từ Blob (createImageBitmap), nên Canvas không bao giờ bị "tainted" bởi ảnh khác nguồn; nếu trình duyệt
// vẫn chặn đọc pixel (SecurityError) thì báo lỗi rõ ràng thay vì xuất ảnh sai.

import { AppError, ERROR_CODE } from '../../application/errors';
import { createRaster, fitScale } from '../../domain/editor/raster';
import { EDITOR_MAX_EDGE, EDITOR_MAX_PIXELS } from '../../domain/editor/editorRules';

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new AppError(ERROR_CODE.CONFIG, 'Trình duyệt không hỗ trợ Canvas nên không chỉnh sửa được ảnh.', { retryable: false });
}

function context2d(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new AppError(ERROR_CODE.CONFIG, 'Không tạo được Canvas 2D (trình duyệt hết bộ nhớ hoặc không hỗ trợ).', { retryable: false });
  return ctx;
}

/** Giải phóng bộ nhớ của canvas tạm (đặt kích thước 0). */
function releaseCanvas(canvas) {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // bỏ qua
  }
}

function readPixels(ctx, width, height) {
  try {
    const image = ctx.getImageData(0, 0, width, height);
    return createRaster(width, height, image.data);
  } catch (error) {
    if (error?.name === 'SecurityError') {
      throw new AppError(ERROR_CODE.FORBIDDEN, 'Trình duyệt chặn đọc pixel của ảnh (Canvas bị khóa do CORS).', { retryable: false, cause: error });
    }
    throw new AppError(ERROR_CODE.UNKNOWN, 'Không đọc được dữ liệu ảnh (có thể do thiếu bộ nhớ).', { retryable: false, cause: error });
  }
}

function rasterCanvas(raster) {
  const canvas = makeCanvas(raster.width, raster.height);
  context2d(canvas).putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);
  return canvas;
}

/**
 * Giải mã Blob ảnh (JPG/PNG/WebP) thành raster, xoay đúng theo EXIF. Ảnh vượt giới hạn Editor được thu nhỏ (báo `downscaled`).
 * @returns {Promise<{raster: object, sourceWidth: number, sourceHeight: number, downscaled: boolean}>}
 */
export async function decodeImageBlob(blob, { maxPixels = EDITOR_MAX_PIXELS, maxEdge = EDITOR_MAX_EDGE } = {}) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (error) {
    throw new AppError(ERROR_CODE.VALIDATION, 'Không giải mã được ảnh (file hỏng hoặc định dạng không hỗ trợ).', { retryable: false, cause: error });
  }
  try {
    const sourceWidth = bitmap.width;
    const sourceHeight = bitmap.height;
    const scale = fitScale(sourceWidth, sourceHeight, { maxEdge, maxPixels });
    const width = Math.max(1, Math.floor(sourceWidth * scale));
    const height = Math.max(1, Math.floor(sourceHeight * scale));
    const canvas = makeCanvas(width, height);
    const ctx = context2d(canvas);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const raster = readPixels(ctx, width, height);
    releaseCanvas(canvas);
    return { raster, sourceWidth, sourceHeight, downscaled: scale < 1 };
  } finally {
    bitmap.close?.();
  }
}

/** Resize bằng Canvas, thu nhỏ từng nửa khi giảm mạnh (tránh răng cưa). */
export function resizeRasterCanvas(raster, width, height) {
  let canvas = rasterCanvas(raster);
  let w = raster.width;
  let h = raster.height;
  while (w / 2 >= width && h / 2 >= height) {
    const nw = Math.max(width, Math.floor(w / 2));
    const nh = Math.max(height, Math.floor(h / 2));
    const next = makeCanvas(nw, nh);
    const ctx = context2d(next);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, nw, nh);
    releaseCanvas(canvas);
    canvas = next;
    w = nw;
    h = nh;
  }
  const out = makeCanvas(width, height);
  const ctx = context2d(out);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, width, height);
  releaseCanvas(canvas);
  const result = readPixels(ctx, width, height);
  releaseCanvas(out);
  return result;
}

/** Bản xem trước có cạnh dài ≤ maxEdge (trả về chính raster nếu đã đủ nhỏ). */
export function previewRaster(raster, maxEdge) {
  const scale = fitScale(raster.width, raster.height, { maxEdge });
  if (scale >= 1) return { raster, scale: 1 };
  const width = Math.max(1, Math.round(raster.width * scale));
  const height = Math.max(1, Math.round(raster.height * scale));
  return { raster: resizeRasterCanvas(raster, width, height), scale: width / raster.width };
}

/** Vẽ raster lên <canvas> hiển thị (đặt lại kích thước buffer theo raster). */
export function paintRaster(canvas, raster) {
  if (!canvas) return;
  if (canvas.width !== raster.width) canvas.width = raster.width;
  if (canvas.height !== raster.height) canvas.height = raster.height;
  context2d(canvas).putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);
}

/**
 * Xuất raster thành file ảnh. `background`: màu nền cho định dạng không hỗ trợ trong suốt (JPG) — tránh nền đen ở vùng trong suốt.
 * @returns {Promise<Blob>}
 */
export async function encodeRaster(raster, { mime, quality, background = null }) {
  const source = rasterCanvas(raster);
  let target = source;
  if (background) {
    target = makeCanvas(raster.width, raster.height);
    const ctx = context2d(target);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, raster.width, raster.height);
    ctx.drawImage(source, 0, 0);
  }
  try {
    const blob =
      typeof target.convertToBlob === 'function'
        ? await target.convertToBlob({ type: mime, quality })
        : await new Promise((resolve) => target.toBlob(resolve, mime, quality));
    if (!blob || blob.size === 0) throw new AppError(ERROR_CODE.UNKNOWN, 'Trình duyệt không xuất được ảnh.', { retryable: true });
    if (blob.type !== mime) {
      throw new AppError(ERROR_CODE.CONFIG, `Trình duyệt này không hỗ trợ xuất định dạng ${mime}.`, { retryable: false });
    }
    return blob;
  } finally {
    releaseCanvas(source);
    if (target !== source) releaseCanvas(target);
  }
}
