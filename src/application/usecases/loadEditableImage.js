// APPLICATION — tải ảnh ĐÃ LƯU thành Blob để chỉnh sửa hoặc tải xuống.
//   1. Lấy thông tin ảnh qua `getSource` (REAL: GET /images/{imageId} kèm Firebase Bearer token — do Backend client lo).
//   2. Chỉ nhận ảnh DONE. Chỉ dùng URL do Backend trả về VÀ qua `isAllowedUrl` (REAL: đúng https://res.cloudinary.com/<cloud>/...).
//   3. Tải Blob bằng fetch KHÔNG kèm token/cookie (credentials: 'omit', không header Authorization) — token Firebase không bao giờ
//      được gửi sang Cloudinary. Không có proxy/endpoint tải URL tùy ý.
// Lưu ý: URL phân phối của Cloudinary là URL công khai (ai có link đều xem được); signed upload chỉ bảo vệ việc GHI ảnh.

import { AppError, ERROR_CODE } from '../errors';
import { IMAGE_STATUS } from '../../domain/constants/imageStatus';
import { SOURCE_MAX_BYTES } from '../../domain/editor/editorRules';

const VARIANTS = new Set(['thumbnail', 'medium', 'webp']);

/**
 * Lỗi khi URL do Backend trả về KHÔNG được phép mở, nêu ĐÚNG nguyên nhân (không nới chính sách: vẫn chỉ mở đúng cloud đã cấu hình).
 * `info` từ describeDeliveryUrl: { reason: MISSING_VARIANT | OTHER_CLOUD | UNTRUSTED_URL, cloud?, expectedCloud? }.
 */
function rejectedUrlError(info, variant) {
  const reason = info?.reason ?? 'UNTRUSTED_URL';
  if (reason === 'MISSING_VARIANT') {
    return new AppError(ERROR_CODE.VALIDATION, `Ảnh này không có bản ${variant === 'webp' ? 'WebP đầy đủ' : variant} đã lưu (dữ liệu ảnh thiếu phiên bản này) nên chưa mở hoặc tải được.`, {
      retryable: false,
      reason,
    });
  }
  if (reason === 'OTHER_CLOUD') {
    const expected = info.expectedCloud ? ` "${info.expectedCloud}"` : '';
    return new AppError(
      ERROR_CODE.VALIDATION,
      `Ảnh này được lưu ở Cloudinary cloud "${info.cloud}", khác cloud đang dùng${expected} (ảnh cũ trước khi đổi kho, hoặc tải lên qua Backend khác). Vì an toàn, Image Editor chỉ mở và tải ảnh của cloud đang dùng.`,
      { retryable: false, reason, cloud: info.cloud },
    );
  }
  return new AppError(ERROR_CODE.VALIDATION, 'Địa chỉ ảnh không phải kho Cloudinary an toàn (https://res.cloudinary.com/...) nên bị từ chối.', {
    retryable: false,
    reason: 'UNTRUSTED_URL',
  });
}

/**
 * @param {Object} deps
 * @param {(args: {imageId: string, ownerId: string, signal?: AbortSignal}) => Promise<{imageId: string, status: string, name: string, urls: Record<string, string|null>, provider?: string}>} deps.getSource
 * @param {(url: string) => boolean} deps.isAllowedUrl  chính sách DUY NHẤT quyết định URL được tải
 * @param {(url: string|null) => {ok: boolean, reason?: string, cloud?: string, expectedCloud?: string}} [deps.describeUrl]  chỉ để báo lỗi đúng nguyên nhân
 * @param {typeof fetch} deps.fetchImpl
 * @param {number} [deps.maxBytes]
 */
export function createLoadEditableImage({ getSource, isAllowedUrl, describeUrl, fetchImpl, maxBytes = SOURCE_MAX_BYTES }) {
  return async function loadEditableImage({ imageId, ownerId, variant = 'webp', signal } = {}) {
    if (typeof getSource !== 'function' || typeof fetchImpl !== 'function') {
      throw new AppError(ERROR_CODE.CONFIG, 'Chức năng mở ảnh đã lưu chưa được cấu hình.', { retryable: false });
    }
    if (!ownerId) throw new AppError(ERROR_CODE.UNAUTHENTICATED, 'Cần đăng nhập để mở ảnh đã lưu.', { retryable: false });
    if (!VARIANTS.has(variant)) throw new AppError(ERROR_CODE.VALIDATION, 'Phiên bản ảnh không hợp lệ.', { retryable: false });

    const source = await getSource({ imageId, ownerId, signal }); // 401/403/404 của Backend đi thẳng lên (AppError có sẵn)
    if (!source || source.status !== IMAGE_STATUS.DONE) {
      throw new AppError(ERROR_CODE.INVALID_STATE, 'Ảnh chưa xử lý xong nên chưa thể chỉnh sửa hoặc tải xuống.', { retryable: false });
    }
    if (source.provider === 'google_drive') {
      throw new AppError(ERROR_CODE.VALIDATION, 'Ảnh từ Google Drive không có bản lưu trên Cloudinary nên chưa mở hoặc tải được bằng Image Editor.', {
        retryable: false,
        reason: 'UNSUPPORTED_PROVIDER',
      });
    }
    const url = source.urls?.[variant] ?? null;
    if (!url || !isAllowedUrl(url)) {
      throw rejectedUrlError(typeof describeUrl === 'function' ? describeUrl(url) : { ok: false, reason: url ? 'UNTRUSTED_URL' : 'MISSING_VARIANT' }, variant);
    }

    let response;
    try {
      response = await fetchImpl(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw new AppError(ERROR_CODE.CANCELLED, 'Đã hủy tải ảnh.', { retryable: true, cause: error });
      }
      throw new AppError(
        ERROR_CODE.NETWORK,
        'Không tải được ảnh từ kho lưu trữ (lỗi mạng hoặc trình duyệt chặn do CORS). Hãy thử lại.',
        { retryable: true, cause: error },
      );
    }
    if (!response.ok) {
      if (response.status === 404) throw new AppError(ERROR_CODE.NOT_FOUND, 'Ảnh không còn tồn tại trên kho lưu trữ.', { retryable: false });
      if (response.status === 401 || response.status === 403) {
        throw new AppError(ERROR_CODE.FORBIDDEN, 'Không có quyền tải ảnh này từ kho lưu trữ.', { retryable: false });
      }
      throw new AppError(ERROR_CODE.NETWORK, `Kho lưu trữ trả lỗi ${response.status} khi tải ảnh.`, { retryable: true });
    }
    const declared = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError(ERROR_CODE.VALIDATION, `Ảnh lớn hơn ${Math.round(maxBytes / 1024 / 1024)} MB nên không mở được.`, { retryable: false });
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) throw new AppError(ERROR_CODE.VALIDATION, 'Ảnh tải về bị rỗng.', { retryable: true });
    if (blob.size > maxBytes) {
      throw new AppError(ERROR_CODE.VALIDATION, `Ảnh lớn hơn ${Math.round(maxBytes / 1024 / 1024)} MB nên không mở được.`, { retryable: false });
    }
    if (blob.type && !blob.type.startsWith('image/')) {
      throw new AppError(ERROR_CODE.VALIDATION, 'Dữ liệu tải về không phải ảnh.', { retryable: false });
    }
    return { blob, name: source.name, imageId: source.imageId, variant };
  };
}
