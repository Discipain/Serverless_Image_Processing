// Presentation — cung cấp trạng thái xác thực cho React.
// KHÔNG import Firebase SDK, adapter hay firebaseClient: chỉ dùng các use case xác thực do composition root
// (src/app/createAuthServices.js, được gọi ở src/main.jsx) truyền vào qua prop `services` (Dependency Injection).
// Chế độ MOCK / Firebase / lỗi cấu hình do composition root quyết định; component này không tự đoán.
//
// Quyền quản trị (CONTRACT mục 0.2/8): đọc custom claim `admin` qua use case checkAdminAccess mỗi khi người dùng đổi, và khi bấm
// "Kiểm tra lại quyền" (ép làm mới token để nhận claim vừa cấp/thu hồi). Kết quả CHỈ để điều hướng giao diện; Backend vẫn trả 403
// cho người không phải admin. Token KHÔNG đi vào context.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from './AuthContext';
import { deriveAdminStatus } from '../utils/adminAccess';

const NO_ADMIN_CHECK = Object.freeze({ uid: null, nonce: -1, status: 'checking', error: null });

/**
 * @param {Object} props
 * @param {{
 *   mode: string, isMock: boolean, configError: ({message: string, missing: string[]}|null),
 *   useCases: { observeAuthState: Function, loginWithGoogle: Function, logout: Function, getIdToken: Function,
 *               checkAdminAccess?: Function }
 * }} props.services  kết quả của createAuthServices()
 */
export function AuthProvider({ services, children }) {
  const { useCases, mode, isMock, configError } = services;
  const [session, setSession] = useState({ user: null, initializing: true });
  const [authError, setAuthError] = useState(null);
  // Kết quả kiểm tra quyền admin, gắn với uid + lượt kiểm tra (nonce) để bỏ qua kết quả muộn của người dùng/lượt cũ.
  const [adminCheck, setAdminCheck] = useState(NO_ADMIN_CHECK);
  const [adminRecheck, setAdminRecheck] = useState({ nonce: 0, force: false });
  const checkAdminAccess = useCases.checkAdminAccess;
  const uid = session.user?.uid ?? null;

  // Theo dõi phiên đăng nhập (Firebase: khôi phục phiên sau khi F5). Hủy đăng ký khi unmount.
  useEffect(() => {
    return useCases.observeAuthState(
      (user) => {
        setSession({ user, initializing: false });
        if (user) setAuthError(null);
        // Đăng xuất: bỏ kết quả quyền cũ để lần đăng nhập sau (kể cả cùng uid) luôn đọc lại claim.
        else setAdminCheck(NO_ADMIN_CHECK);
      },
      (error) => {
        // Lỗi listener: giữ nguyên người dùng hiện tại, chỉ kết thúc trạng thái "đang khởi tạo" và báo lỗi.
        setAuthError(error);
        setSession((current) => (current.initializing ? { ...current, initializing: false } : current));
      },
    );
  }, [useCases]);

  useEffect(() => {
    if (!uid || typeof checkAdminAccess !== 'function') return undefined;
    let active = true;
    const { nonce, force } = adminRecheck;
    checkAdminAccess({ forceRefresh: force }).then(
      (isAdmin) => {
        if (active) setAdminCheck({ uid, nonce, status: isAdmin === true ? 'granted' : 'denied', error: null });
      },
      (error) => {
        if (active) setAdminCheck({ uid, nonce, status: 'error', error });
      },
    );
    return () => {
      active = false;
    };
  }, [uid, checkAdminAccess, adminRecheck]);

  const refreshAdminAccess = useCallback(() => setAdminRecheck((r) => ({ nonce: r.nonce + 1, force: true })), []);

  const adminStatus = deriveAdminStatus({
    uid,
    hasChecker: typeof checkAdminAccess === 'function',
    check: adminCheck,
    nonce: adminRecheck.nonce,
  });
  const adminError = adminStatus === 'error' ? adminCheck.error : null;

  const login = useCallback(async () => {
    const user = await useCases.loginWithGoogle();
    setSession({ user, initializing: false });
    setAuthError(null);
    return user;
  }, [useCases]);

  const logout = useCallback(async () => {
    await useCases.logout();
    setSession({ user: null, initializing: false });
    setAdminCheck(NO_ADMIN_CHECK);
  }, [useCases]);

  const value = useMemo(
    () => ({
      user: session.user,
      initializing: session.initializing,
      isMock,
      mode,
      configError,
      authError,
      login,
      logout,
      // 'signed-out' | 'checking' | 'granted' | 'denied' | 'error'
      adminStatus,
      isAdmin: adminStatus === 'granted',
      adminError,
      refreshAdminAccess,
    }),
    [session, isMock, mode, configError, authError, login, logout, adminStatus, adminError, refreshAdminAccess],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
