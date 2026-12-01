// COMPOSITION ROOT — nguồn dữ liệu trang Quản trị (GET /admin/stats, CONTRACT mục 8).
//
// Chế độ ĐI THEO Gallery (VITE_GALLERY_MODE, xem createGalleryServices.js) vì cùng là "đọc dữ liệu từ Backend":
//   mock    -> thống kê tính từ kho MOCK dùng chung (không mạng, không token). Mọi số liệu gắn nhãn MOCK.
//   real    -> Backend thật qua backendClient (Bearer token), cùng điều kiện REAL của Gallery (Backend localhost khi npm run dev,
//              hoặc Backend HTTPS từ xa; Firebase Authentication thật). Quyền admin do Backend quyết định (403).
//   invalid -> lỗi cấu hình, KHÔNG fallback MOCK.
// Không gọi mạng khi khởi tạo. Dependency Injection: env, isDev, authServices, fetchImpl, mockStore, now đều truyền được từ test.

import { createBackendServices } from './createBackendServices';
import { resolveGalleryConfig } from './createGalleryServices';
import { GALLERY_MODE } from '../application/galleryMode';
import { createGetAdminStats } from '../application/usecases/getAdminStats';
import { createMockAdminStatsApi } from '../infrastructure/mock/mockAdminStatsApi';

/**
 * @param {Object} [options]
 * @param {Record<string, unknown>} [options.env]  mặc định import.meta.env
 * @param {boolean} [options.isDev]  mặc định import.meta.env.DEV
 * @param {{mode: string, useCases: {getIdToken: Function}}} [options.authServices]
 * @param {typeof fetch} [options.fetchImpl]  chỉ để kiểm thử
 * @param {{listCreatedSince: Function}} [options.mockStore]  kho MOCK dùng chung (bắt buộc ở chế độ mock)
 * @param {() => Date} [options.now]
 * @param {number} [options.mockLatencyMs]
 */
export function createAdminServices({
  env = import.meta.env,
  isDev = import.meta.env.DEV === true,
  authServices,
  fetchImpl,
  mockStore,
  now,
  mockLatencyMs,
} = {}) {
  const getIdToken = authServices?.useCases?.getIdToken;
  const resolved = resolveGalleryConfig({ env, isDev, authMode: authServices?.mode, hasIdToken: typeof getIdToken === 'function' });

  let getStats = null;
  if (resolved.mode === GALLERY_MODE.REAL) {
    const backend = createBackendServices({ config: resolved.backendConfig, getIdToken, fetchImpl });
    getStats = ({ window, signal } = {}) => backend.useCases.getAdminStats({ window, signal });
  } else if (resolved.mode === GALLERY_MODE.MOCK && mockStore) {
    const getAdminStats = createGetAdminStats({
      backendApi: createMockAdminStatsApi({ store: mockStore, now, latencyMs: mockLatencyMs }),
    });
    getStats = ({ window, signal } = {}) => getAdminStats({ window, signal });
  }

  const configError =
    resolved.configError ??
    (getStats === null ? { message: 'Thống kê quản trị MOCK chưa được nối với kho dữ liệu MOCK.', missing: [] } : null);

  return Object.freeze({
    mode: getStats === null ? GALLERY_MODE.INVALID : resolved.mode,
    isMock: getStats !== null && resolved.mode === GALLERY_MODE.MOCK,
    configError: getStats === null ? configError : null,
    getStats,
  });
}
