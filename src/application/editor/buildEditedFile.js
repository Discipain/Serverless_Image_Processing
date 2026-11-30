// APPLICATION — tạo File ảnh đã chỉnh sửa để đưa vào pipeline upload có chữ ký HIỆN CÓ (không thêm field/API mới).
// File là WebP (định dạng CONTRACT cho phép), ≤ 10 MB: thử lần lượt các mức chất lượng, quá giới hạn thì báo lỗi rõ ràng.

import { AppError, ERROR_CODE } from '../errors';
import { MAX_SIZE_BYTES } from '../../domain/constants/imageRules';
import { SAVE_QUALITY_STEPS, editedFileName } from '../../domain/editor/editorRules';

const MIME = 'image/webp';

/**
 * @param {Object} args
 * @param {{width: number, height: number}} args.raster  ảnh đã áp mọi chỉnh sửa, độ phân giải đầy đủ
 * @param {string} args.sourceName  tên ảnh nguồn (để đặt tên "<tên>-edited.webp")
 * @param {(raster: object, options: {mime: string, quality: number}) => Promise<Blob>} args.encode
 * @param {number} [args.maxBytes]
 * @returns {Promise<File>}
 */
export async function buildEditedFile({ raster, sourceName, encode, maxBytes = MAX_SIZE_BYTES }) {
  let last = null;
  for (const quality of SAVE_QUALITY_STEPS) {
    const blob = await encode(raster, { mime: MIME, quality });
    if (blob.type !== MIME) throw new AppError(ERROR_CODE.CONFIG, 'Trình duyệt không xuất được ảnh WebP để lưu.', { retryable: false });
    last = blob;
    if (blob.size <= maxBytes) return new File([blob], editedFileName(sourceName), { type: MIME, lastModified: Date.now() });
  }
  throw new AppError(
    ERROR_CODE.VALIDATION,
    `Ảnh sau chỉnh sửa vẫn lớn hơn ${maxBytes / 1024 / 1024} MB (${(last.size / 1024 / 1024).toFixed(1)} MB). Hãy giảm kích thước bằng công cụ Kích thước rồi lưu lại.`,
    { retryable: false },
  );
}
