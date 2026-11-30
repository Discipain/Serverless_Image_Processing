// DOMAIN — lịch sử Undo/Redo có giới hạn số bước VÀ giới hạn bộ nhớ.
// Mỗi mục là { base, params }; nhiều mục có thể dùng chung một `base` (đổi thông số không sao chép ảnh).
// Khi một `base` không còn mục nào tham chiếu (bị cắt khỏi lịch sử), `onRelease(base)` được gọi đúng một lần để giải phóng.

/**
 * @param {Object} options
 * @param {{base: object, params: object}} options.initial
 * @param {number} [options.limit]      số mục tối đa
 * @param {number} [options.maxBytes]   tổng dung lượng các base khác nhau tối đa (mục hiện tại luôn được giữ)
 * @param {(base: object) => number} [options.sizeOf]
 * @param {(base: object) => void} [options.onRelease]
 */
export function createEditHistory({ initial, limit = 20, maxBytes = Infinity, sizeOf = () => 0, onRelease = () => {} }) {
  let entries = [initial];
  let index = 0;

  const bases = (list) => new Set(list.map((e) => e.base));
  function releaseDropped(before, after) {
    const keep = bases(after);
    for (const base of bases(before)) if (!keep.has(base)) onRelease(base);
  }
  const totalBytes = (list) => [...bases(list)].reduce((sum, b) => sum + sizeOf(b), 0);

  function enforce() {
    const before = entries;
    let next = entries;
    while (next.length > limit || (next.length > 1 && index > 0 && totalBytes(next) > maxBytes)) {
      if (index === 0) break; // không bao giờ bỏ mục hiện tại
      next = next.slice(1);
      index -= 1;
    }
    if (next !== before) {
      entries = next;
      releaseDropped(before, next);
    }
  }

  return {
    current: () => entries[index],
    canUndo: () => index > 0,
    canRedo: () => index < entries.length - 1,
    size: () => entries.length,
    position: () => index,
    /** Thêm mục mới; xóa nhánh Redo. */
    push(entry) {
      const before = entries;
      entries = [...entries.slice(0, index + 1), entry];
      index = entries.length - 1;
      releaseDropped(before, entries); // base chỉ còn ở nhánh redo bị bỏ
      enforce();
      return entries[index];
    },
    undo() {
      if (index > 0) index -= 1;
      return entries[index];
    },
    redo() {
      if (index < entries.length - 1) index += 1;
      return entries[index];
    },
    /** Giải phóng mọi base (khi đóng Editor). */
    dispose() {
      releaseDropped(entries, []);
      entries = [];
      index = -1;
    },
  };
}
