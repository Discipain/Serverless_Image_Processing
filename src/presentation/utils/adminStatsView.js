// PRESENTATION — hàm thuần (test được trong Node): định dạng thống kê quản trị và phân loại lỗi để chọn hành động.

const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const intFormat = new Intl.NumberFormat('vi-VN');

export const ADMIN_STATUS_LABELS = Object.freeze({
  DONE: 'Hoàn tất',
  PROCESSING: 'Đang xử lý',
  PENDING: 'Đang chờ',
  FAILED: 'Lỗi',
  UNKNOWN: 'Không rõ',
});
const STATUS_ORDER = ['DONE', 'PROCESSING', 'PENDING', 'FAILED'];

/** Thời lượng ms -> "840 ms" / "1,8 giây". null -> null (giao diện hiện "Chưa có dữ liệu"). */
export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return ms < 1000 ? `${intFormat.format(Math.round(ms))} ms` : `${numberFormat.format(ms / 1000)} giây`;
}

/**
 * @param {{byStatus: Record<string, number>, total: number, avgProcessingMs: number|null, p95ProcessingMs: number|null,
 *   savedPercent: number|null, window: string}} stats  (đã qua mapAdminStats)
 */
export function toAdminStatsView(stats) {
  const total = stats.total;
  const keys = Object.keys(stats.byStatus);
  const ordered = [...STATUS_ORDER.filter((k) => keys.includes(k)), ...keys.filter((k) => !STATUS_ORDER.includes(k)).sort()];
  const statusRows = ordered.map((key) => {
    const count = stats.byStatus[key];
    return {
      key,
      label: ADMIN_STATUS_LABELS[key] ?? key,
      count,
      countText: intFormat.format(count),
      percent: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
    };
  });
  const done = stats.byStatus.DONE ?? 0;
  const failed = stats.byStatus.FAILED ?? 0;
  return {
    total,
    totalText: intFormat.format(total),
    isEmpty: total === 0,
    avgText: formatDuration(stats.avgProcessingMs),
    p95Text: formatDuration(stats.p95ProcessingMs),
    savedText: stats.savedPercent === null ? null : `${numberFormat.format(stats.savedPercent)}%`,
    // Tỷ lệ thành công trên ảnh ĐÃ CÓ KẾT QUẢ (DONE + FAILED); chưa có ảnh nào kết thúc => null.
    successText: done + failed > 0 ? `${numberFormat.format(Math.round((done / (done + failed)) * 1000) / 10)}%` : null,
    statusRows,
    windowText: stats.window === '24h' ? '24 giờ qua' : stats.window,
  };
}

/**
 * Lỗi khi tải thống kê -> tiêu đề + hành động gợi ý.
 *   forbidden : Backend trả 403 (token không có claim admin=true, vd quyền vừa bị thu hồi) => "Kiểm tra lại quyền".
 *   login     : 401 / không lấy được token => đăng nhập lại.
 *   retry     : mạng, timeout, 5xx, dữ liệu sai... => "Thử lại".
 */
export function describeAdminError(error) {
  const code = error?.code;
  if (code === 'FORBIDDEN') return { kind: 'forbidden', title: 'Tài khoản không có quyền quản trị' };
  if (code === 'UNAUTHENTICATED') return { kind: 'login', title: 'Phiên đăng nhập không còn hợp lệ' };
  if (code === 'CONFIG') return { kind: 'config', title: 'Cấu hình thống kê quản trị không hợp lệ' };
  return { kind: 'retry', title: 'Không tải được thống kê quản trị' };
}
