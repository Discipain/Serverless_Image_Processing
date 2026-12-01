// INFRASTRUCTURE — chính sách "Backend nào được dùng cho chế độ REAL" (Upload, Gallery, Admin, Editor dùng chung).
//
//   Backend loopback (localhost / 127.0.0.1 / [::1]) -> CHỈ trong development (npm run dev). Bản build production chạy trên máy người dùng
//                                                       nên "localhost" không bao giờ là Backend của nhóm => từ chối.
//   Backend từ xa                                     -> BẮT BUỘC https và TÊN MIỀN (không địa chỉ IP), dùng được cả dev lẫn bản build
//                                                       (ví dụ Backend trên Render: https://<service>.onrender.com).
//
// readBackendConfig() đã chặn http cho host không phải loopback, username/password, query, fragment; ở đây kiểm thêm lần nữa (phòng thủ)
// để chính sách không phụ thuộc thứ tự gọi. Hàm thuần: không gọi mạng, không đọc import.meta. Thông báo lỗi KHÔNG in giá trị URL.

export const LOOPBACK_HOSTS = Object.freeze(new Set(['localhost', '127.0.0.1', '[::1]']));

// Tên miền ASCII (punycode cho IDN), ít nhất một dấu chấm, TLD là chữ: loại trừ IPv4 (TLD toàn số) và IPv6 (có "[").
const DNS_HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * @param {{baseUrl: string, isDev: boolean}} input  baseUrl lấy từ readBackendConfig (mode 'real'); isDev phải đúng boolean true mới là development
 * @returns {string|null}  null nếu được phép; ngược lại là thông báo lỗi (tiếng Việt, không chứa URL)
 */
export function checkRealBackendTarget({ baseUrl, isDev }) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return 'VITE_API_BASE_URL không phải URL hợp lệ.';
  }
  const host = url.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) {
    if (isDev === true) return null;
    return (
      'Backend localhost (localhost, 127.0.0.1 hoặc [::1]) chỉ dùng được trong môi trường development (npm run dev); ' +
      'bản build production phải đặt VITE_API_BASE_URL là Backend HTTPS công khai.'
    );
  }
  if (url.protocol !== 'https:') {
    return 'Backend từ xa bắt buộc dùng https (http chỉ cho phép với Backend localhost khi chạy npm run dev).';
  }
  if (!DNS_HOST_RE.test(host)) {
    return 'Backend từ xa phải dùng tên miền HTTPS, không dùng địa chỉ IP (địa chỉ IP chỉ được phép cho Backend localhost khi chạy npm run dev).';
  }
  if (url.username || url.password || url.search || url.hash) {
    return 'VITE_API_BASE_URL không được chứa tên người dùng/mật khẩu, query hoặc fragment.';
  }
  return null;
}
