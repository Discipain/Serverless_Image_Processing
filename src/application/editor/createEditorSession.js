// APPLICATION — một phiên chỉnh sửa ảnh (thuần, không React/Canvas): thao tác hình học, thông số màu, Undo/Redo, trạng thái chưa lưu.
// Hình học (crop/xoay/lật/resize) tạo raster nền MỚI; điều chỉnh/bộ lọc chỉ là thông số áp lên nền khi hiển thị/xuất (không phá hủy).
// Dùng với useSyncExternalStore: subscribe/getSnapshot; snapshot đổi tham chiếu sau mỗi thay đổi.

import { cropRaster, flipRaster, rasterBytes, resizeRasterBilinear, rotateRaster } from '../../domain/editor/raster';
import { DEFAULT_PARAMS, normalizeParams, sameParams } from '../../domain/editor/pixelOps';
import { createEditHistory } from '../../domain/editor/editHistory';
import { EDITOR_MAX_EDGE, EDITOR_MAX_PIXELS, HISTORY_LIMIT, HISTORY_MAX_BYTES } from '../../domain/editor/editorRules';

/**
 * @param {Object} options
 * @param {{width: number, height: number, data: Uint8ClampedArray}} options.raster  ảnh nguồn đã giải mã
 * @param {(raster: object, width: number, height: number) => object} [options.resize]  Infrastructure truyền bản Canvas chất lượng cao
 * @param {(raster: object) => void} [options.onRelease]
 */
export function createEditorSession({ raster, resize = resizeRasterBilinear, onRelease = () => {}, limit = HISTORY_LIMIT, maxBytes = HISTORY_MAX_BYTES }) {
  const original = raster;
  const history = createEditHistory({
    initial: Object.freeze({ base: original, params: DEFAULT_PARAMS }),
    limit,
    maxBytes,
    sizeOf: rasterBytes,
    onRelease: (base) => {
      if (base !== original) onRelease(base);
    },
  });
  const listeners = new Set();
  let saved = history.current();
  let snapshot = null;
  let disposed = false;

  function build() {
    const entry = history.current();
    snapshot = Object.freeze({
      entry, // mục lịch sử hiện tại: định danh phiên bản để đối chiếu khi lưu
      base: entry.base,
      params: entry.params,
      width: entry.base.width,
      height: entry.base.height,
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      dirty: entry !== saved,
      steps: history.position(),
    });
  }
  build();
  const notify = () => {
    build();
    for (const l of [...listeners]) l();
  };
  const commit = (entry) => {
    if (disposed) return;
    history.push(Object.freeze(entry));
    notify();
  };
  const current = () => history.current();

  return {
    original,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,

    rotate(direction) {
      if (disposed) return;
      commit({ base: rotateRaster(current().base, direction), params: current().params });
    },
    flip(axis) {
      if (disposed) return;
      commit({ base: flipRaster(current().base, axis), params: current().params });
    },
    /** rect theo pixel của ảnh hiện tại. */
    crop(rect) {
      if (disposed) return;
      const base = current().base;
      const out = cropRaster(base, rect);
      if (out.width === base.width && out.height === base.height) return; // không đổi gì
      commit({ base: out, params: current().params });
    },
    resize(width, height) {
      if (disposed) return;
      const base = current().base;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new RangeError('Kích thước mới phải là số nguyên dương.');
      }
      if (width > EDITOR_MAX_EDGE || height > EDITOR_MAX_EDGE || width * height > EDITOR_MAX_PIXELS) {
        throw new RangeError(`Kích thước tối đa là ${EDITOR_MAX_EDGE}px mỗi cạnh và ${EDITOR_MAX_PIXELS / 1_000_000} MP.`);
      }
      if (width === base.width && height === base.height) return;
      commit({ base: resize(base, width, height), params: current().params });
    },
    /** Ghi thông số màu/bộ lọc vào lịch sử (gọi khi người dùng THẢ thanh trượt, không phải mỗi lần kéo). */
    setParams(params) {
      if (disposed) return;
      const next = normalizeParams(params);
      if (sameParams(next, current().params)) return;
      commit({ base: current().base, params: next });
    },
    /** Về ảnh gốc, bỏ mọi chỉnh sửa (vẫn Undo được). */
    reset() {
      if (disposed) return;
      const entry = current();
      if (entry.base === original && sameParams(entry.params, DEFAULT_PARAMS)) return;
      commit({ base: original, params: DEFAULT_PARAMS });
    },
    undo() {
      if (disposed) return;
      if (!history.canUndo()) return;
      history.undo();
      notify();
    },
    redo() {
      if (disposed) return;
      if (!history.canRedo()) return;
      history.redo();
      notify();
    },
    /**
     * Đánh dấu một phiên bản đã được lưu (Backend xác nhận DONE). `entry` = snapshot.entry lúc BẮT ĐẦU lưu (mặc định: hiện tại).
     * Nếu ảnh đã đổi sau đó, ảnh hiện tại vẫn là "chưa lưu"; chỉ phiên bản đã gửi đi được coi là đã lưu.
     */
    markSaved(entry = current()) {
      if (disposed) return;
      saved = entry;
      notify();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      history.dispose();
      listeners.clear();
    },
  };
}
