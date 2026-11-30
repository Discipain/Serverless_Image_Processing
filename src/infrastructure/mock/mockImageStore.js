// ============================================================
// KHO ẢNH MOCK DÙNG CHUNG TRONG PHIÊN TRÌNH DUYỆT — KHÔNG PHẢI FIRESTORE.
// Một nguồn dữ liệu duy nhất cho Upload MOCK (ghi sau khi confirm GIẢ trả DONE) và Gallery / Dashboard / Chi tiết MOCK (đọc, xóa).
// Chỉ nằm trong bộ nhớ: tải lại trang là mất ảnh đã "tải lên" (giống trước đây, không dùng localStorage).
// Ảnh luôn gắn ownerId của người ĐANG ĐĂNG NHẬP lúc confirm => tài khoản khác không thấy.
// ============================================================

import { IMAGE_STATUS } from '../../domain/constants/imageStatus';
import { MOCK_IMAGES } from './mockImages';

/** @param {{seed?: Array<object>}} [options]  seed: các document MOCK có sẵn (mặc định rỗng) */
const VARIANT_KEYS = ['thumbnail', 'medium', 'webp'];

// Object URL cho các blob đã nén (chỉ trong bộ nhớ trình duyệt, không gửi đi đâu). Không có Blob / môi trường không hỗ trợ => null.
function createLocalUrls(blobs) {
  if (!blobs || typeof URL?.createObjectURL !== 'function') return null;
  const urls = {};
  for (const key of VARIANT_KEYS) urls[key] = blobs[key] instanceof Blob ? URL.createObjectURL(blobs[key]) : null;
  return Object.freeze(urls);
}

function revokeLocalUrls(doc) {
  if (!doc?.localUrls || typeof URL?.revokeObjectURL !== 'function') return;
  for (const url of Object.values(doc.localUrls)) if (url) URL.revokeObjectURL(url);
}

// VÒNG ĐỜI OBJECT URL nằm hoàn toàn trong kho: add() tạo, remove() / clearUploads() giải phóng. Giao diện chỉ ĐỌC doc.localUrls.
export function createMockImageStore({ seed = [] } = {}) {
  const docs = new Map(seed.map((doc) => [doc.imageId, doc]));
  return {
    /** Ảnh của một chủ sở hữu, mới nhất trước. */
    list(ownerId) {
      return [...docs.values()].filter((doc) => doc.ownerId === ownerId).sort((a, b) => b.createdAt - a.createdAt);
    },
    /** Ảnh của MỌI chủ sở hữu tạo từ thời điểm `since` (Date) trở đi — chỉ cho thống kê quản trị MOCK (giống index createdAt). */
    listCreatedSince(since) {
      const from = since instanceof Date ? since.getTime() : Number.NaN;
      return [...docs.values()].filter((doc) => doc.createdAt instanceof Date && doc.createdAt.getTime() >= from);
    },
    /** Ảnh theo id, chỉ khi thuộc đúng chủ sở hữu; ngược lại null. */
    get(ownerId, imageId) {
      const doc = docs.get(imageId);
      return doc && doc.ownerId === ownerId ? doc : null;
    },
    /**
     * Thêm ảnh; id đã tồn tại thì không ghi đè (giống confirm idempotent).
     * `previewBlobs` (blob WebP đã nén) được đổi thành object URL `localUrls`; bản thân Blob không giữ trong doc.
     */
    add(doc) {
      if (docs.has(doc.imageId)) return false;
      const { previewBlobs, ...rest } = doc;
      docs.set(doc.imageId, Object.freeze({ ...rest, localUrls: createLocalUrls(previewBlobs) }));
      return true;
    },
    /** Xóa ảnh của đúng chủ sở hữu (giải phóng object URL); trả về true nếu đã xóa. */
    remove(ownerId, imageId) {
      const doc = docs.get(imageId);
      if (!doc || doc.ownerId !== ownerId) return false;
      revokeLocalUrls(doc);
      return docs.delete(imageId);
    },
    /** Dọn mọi ảnh tải lên trong phiên (giữ ảnh seed) và giải phóng object URL của chúng. */
    clearUploads() {
      for (const [imageId, doc] of docs) {
        if (doc.uploadedInSession === true) {
          revokeLocalUrls(doc);
          docs.delete(imageId);
        }
      }
    },
    size: () => docs.size,
  };
}

/**
 * Document MOCK cho ảnh vừa upload, dựng HOÀN TOÀN từ kết quả của luồng upload (file người dùng chọn + kết quả nén + confirm DONE).
 * Không lưu URL Cloudinary GIẢ (chúng không tồn tại). Ảnh xem trước lấy từ blob đã nén (previewBlobs -> object URL trong kho).
 * processedSize = dung lượng bản full WebP (đúng nghĩa processedSize trong CONTRACT).
 */
export function buildUploadedMockDoc({ ownerId, outcome, now = new Date() }) {
  const { imageId, file, processed } = outcome;
  return {
    imageId,
    ownerId,
    status: IMAGE_STATUS.DONE,
    originalPath: `uploads/${ownerId}/${imageId}/${file.name}`,
    originalSize: file.size,
    processedSize: processed.blobs.webp.size,
    width: processed.width,
    height: processed.height,
    processingMs: processed.processingMs,
    previewBlobs: processed.blobs, // kho đổi thành object URL (localUrls) để xem ảnh thật đã nén
    createdAt: now,
    updatedAt: now,
    uploadedInSession: true,
  };
}

/** Kho của phiên ứng dụng: seed MOCK có sẵn + ảnh tải lên trong phiên. Composition root (main.jsx) nối kho này vào Upload MOCK. */
export const sessionMockImageStore = createMockImageStore({ seed: MOCK_IMAGES });
