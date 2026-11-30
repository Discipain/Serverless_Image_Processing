// PRESENTATION — hàm thuần: suy ra trạng thái quyền quản trị cho AuthProvider (test được trong Node, không cần React).

/**
 * @param {Object} input
 * @param {string|null} input.uid  người dùng hiện tại (null = chưa đăng nhập)
 * @param {boolean} input.hasChecker  composition root có cung cấp use case checkAdminAccess không
 * @param {{uid: string|null, nonce: number, status: string, error: unknown}} input.check  kết quả kiểm tra gần nhất
 * @param {number} input.nonce  lượt kiểm tra hiện tại (tăng khi bấm "Kiểm tra lại quyền")
 * @returns {'signed-out'|'checking'|'granted'|'denied'|'error'}
 *   Kết quả của người dùng KHÁC hoặc lượt CŨ không bao giờ được dùng (=> 'checking' cho tới khi có kết quả mới).
 *   Không có checker => 'denied' (đóng an toàn: không bao giờ tự coi là admin).
 */
export function deriveAdminStatus({ uid, hasChecker, check, nonce }) {
  if (!uid) return 'signed-out';
  if (!hasChecker) return 'denied';
  if (check?.uid === uid && check?.nonce === nonce) return check.status;
  return 'checking';
}
