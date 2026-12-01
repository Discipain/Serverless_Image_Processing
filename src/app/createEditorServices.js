// COMPOSITION ROOT — dịch vụ của Image Editor: mở ảnh ĐÃ LƯU (để chỉnh sửa hoặc tải xuống) theo đúng chế độ của Gallery.
//   real    : GET /images/{imageId} qua GalleryServices (Firebase Bearer token) -> URL Cloudinary của ĐÚNG cloud đã cấu hình -> Blob.
//   mock    : ảnh MOCK tải lên trong phiên (object URL blob: trong kho MOCK dùng chung). Ảnh mẫu không có file thật => không mở được.
//   invalid : lỗi cấu hình, không bao giờ chuyển sang MOCK.
// Lưu ảnh đã chỉnh sửa KHÔNG nằm ở đây: Editor dùng lại UploadServices (pipeline signed hiện có) nên không có API mới.

import { createLoadEditableImage } from '../application/usecases/loadEditableImage';
import { AppError, ERROR_CODE } from '../application/errors';
import { IMAGE_STATUS } from '../domain/constants/imageStatus';
import { CLOUD_NAME_PATTERN } from '../domain/models/uploadAuthorization';
import { describeDeliveryUrl, isCloudinaryDeliveryUrl, isLocalBlobUrl } from '../domain/editor/editorRules';
import { readCloudinaryConfig } from '../infrastructure/cloudinary/cloudinaryConfig';
import { getImage as getMockImage } from '../services/mock/mockImageService';
import { decodeImageBlob, encodeRaster, paintRaster, previewRaster, resizeRasterCanvas } from '../infrastructure/image-editor/canvasRaster';

/** Xử lý ảnh bằng Canvas của trình duyệt (giải mã, resize, xem trước, vẽ, xuất file). Thay được khi kiểm thử. */
export const canvasImaging = Object.freeze({
  decode: decodeImageBlob,
  resize: resizeRasterCanvas,
  preview: previewRaster,
  paint: paintRaster,
  encode: encodeRaster,
});

const basename = (path) => (typeof path === 'string' ? path.split('/').pop() || null : null);

/**
 * Ảnh có bản lưu trữ để mở/tải trong chế độ tương ứng không (dùng cho nút trên thẻ Gallery và trang Chi tiết).
 * `isAllowedUrl` (REAL): CÙNG chính sách với loadImage — ảnh thuộc cloud khác / URL không an toàn không hiện nút rồi mới báo lỗi.
 */
export function isOpenableImage(image, mode, isAllowedUrl = (url) => typeof url === 'string') {
  if (!image || image.status !== IMAGE_STATUS.DONE) return false;
  if (mode === 'real') return image.provider === 'cloudinary' && typeof image.variants?.webp === 'string' && isAllowedUrl(image.variants.webp);
  if (mode === 'mock') return isLocalBlobUrl(image.localUrls?.webp);
  return false;
}

/**
 * @param {Object} options
 * @param {{mode: string, getImage: Function|null, configError: object|null}} options.galleryServices
 * @param {Record<string, unknown>} [options.env]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {Function} [options.getMockImage]  chỉ để kiểm thử
 * @param {typeof canvasImaging} [options.imaging]  chỉ để kiểm thử
 */
export function createEditorServices({
  galleryServices,
  env = import.meta.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  getMockImage: mockGet = getMockImage,
  imaging = canvasImaging,
} = {}) {
  const mode = galleryServices?.mode ?? 'invalid';
  let getSource = null;
  let isAllowedUrl = () => false;
  let describeUrl;
  let configError = galleryServices?.configError ?? null;

  if (mode === 'real') {
    const cloudName = String(readCloudinaryConfig(env).cloudName ?? '').trim();
    if (!CLOUD_NAME_PATTERN.test(cloudName) || typeof galleryServices.getImage !== 'function') {
      configError = { message: 'Mở ảnh đã lưu cần VITE_CLOUDINARY_CLOUD_NAME hợp lệ và Gallery REAL.' };
    } else {
      getSource = async ({ imageId, ownerId, signal }) => {
        const image = await galleryServices.getImage({ imageId, ownerId, signal });
        return { imageId: image.imageId, status: image.status, name: image.name, urls: image.variants ?? {}, provider: image.provider };
      };
      isAllowedUrl = (url) => isCloudinaryDeliveryUrl(url, cloudName);
      describeUrl = (url) => ({ ...describeDeliveryUrl(url, cloudName), expectedCloud: cloudName });
    }
  } else if (mode === 'mock') {
    getSource = async ({ imageId, ownerId }) => {
      const doc = await mockGet({ ownerId, imageId, delayMs: 0 });
      return { imageId: doc.imageId, status: doc.status, name: basename(doc.originalPath) ?? doc.imageId, urls: doc.localUrls ?? {} };
    };
    isAllowedUrl = isLocalBlobUrl;
  }

  const load = getSource
    ? createLoadEditableImage({ getSource, isAllowedUrl, describeUrl, fetchImpl })
    : async () => {
        throw new AppError(ERROR_CODE.CONFIG, configError?.message ?? 'Chức năng mở ảnh đã lưu chưa được cấu hình.', { retryable: false });
      };

  return Object.freeze({
    mode: getSource ? mode : 'invalid',
    isMock: mode === 'mock',
    configError: getSource ? null : configError,
    loadImage: load,
    canOpen: (image) => (getSource ? isOpenableImage(image, mode, isAllowedUrl) : false),
    imaging,
  });
}
