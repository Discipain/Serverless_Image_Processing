// APPLICATION — không import React, Firebase hay lớp Presentation/Infrastructure.
//
// Xóa một ảnh qua Backend: DELETE /images/{imageId} (CONTRACT signed mục 7) qua port `backendApi`.
//  - Backend xác thực bằng Firebase ID token (adapter tự gắn `Authorization: Bearer`), tự kiểm tra ownerId == uid (403 nếu sai),
//    xóa 3 asset Cloudinary rồi mới xóa doc Firestore. Frontend KHÔNG gửi uid/ownerId và KHÔNG tự xóa Cloudinary/Firestore.
//  - Không retry tự động; lỗi giữ nguyên `code` + `details.httpStatus/kind/detail` để Presentation chọn thông báo.
//
// Khác với usecases/deleteImage.js (luồng Firebase Storage cũ của bản client-side, KHÔNG dùng cho Gallery REAL).

import { AppError, ERROR_CODE } from '../errors';

export function createDeleteGalleryImage({ backendApi }) {
  if (typeof backendApi?.deleteImage !== 'function') {
    throw new TypeError('createDeleteGalleryImage cần backendApi.deleteImage.');
  }
  return async function deleteGalleryImage({ imageId, signal } = {}) {
    if (typeof imageId !== 'string' || imageId === '') {
      throw new AppError(ERROR_CODE.VALIDATION, 'Thiếu imageId để xóa ảnh.');
    }
    await backendApi.deleteImage(imageId, { signal });
    return Object.freeze({ imageId });
  };
}
