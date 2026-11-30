// PRESENTATION — hàm thuần (test được trong Node). Tính số liệu Dashboard từ CÁC ẢNH ĐÃ TẢI (trang đầu, ≤ 20 ảnh mới nhất).
// KHÔNG phải thống kê toàn bộ thư viện: không có API tổng hợp cho người dùng (CONTRACT chỉ có /admin/stats cho admin).
//
// Quy tắc: chỉ cộng những ảnh CÓ số liệu; không đủ dữ liệu => null (giao diện hiện "Chưa có dữ liệu"), không bao giờ đoán 0.
// Tỷ lệ tiết kiệm = 1 − Σprocessed / Σoriginal, chỉ trên các ảnh có CẢ HAI số (không lấy trung bình savedPercent từng ảnh).

const size = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/**
 * @param {Array<{status?: string, originalSize?: number, processedSize?: number}>} items
 * @param {boolean} hasMore  còn ảnh chưa tải (=> số lượng hiển thị dạng "n+")
 */
export function computeDashboardMetrics(items, hasMore = false) {
  const list = Array.isArray(items) ? items : [];
  let originalTotal = 0;
  let originalCount = 0;
  let processedTotal = 0;
  let processedCount = 0;
  let pairOriginal = 0;
  let pairProcessed = 0;
  let pairCount = 0;
  const byStatus = {};

  for (const item of list) {
    const original = size(item?.originalSize);
    const processed = size(item?.processedSize);
    if (original !== null) {
      originalTotal += original;
      originalCount += 1;
    }
    if (processed !== null) {
      processedTotal += processed;
      processedCount += 1;
    }
    if (original !== null && processed !== null && original > 0) {
      pairOriginal += original;
      pairProcessed += processed;
      pairCount += 1;
    }
    const status = typeof item?.status === 'string' ? item.status : 'UNKNOWN';
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }

  return {
    count: list.length,
    hasMore: hasMore === true,
    originalTotal: originalCount > 0 ? originalTotal : null,
    originalCount,
    processedTotal: processedCount > 0 ? processedTotal : null,
    processedCount,
    savedPercent: pairCount > 0 ? Math.round((1 - pairProcessed / pairOriginal) * 1000) / 10 : null,
    savedBasis: pairCount,
    byStatus,
  };
}
