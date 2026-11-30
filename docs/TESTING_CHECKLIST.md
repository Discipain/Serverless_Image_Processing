# Checklist kiểm thử RC1

Cách dùng: mỗi người sao chép bảng vào issue hoặc tin nhắn, rồi đánh dấu `[x]` khi đạt.
Ghi chú lỗi theo mẫu ở cuối trang. Khi chụp DevTools → Network, **che header `Authorization`**.

Thông tin ghi kèm: tên người test · ngày · nhánh/commit (`git log -1 --oneline`) · trình duyệt · MOCK hay REAL.

## A. Tự động (không cần cloud)

- [ ] `npm ci` chạy thành công
- [ ] `npm run lint` không có lỗi
- [ ] `npm run build` thành công
- [ ] 13 smoke suite: `node tests/smoke/<suite>.mjs .` (trừ `h4b4-harness.mjs`), tất cả `FAILED: 0`
- [ ] `node tests/smoke/repo-hygiene-smoke.mjs .` đạt
- [ ] Backend: `python -m pytest tests` (thư mục `backend/`) đạt toàn bộ
- [ ] Tích hợp offline: `python backend/tests/offline_server.py --port 8765`, rồi `node tests/integration/fe-be-offline.mjs . http://127.0.0.1:8765` đạt

## B. Giao diện chung (MOCK hoặc REAL)

Kiểm tra ở 3 độ rộng: Desktop ≥1280px · Laptop 1024–1279px · Tablet 768–1023px (DevTools → Toggle device toolbar).

- [ ] Landing `/`: hiển thị đủ, nút "Bắt đầu sử dụng" (hoặc "Mở ứng dụng" khi đã đăng nhập) hoạt động
- [ ] Sidebar bên trái, mục đang chọn được tô màu chủ đạo (xanh `#2563EB`)
- [ ] Toàn bộ chữ là tiếng Việt, font, khoảng cách và icon thống nhất
- [ ] Không có màn hình trắng khi F5 ở từng trang
- [ ] Không có chữ vỡ dòng hoặc tràn ngang ở Tablet
- [ ] Ở REAL, **không** thấy nhãn REAL/MOCK, thông báo "môi trường phát triển", tên endpoint hay biến môi trường
- [ ] Ở MOCK, **luôn** thấy nhãn `MOCK` hoặc dòng "Chế độ demo"

## C. Chức năng REAL (cần cấu hình theo SETUP_GUIDE)

Chuẩn bị 2 tài khoản Google test (A và B) và 1 tài khoản admin. Dùng ảnh không nhạy cảm.

| # | Bước | Kỳ vọng | Đạt |
|---|---|---|---|
| 1 | `/login` → Đăng nhập với Google (A) | Vào `/dashboard` | [ ] |
| 2 | `/upload` → chọn JPG/PNG/WebP ≤10 MB | Lần lượt Kiểm tra → Nén → Xin quyền → Tải lên → Xác nhận → "Hoàn tất" | [ ] |
| 3 | Network khi upload | `authorize` 200 · 3 request tới `api.cloudinary.com` · `confirm` 200 | [ ] |
| 4 | Chọn file sai định dạng hoặc >10 MB | Báo lỗi rõ ràng, không gửi request | [ ] |
| 5 | `/gallery` | Ảnh mới nằm đầu lưới, thumbnail tải từ `res.cloudinary.com` | [ ] |
| 6 | Bấm ảnh → `/gallery/{id}` | Xem được 3 phiên bản; F5 vẫn mở được | [ ] |
| 7 | `/dashboard` | Số ảnh và dung lượng khớp Thư viện | [ ] |
| 8 | Đăng nhập B, dán URL chi tiết ảnh của A | Báo không có quyền (403), không lộ thông tin ảnh | [ ] |
| 9 | A: Xóa ảnh → Xác nhận | `DELETE` 204, ảnh biến mất khỏi lưới; Firestore không còn `images/{id}` | [ ] |
| 10 | Tài khoản không phải admin mở `/admin` | Trang "không có quyền"; sidebar không có mục Quản trị | [ ] |
| 11 | Admin: "Kiểm tra lại quyền" → `/admin` | Số liệu 24h khớp, trễ tối đa 5 phút | [ ] |
| 12 | Đăng xuất | Về `/login`; nút Back không mở lại trang cần đăng nhập | [ ] |
| 13 | Tắt Backend rồi mở `/gallery` | Báo lỗi kết nối kèm nút thử lại, không trắng trang | [ ] |

## D. Chức năng MOCK (không cần cấu hình)

- [ ] Đăng nhập (MOCK) → vào Tổng quan
- [ ] Upload một ảnh → nén thật, kết quả có nhãn MOCK
- [ ] Thư viện MOCK: thanh "Thử trạng thái MOCK" chuyển được Bình thường / Rỗng / Lỗi
- [ ] Xóa ảnh vừa tải trong phiên → ảnh biến mất

## Mẫu báo lỗi

```
Tiêu đề: [RC1][Trang] mô tả ngắn
Môi trường: MOCK/REAL · trình duyệt · độ rộng màn hình · commit
Các bước: 1) … 2) …
Kỳ vọng: …
Thực tế: … (mã HTTP, ảnh chụp đã che token)
```
