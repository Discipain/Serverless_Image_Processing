import { useMemo, useSyncExternalStore } from 'react';
import { createImageDeleteController, EMPTY_DELETE_STATE } from './imageDeleteController';

const subscribeNone = () => () => {};
const getEmpty = () => EMPTY_DELETE_STATE;
const ignore = () => false;
const ignoreAsync = () => Promise.resolve(false);

/**
 * Xóa ảnh trong Gallery REAL (DELETE /images/{imageId}). Trả về state của imageDeleteController + các hành động.
 *  - `deleteImage` null (MOCK / cấu hình sai / chưa đăng nhập) => `enabled: false`, không có nút xóa, không có request.
 *  - Đổi user (onRemoved đổi theo controller Gallery mới) => controller xóa mới; request cũ bị abort, kết quả muộn bị bỏ qua.
 *
 * @param {Object} options
 * @param {Function|null} options.deleteImage  GalleryServices.deleteImage
 * @param {(imageId: string) => void} options.onRemoved  useGalleryList().removeItem
 */
export function useImageDelete({ deleteImage, onRemoved } = {}) {
  const controller = useMemo(
    () =>
      typeof deleteImage === 'function' && typeof onRemoved === 'function'
        ? createImageDeleteController({ deleteImage, onRemoved })
        : null,
    [deleteImage, onRemoved],
  );
  const snapshot = useSyncExternalStore(
    controller ? controller.subscribe : subscribeNone,
    controller ? controller.getSnapshot : getEmpty,
    controller ? controller.getSnapshot : getEmpty,
  );
  return useMemo(
    () => ({
      ...snapshot,
      enabled: controller !== null,
      requestDelete: controller ? controller.requestDelete : ignore,
      cancel: controller ? controller.cancel : ignore,
      confirmDelete: controller ? controller.confirmDelete : ignoreAsync,
      dismissNotice: controller ? controller.dismissNotice : ignore,
    }),
    [snapshot, controller],
  );
}
