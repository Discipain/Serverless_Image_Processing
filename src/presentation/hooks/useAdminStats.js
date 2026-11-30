import { useCallback, useEffect, useState } from 'react';

/**
 * Tải thống kê quản trị MỘT lần khi mở trang và mỗi khi bấm "Làm mới".
 * - Hủy request (AbortController) khi rời trang / tải lại; kết quả muộn của request cũ bị bỏ qua.
 * - Không tự retry, không polling (Backend đã cache 5 phút).
 * @param {((args: {window: string, signal: AbortSignal}) => Promise<object>) | null} getStats
 * @param {string} window
 */
export function useAdminStats(getStats, window = '24h') {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ nonce: -1, status: 'loading', data: null, error: null, fetchedAt: null });

  useEffect(() => {
    if (typeof getStats !== 'function') return undefined;
    const controller = new AbortController();
    let active = true;
    getStats({ window, signal: controller.signal }).then(
      (data) => {
        if (active) setState({ nonce, status: 'ready', data, error: null, fetchedAt: new Date() });
      },
      (error) => {
        if (active && error?.code !== 'CANCELLED') setState((prev) => ({ ...prev, nonce, status: 'error', error }));
      },
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [getStats, window, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // Đang chờ kết quả của lần tải hiện tại => loading (giữ data cũ để không nhấp nháy khi làm mới).
  const status = state.nonce === nonce ? state.status : 'loading';
  return { status, data: state.data, error: status === 'error' ? state.error : null, fetchedAt: state.fetchedAt, reload };
}
