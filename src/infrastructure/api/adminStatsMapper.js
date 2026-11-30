// INFRASTRUCTURE — tham số và ÁNH XẠ response của GET /admin/stats?window=24h (CONTRACT mục 8).
//
// Thuần JavaScript: không gọi mạng, không import React/Firebase. Dùng chung cho backendClient (thật) và adapter MOCK.
//
// Response CONTRACT:
//   { "byStatus": {"DONE": 95, "FAILED": 2}, "total": 97, "avgProcessingMs": 1840, "p95ProcessingMs": 3200,
//     "savedPercent": 83.2, "window": "24h" }
// Backend trả `null` cho avg/p95/savedPercent khi chưa có dữ liệu (không bịa 0) — giao diện hiện "Chưa có dữ liệu".
//
// FAIL-CLOSED: sai cấu trúc => lỗi INVALID_RESPONSE, KHÔNG hiển thị một phần. Field lạ bị bỏ qua (không đưa vào model).

import { ERROR_CODE } from '../../application/errors';
import { BACKEND_ERROR_KIND as KIND, backendError } from './backendErrors';

export const ADMIN_STATS_PATH = '/admin/stats';
/** Các cửa sổ thời gian CONTRACT hỗ trợ (hiện chỉ 24h). */
export const ADMIN_STATS_WINDOWS = Object.freeze(['24h']);
export const DEFAULT_ADMIN_STATS_WINDOW = '24h';

const STATUS_KEY_RE = /^[A-Z_]{1,32}$/;
const MAX_STATUS_KEYS = 32;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isNullableMetric = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

function invalid(reason) {
  return backendError(ERROR_CODE.UNKNOWN, KIND.INVALID_RESPONSE, `Backend trả về thống kê quản trị không hợp lệ (${reason}).`, {
    retryable: false,
  });
}

/** Kiểm tra `window` TRƯỚC khi gọi mạng. Sai => lỗi VALIDATION (không gửi request). */
export function normalizeAdminStatsWindow(window = DEFAULT_ADMIN_STATS_WINDOW) {
  if (!ADMIN_STATS_WINDOWS.includes(window)) {
    throw backendError(ERROR_CODE.VALIDATION, KIND.BAD_REQUEST, `Cửa sổ thống kê không được hỗ trợ (chỉ ${ADMIN_STATS_WINDOWS.join(', ')}).`);
  }
  return window;
}

export function buildAdminStatsPath(window = DEFAULT_ADMIN_STATS_WINDOW) {
  return `${ADMIN_STATS_PATH}?window=${encodeURIComponent(normalizeAdminStatsWindow(window))}`;
}

/**
 * @param {unknown} body  JSON đã parse
 * @param {string} expectedWindow  cửa sổ đã yêu cầu; response phải trả đúng cửa sổ đó
 * @returns {Readonly<{byStatus: Readonly<Record<string, number>>, total: number, avgProcessingMs: number|null,
 *   p95ProcessingMs: number|null, savedPercent: number|null, window: string}>}
 */
export function mapAdminStats(body, expectedWindow = DEFAULT_ADMIN_STATS_WINDOW) {
  if (!isObject(body)) throw invalid('không phải đối tượng JSON');
  const { byStatus, total, avgProcessingMs, p95ProcessingMs, savedPercent, window } = body;

  if (!isObject(byStatus)) throw invalid('byStatus');
  const entries = Object.entries(byStatus);
  if (entries.length > MAX_STATUS_KEYS) throw invalid('byStatus quá nhiều trạng thái');
  let sum = 0;
  const statusCounts = {};
  for (const [key, count] of entries) {
    if (!STATUS_KEY_RE.test(key) || !isCount(count)) throw invalid(`byStatus.${key.slice(0, 32)}`);
    statusCounts[key] = count;
    sum += count;
  }
  if (!isCount(total)) throw invalid('total');
  if (sum !== total) throw invalid('tổng byStatus khác total');
  if (!isNullableMetric(avgProcessingMs)) throw invalid('avgProcessingMs');
  if (!isNullableMetric(p95ProcessingMs)) throw invalid('p95ProcessingMs');
  // savedPercent = (1 − Σprocessed/Σoriginal) × 100: tối đa 100, có thể ÂM nếu bản xử lý lớn hơn bản gốc.
  if (savedPercent !== null && !(typeof savedPercent === 'number' && Number.isFinite(savedPercent) && savedPercent <= 100)) {
    throw invalid('savedPercent');
  }
  if (window !== expectedWindow) throw invalid('window không khớp yêu cầu');

  return Object.freeze({
    byStatus: Object.freeze(statusCounts),
    total,
    avgProcessingMs,
    p95ProcessingMs,
    savedPercent,
    window,
  });
}
