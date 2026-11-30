import { useContext } from 'react';
import { AdminServicesContext } from '../contexts/AdminServicesContext';

const MISSING_PROVIDER = Object.freeze({
  mode: 'invalid',
  isMock: false,
  configError: Object.freeze({
    message: 'Ứng dụng thiếu AdminServicesContext.Provider nên không có nguồn thống kê quản trị. Không dùng MOCK thay thế; hãy nối Provider ở src/main.jsx.',
    missing: Object.freeze(['AdminServicesContext.Provider']),
  }),
  getStats: null,
});

/** Nguồn thống kê quản trị. Thiếu Provider => lỗi cấu hình, không MOCK, không gọi mạng. */
export function useAdminServices() {
  return useContext(AdminServicesContext) ?? MISSING_PROVIDER;
}
