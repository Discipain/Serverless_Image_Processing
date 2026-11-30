// ============================================================
// SERVICE MOCK — chỉ đọc/ghi kho trong bộ nhớ, KHÔNG gọi Firebase.
// Hình dạng hàm giữ giống service Firestore sẽ viết sau, để
// component không phải sửa khi chuyển sang dữ liệu thật:
//   where ownerId == uid, orderBy createdAt desc, limit <= 20
// Nguồn dữ liệu: kho dùng chung của phiên (sessionMockImageStore) — CÙNG kho mà Upload MOCK ghi vào sau khi confirm DONE.
// ============================================================

import { PAGE_SIZE } from '../../domain/constants/imageRules';
import { AppError, ERROR_CODE } from '../../application/errors';
import { sessionMockImageStore } from '../../infrastructure/mock/mockImageStore';

const MOCK_DELAY_MS = 600;

/** Kịch bản để kiểm thử giao diện qua URL: /gallery?mock=empty | ?mock=error */
export const MOCK_SCENARIOS = {
  NORMAL: 'normal',
  EMPTY: 'empty',
  ERROR: 'error',
};

function wait(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export async function listImages({
  ownerId,
  limit = PAGE_SIZE,
  scenario = MOCK_SCENARIOS.NORMAL,
  store = sessionMockImageStore,
  delayMs = MOCK_DELAY_MS,
}) {
  await wait(delayMs);

  if (scenario === MOCK_SCENARIOS.ERROR) {
    throw new Error('MOCK: Không tải được danh sách ảnh (lỗi giả lập).');
  }
  if (scenario === MOCK_SCENARIOS.EMPTY) {
    return { items: [], nextCursor: null };
  }

  const items = store.list(ownerId).slice(0, Math.min(limit, PAGE_SIZE));

  // nextCursor sẽ dùng cho "tải thêm khi cuộn" ở bước sau.
  return { items, nextCursor: null };
}

/** Chi tiết một ảnh MOCK của đúng chủ sở hữu; không có / của người khác => NOT_FOUND (không lộ ảnh). */
export async function getImage({ ownerId, imageId, store = sessionMockImageStore, delayMs = MOCK_DELAY_MS }) {
  await wait(delayMs);
  const doc = store.get(ownerId, imageId);
  if (!doc) throw new AppError(ERROR_CODE.NOT_FOUND, 'MOCK: Không tìm thấy ảnh.');
  return doc;
}

/**
 * Xóa ảnh MOCK. Chỉ ảnh TẢI LÊN TRONG PHIÊN mới xóa được; ảnh mẫu (seed) giữ nguyên như trước => FORBIDDEN.
 * Không có / của người khác => NOT_FOUND.
 */
export async function deleteImage({ ownerId, imageId, store = sessionMockImageStore, delayMs = MOCK_DELAY_MS }) {
  await wait(delayMs);
  const doc = store.get(ownerId, imageId);
  if (!doc) throw new AppError(ERROR_CODE.NOT_FOUND, 'MOCK: Không tìm thấy ảnh.');
  if (doc.uploadedInSession !== true) {
    throw new AppError(ERROR_CODE.FORBIDDEN, 'MOCK: Ảnh mẫu không xóa được; chỉ xóa được ảnh bạn tải lên trong phiên này.');
  }
  store.remove(ownerId, imageId);
  return { imageId, deleted: true, isMock: true };
}
