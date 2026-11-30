import { createContext } from 'react';

/**
 * Nguồn dữ liệu trang Quản trị do composition root (src/app/createAdminServices.js, gọi ở src/main.jsx) truyền vào:
 * {
 *   mode: 'mock' | 'real' | 'invalid',
 *   isMock: boolean,
 *   configError: { message, missing[] } | null,
 *   getStats: ({window, signal}) => Promise<AdminStats> | null,
 * }
 * THIẾU Provider => `null` => useAdminServices() trả lỗi cấu hình (KHÔNG tự dùng MOCK).
 */
export const AdminServicesContext = createContext(null);
