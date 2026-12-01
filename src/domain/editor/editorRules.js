// DOMAIN — quy tắc của Image Editor (JavaScript thuần: không React, không Canvas, không mạng).

/**
 * Số điểm ảnh tối đa của ảnh ĐANG CHỈNH SỬA (16 MP, ví dụ 4000×4000). Đây là chính sách của Editor để giữ bộ nhớ an toàn
 * (mỗi bản sao RGBA 16 MP ≈ 64 MB; Undo/Redo giữ nhiều bản). Ảnh nguồn lớn hơn được thu nhỏ khi mở và giao diện báo rõ.
 */
export const EDITOR_MAX_PIXELS = 16_000_000;
/** Cạnh tối đa (px) khi resize/xuất: giới hạn kỹ thuật của encoder WebP. */
export const EDITOR_MAX_EDGE = 16383;
/** Cạnh dài nhất của ảnh xem trước. Ảnh xuất luôn dùng độ phân giải đầy đủ. */
export const PREVIEW_MAX_EDGE = 1600;
/** Số bước Undo tối đa và ngân sách bộ nhớ cho các bản raster mà lịch sử giữ. */
export const HISTORY_LIMIT = 20;
export const HISTORY_MAX_BYTES = 320 * 1024 * 1024;
/** Dung lượng tối đa khi tải ảnh nguồn từ kho lưu trữ (bản WebP đầy đủ). */
export const SOURCE_MAX_BYTES = 25 * 1024 * 1024;

/** Tỷ lệ crop. `null` = tự do. */
export const ASPECT_RATIOS = Object.freeze([
  Object.freeze({ key: 'free', label: 'Tự do', ratio: null }),
  Object.freeze({ key: '1:1', label: '1:1', ratio: 1 }),
  Object.freeze({ key: '4:3', label: '4:3', ratio: 4 / 3 }),
  Object.freeze({ key: '16:9', label: '16:9', ratio: 16 / 9 }),
  Object.freeze({ key: '9:16', label: '9:16', ratio: 9 / 16 }),
]);

/** Định dạng tải xuống. `lossy`: có tham số chất lượng. `opaque`: không hỗ trợ kênh trong suốt (cần tô nền). */
export const EXPORT_FORMATS = Object.freeze([
  Object.freeze({ key: 'jpeg', label: 'JPG', mime: 'image/jpeg', ext: 'jpg', lossy: true, opaque: true }),
  Object.freeze({ key: 'png', label: 'PNG', mime: 'image/png', ext: 'png', lossy: false, opaque: false }),
  Object.freeze({ key: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', lossy: true, opaque: false }),
]);
export const exportFormat = (key) => EXPORT_FORMATS.find((f) => f.key === key) ?? null;

/** Chất lượng thử lần lượt khi lưu lên Cloud để file không vượt 10 MB (CONTRACT). */
export const SAVE_QUALITY_STEPS = Object.freeze([0.92, 0.85, 0.75, 0.65]);

// Ký tự không dùng được trong tên file trên Windows/macOS/Linux, ký tự điều khiển và dấu gạch chéo.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_NAME_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*]+/g;
const MAX_BASE_LENGTH = 120;

/** Bỏ phần mở rộng ảnh và ký tự cấm; trả về tên gốc an toàn (không rỗng). */
export function baseName(name) {
  const raw = typeof name === 'string' ? name : '';
  const noExt = raw.replace(/\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i, '');
  const clean = noExt.replace(FORBIDDEN_NAME_CHARS, '-').replace(/\s+/g, ' ').trim().replace(/^[.\s-]+|[.\s-]+$/g, '');
  return (clean || 'anh').slice(0, MAX_BASE_LENGTH);
}

/** Tên bản chỉnh sửa lưu lên Cloud: "anh-bien.jpg" -> "anh-bien-edited.webp" (không lặp "-edited"). */
export function editedFileName(sourceName) {
  const base = baseName(sourceName).replace(/(-edited)+$/i, '');
  return `${base}-edited.webp`;
}

/** Tên file tải xuống theo định dạng đã chọn, dựa trên tên người dùng nhập. */
export function downloadFileName(name, formatKey) {
  const format = exportFormat(formatKey) ?? EXPORT_FORMATS[2];
  return `${baseName(name)}.${format.ext}`;
}

/**
 * URL phân phối ảnh hợp lệ của Cloudinary cho ĐÚNG cloud đã cấu hình: https://res.cloudinary.com/<cloudName>/...
 * Chỉ URL do Backend trả về mới được dùng; hàm này chặn mọi host/cloud khác (không tải URL tùy ý => không SSRF/rò rỉ).
 */
export function isCloudinaryDeliveryUrl(url, cloudName) {
  return describeDeliveryUrl(url, cloudName).ok;
}

/** Lý do một URL ảnh đã lưu KHÔNG được mở (để báo đúng nguyên nhân; chính sách cho phép vẫn chỉ là ĐÚNG cloud đã cấu hình). */
export const DELIVERY_URL_REASON = Object.freeze({
  MISSING: 'MISSING_VARIANT', // Backend không trả URL cho phiên bản này (ảnh thiếu variant)
  OTHER_CLOUD: 'OTHER_CLOUD', // URL Cloudinary hợp lệ nhưng thuộc cloud KHÁC cloud đang cấu hình (ảnh cũ / upload qua Backend khác)
  UNTRUSTED: 'UNTRUSTED_URL', // không phải https://res.cloudinary.com/<cloud>/... (http, host khác, có port/userinfo, đường dẫn tương đối...)
});

const CLOUD_SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/; // = CLOUD_NAME_PATTERN: chỉ những tên như vậy mới được nêu lại trong thông báo

/**
 * Phân loại URL phân phối ảnh so với cloud đã cấu hình. Hàm thuần, không gọi mạng.
 * @returns {{ok: true} | {ok: false, reason: string, cloud?: string}}  `cloud` chỉ có khi reason = OTHER_CLOUD (tên cloud công khai trong URL)
 */
export function describeDeliveryUrl(url, cloudName) {
  if (typeof url !== 'string' || url === '') return { ok: false, reason: DELIVERY_URL_REASON.MISSING };
  if (typeof cloudName !== 'string' || cloudName === '' || url.length > 2048) return { ok: false, reason: DELIVERY_URL_REASON.UNTRUSTED };
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: DELIVERY_URL_REASON.UNTRUSTED };
  }
  if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || u.port !== '' || u.username || u.password) {
    return { ok: false, reason: DELIVERY_URL_REASON.UNTRUSTED };
  }
  if (u.pathname.startsWith(`/${cloudName}/`)) return { ok: true };
  const segment = u.pathname.split('/')[1] ?? '';
  return CLOUD_SEGMENT_RE.test(segment) && u.pathname.length > segment.length + 2
    ? { ok: false, reason: DELIVERY_URL_REASON.OTHER_CLOUD, cloud: segment }
    : { ok: false, reason: DELIVERY_URL_REASON.UNTRUSTED };
}

/** Object URL cục bộ (blob:) của ảnh MOCK trong phiên. */
export function isLocalBlobUrl(url) {
  return typeof url === 'string' && url.startsWith('blob:');
}
