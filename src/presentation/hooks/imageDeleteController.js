// PRESENTATION — bộ điều khiển XÓA ảnh trong Gallery REAL. JavaScript thuần: KHÔNG import React, Firebase hay Infrastructure.
//
// Là một "store" nhỏ (subscribe / getSnapshot) để hook `useImageDelete` gắn vào React bằng useSyncExternalStore (test được trong Node).
// Luồng: requestDelete (mở hộp thoại xác nhận) -> confirmDelete (gọi DELETE /images/{imageId}) -> kết quả:
//   - 204: gọi onRemoved(imageId) để gỡ ảnh khỏi lưới (không tải lại trang) + thông báo "Đã xóa".
//   - 404 (không tồn tại / đã xóa rồi): cũng gỡ khỏi lưới, thông báo rõ là ảnh không còn trên máy chủ.
//   - lỗi khác (400/401/403/429/503/mạng...): ảnh GIỮ NGUYÊN trong lưới, lỗi hiện ngay trên thẻ ảnh; người dùng tự bấm xóa lại.
// Quy tắc:
//   - Single-flight theo imageId: đang xóa thì mọi lần bấm thêm (xác nhận lại, mở lại hộp thoại) đều bị bỏ qua ĐỒNG BỘ => không request trùng.
//   - Không retry tự động (backendClient chỉ làm mới token 401 đúng một lần).
//   - Dừng (unmount / đổi user): abort request đang bay, response muộn bị bỏ qua (không gỡ ảnh, không ghi state).

import { ERROR_CODE } from '../../application/errors';

export const EMPTY_DELETE_STATE = Object.freeze({
  confirm: null, // { imageId, name } khi hộp thoại xác nhận đang mở
  deletingIds: Object.freeze([]),
  errors: Object.freeze({}), // imageId -> { message, retryable }
  notice: null, // { kind: 'success' | 'info', message }
});

const RETRY_HINT = 'Hãy thử xóa lại.';

/**
 * Chuyển lỗi của use case xóa thành hành vi giao diện, theo bảng lỗi CONTRACT signed mục 7.
 * Dựa vào `code` + `details.httpStatus`/`details.kind` (không dựa vào chuỗi detail, vì Backend có thể trả detail khác nhau cho 401).
 * @returns {{ outcome: 'removed'|'error'|'ignored', message: string, retryable: boolean }}
 */
export function describeDeleteError(error) {
  const status = error?.details?.httpStatus;
  const kind = error?.details?.kind;
  const detail = typeof error?.details?.detail === 'string' ? error.details.detail : null;
  const code = error?.code;
  const fail = (message, retryable = false) => ({ outcome: 'error', message, retryable });

  if (code === ERROR_CODE.CANCELLED) return { outcome: 'ignored', message: '', retryable: false };
  if (status === 404 || code === ERROR_CODE.NOT_FOUND) {
    return { outcome: 'removed', message: 'Ảnh không còn tồn tại trên máy chủ (có thể đã được xóa trước đó) nên đã được gỡ khỏi thư viện.', retryable: false };
  }
  if (status === 503) {
    return fail(`Chưa xóa được: dịch vụ xóa tạm thời không khả dụng (HTTP 503${detail ? `, ${detail}` : ''}). Ảnh vẫn được giữ nguyên. ${RETRY_HINT}`, true);
  }
  if (typeof status === 'number' && status >= 500) {
    return fail(`Máy chủ gặp lỗi khi xóa (HTTP ${status}). Ảnh có thể chưa bị xóa. ${RETRY_HINT}`, true);
  }
  if (status === 401 || code === ERROR_CODE.UNAUTHENTICATED) {
    return fail('Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Hãy đăng xuất, đăng nhập lại rồi thử xóa.');
  }
  if (status === 403 || code === ERROR_CODE.FORBIDDEN) return fail('Bạn không có quyền xóa ảnh này.');
  if (status === 400 && detail === 'Unsupported provider') {
    return fail('Ảnh này không lưu trên Cloudinary nên Backend không hỗ trợ xóa (Unsupported provider).');
  }
  if (status === 400 || code === ERROR_CODE.VALIDATION) {
    return fail(`Yêu cầu xóa không hợp lệ${detail ? ` (${detail})` : ''}.`);
  }
  if (status === 429 || code === ERROR_CODE.QUOTA_EXCEEDED) return fail('Bạn thao tác quá nhanh. Hãy chờ một lát rồi thử xóa lại.', true);
  if (code === ERROR_CODE.NETWORK || kind === 'NETWORK' || kind === 'TIMEOUT') {
    return fail('Không kết nối được tới Backend nên chưa rõ ảnh đã bị xóa hay chưa. Hãy thử lại hoặc bấm “Làm mới”.', true);
  }
  return fail(error?.message || 'Không xóa được ảnh. Hãy thử lại.', false);
}

/**
 * @param {Object} options
 * @param {(args: {imageId: string, signal: AbortSignal}) => Promise<unknown>} options.deleteImage  từ GalleryServices (REAL)
 * @param {(imageId: string) => void} options.onRemoved  gỡ ảnh khỏi lưới (useGalleryList().removeItem)
 */
export function createImageDeleteController({ deleteImage, onRemoved } = {}) {
  if (typeof deleteImage !== 'function') throw new TypeError('createImageDeleteController cần hàm deleteImage.');
  if (typeof onRemoved !== 'function') throw new TypeError('createImageDeleteController cần hàm onRemoved.');

  let state = EMPTY_DELETE_STATE;
  const listeners = new Set();
  const inFlight = new Map(); // imageId -> AbortController
  let epoch = 0;

  function set(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of [...listeners]) listener();
  }

  const isDeleting = (imageId) => inFlight.has(imageId);

  function withoutError(imageId) {
    if (!(imageId in state.errors)) return state.errors;
    const next = { ...state.errors };
    delete next[imageId];
    return Object.freeze(next);
  }

  /** Mở hộp thoại xác nhận. Bỏ qua nếu ảnh đang được xóa hoặc đang có hộp thoại cho ảnh KHÁC đang xóa. */
  function requestDelete({ imageId, name } = {}) {
    if (typeof imageId !== 'string' || imageId === '') return false;
    if (isDeleting(imageId)) return false;
    if (state.confirm && isDeleting(state.confirm.imageId)) return false;
    set({ confirm: Object.freeze({ imageId, name: name || imageId }), notice: null });
    return true;
  }

  /** Đóng hộp thoại. Không đóng được khi đang xóa (tránh người dùng tưởng đã hủy). */
  function cancel() {
    if (!state.confirm || isDeleting(state.confirm.imageId)) return false;
    set({ confirm: null });
    return true;
  }

  /** Gửi DELETE cho ảnh trong hộp thoại. Không bao giờ ném lỗi. Trả Promise<boolean>: true nếu ảnh đã được gỡ khỏi lưới. */
  async function confirmDelete() {
    const target = state.confirm;
    if (!target || isDeleting(target.imageId)) return false;
    const { imageId, name } = target;
    const myEpoch = epoch;
    const ac = new AbortController();
    inFlight.set(imageId, ac); // đặt ĐỒNG BỘ: lần bấm thứ hai bị chặn ngay
    set({ deletingIds: Object.freeze([...state.deletingIds, imageId]), errors: withoutError(imageId), notice: null });

    let result;
    try {
      await deleteImage({ imageId, signal: ac.signal });
      result = { outcome: 'removed', message: `Đã xóa ảnh “${name}”.`, kind: 'success' };
    } catch (error) {
      const described = describeDeleteError(error);
      result = { ...described, kind: 'info' };
    } finally {
      if (inFlight.get(imageId) === ac) inFlight.delete(imageId);
    }
    if (myEpoch !== epoch) return false; // đã dừng (unmount/đổi user): bỏ qua response muộn

    const deletingIds = Object.freeze(state.deletingIds.filter((id) => id !== imageId));
    const confirm = state.confirm?.imageId === imageId ? null : state.confirm;
    if (result.outcome === 'removed') {
      onRemoved(imageId);
      set({ deletingIds, confirm, notice: Object.freeze({ kind: result.kind, message: result.message }) });
      return true;
    }
    if (result.outcome === 'ignored') {
      set({ deletingIds, confirm });
      return false;
    }
    set({
      deletingIds,
      confirm,
      errors: Object.freeze({ ...state.errors, [imageId]: Object.freeze({ message: result.message, retryable: result.retryable }) }),
    });
    return false;
  }

  function dismissNotice() {
    if (state.notice) set({ notice: null });
  }

  function stop() {
    epoch += 1;
    for (const ac of inFlight.values()) ac.abort();
    inFlight.clear();
    state = EMPTY_DELETE_STATE;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) stop();
    };
  }

  return Object.freeze({ subscribe, getSnapshot: () => state, requestDelete, cancel, confirmDelete, dismissNotice, isDeleting });
}
