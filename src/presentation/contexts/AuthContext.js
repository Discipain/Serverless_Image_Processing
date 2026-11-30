import { createContext } from 'react';

/**
 * Giá trị context:
 * {
 *   user: { uid, displayName, email } | null,
 *   initializing: boolean,   // true khi đang khôi phục/kiểm tra phiên đăng nhập
 *   isMock: boolean,         // true = đăng nhập giả lập (MOCK), không phải Firebase thật
 *   mode: 'firebase' | 'mock' | 'misconfigured',
 *   configError: { message, missing[] } | null,  // chỉ có khi mode = 'misconfigured'
 *   authError: Error | null, // lỗi của listener xác thực (đã map, có `code`)
 *   login: () => Promise<user>,   // reject Error có `code` (CANCELLED, POPUP_BLOCKED, NETWORK, CONFIG, ...)
 *   logout: () => Promise<void>,
 *   adminStatus: 'signed-out' | 'checking' | 'granted' | 'denied' | 'error',  // custom claim admin (chỉ để điều hướng giao diện)
 *   isAdmin: boolean,        // adminStatus === 'granted'
 *   adminError: Error | null,
 *   refreshAdminAccess: () => void,  // ép làm mới token rồi đọc lại claim admin
 *   // KHÔNG có ID token trong context: token chỉ đi từ use case xác thực vào header Authorization của Backend client.
 * }
 */
export const AuthContext = createContext(null);
