// APPLICATION — không import React, Firebase hay lớp Presentation/Infrastructure.
//
// Thống kê quản trị: GET /admin/stats?window=24h qua port `backendApi` (CONTRACT mục 8).
// Quyền admin do Backend kiểm tra từ custom claim trong token (403 nếu không phải admin). Use case không tự quyết quyền.

import { AppError, ERROR_CODE } from '../errors';

export function createGetAdminStats({ backendApi }) {
  return async function getAdminStats({ window = '24h', signal } = {}) {
    if (typeof window !== 'string' || window === '') {
      throw new AppError(ERROR_CODE.VALIDATION, 'Thiếu cửa sổ thời gian thống kê.');
    }
    if (typeof backendApi.getAdminStats !== 'function') {
      throw new AppError(ERROR_CODE.CONFIG, 'Backend client chưa hỗ trợ thống kê quản trị.');
    }
    return backendApi.getAdminStats(window, { signal });
  };
}
