// INFRASTRUCTURE / MOCK — GET /admin/stats GIẢ LẬP. KHÔNG gọi mạng, KHÔNG có token, KHÔNG phải Backend thật.
//
// Tính thống kê từ KHO MOCK dùng chung (sessionMockImageStore) theo ĐÚNG công thức của Backend (backend/app/services/admin_stats.py):
//   - chỉ ảnh có createdAt trong cửa sổ (24h) — MỌI chủ sở hữu;
//   - byStatus đếm theo status; total = số ảnh;
//   - avg / p95 (nearest-rank) trên ảnh DONE có processingMs hợp lệ;
//   - savedPercent = (1 − Σprocessed / Σoriginal) × 100 trên ảnh DONE có ĐỦ hai số, làm tròn 1 chữ số;
//   - không có dữ liệu => null (không bịa 0).
// Ảnh mẫu MOCK có ngày tạo cố định trong quá khứ nên thường nằm NGOÀI 24h: thống kê chỉ có số liệu sau khi tải ảnh lên trong phiên.
// Response đi qua CÙNG mapper với Backend thật (mapAdminStats) để giao diện xử lý như nhau.

import { mapAdminStats, normalizeAdminStatsWindow } from '../api/adminStatsMapper';
import { cancelledError } from '../api/backendErrors';

const WINDOW_MS = Object.freeze({ '24h': 24 * 60 * 60 * 1000 });

const metric = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Hàm thuần, cùng công thức với Backend. `docs` dùng field của kho MOCK (originalSize, processedSize, processingMs, status). */
export function computeMockAdminStats(docs, window) {
  const byStatus = {};
  const durations = [];
  let originalTotal = 0;
  let processedTotal = 0;
  for (const doc of docs) {
    const status = typeof doc?.status === 'string' && doc.status ? doc.status : 'UNKNOWN';
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    if (status !== 'DONE') continue;
    const ms = metric(doc.processingMs);
    if (ms !== null) durations.push(ms);
    const original = metric(doc.originalSize);
    const processed = metric(doc.processedSize);
    if (original && processed !== null) {
      originalTotal += original;
      processedTotal += processed;
    }
  }
  durations.sort((a, b) => a - b);
  const p95 = durations.length > 0 ? durations[Math.max(0, Math.ceil(0.95 * durations.length) - 1)] : null;
  return {
    byStatus,
    total: docs.length,
    avgProcessingMs: durations.length > 0 ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : null,
    p95ProcessingMs: p95 === null ? null : Math.round(p95),
    savedPercent: originalTotal > 0 ? Math.round((1 - processedTotal / originalTotal) * 1000) / 10 : null,
    window,
  };
}

/**
 * @param {Object} options
 * @param {{listCreatedSince: (since: Date) => object[]}} options.store  kho MOCK dùng chung
 * @param {() => Date} [options.now]
 * @param {number} [options.latencyMs=400]
 */
export function createMockAdminStatsApi({ store, now = () => new Date(), latencyMs = 400 } = {}) {
  if (typeof store?.listCreatedSince !== 'function') {
    throw new TypeError('createMockAdminStatsApi cần kho MOCK có listCreatedSince.');
  }
  return {
    async getAdminStats(window = '24h', { signal } = {}) {
      normalizeAdminStatsWindow(window);
      if (latencyMs > 0) {
        await new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(cancelledError());
          const timer = setTimeout(resolve, latencyMs);
          signal?.addEventListener?.('abort', () => {
            clearTimeout(timer);
            reject(cancelledError());
          }, { once: true });
        });
      }
      if (signal?.aborted) throw cancelledError();
      const since = new Date(now().getTime() - WINDOW_MS[window]);
      return mapAdminStats(computeMockAdminStats(store.listCreatedSince(since), window), window);
    },
  };
}
