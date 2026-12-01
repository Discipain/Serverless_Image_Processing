# Checklist kiểm thử RC1

Cách dùng: mỗi người sao chép bảng vào issue hoặc tin nhắn, rồi đánh dấu `[x]` khi đạt.
Ghi chú lỗi theo mẫu ở cuối trang. Khi chụp DevTools → Network, **che header `Authorization`**.

Thông tin ghi kèm: tên người test · ngày · nhánh/commit (`git log -1 --oneline`) · trình duyệt · MOCK hay REAL.

## A. Tự động (không cần cloud)

- [ ] `npm ci` chạy thành công
- [ ] `npm run lint` không có lỗi
- [ ] `npm run build` thành công
- [ ] 15 smoke suite: `node tests/smoke/<suite>.mjs .` (trừ `h4b4-harness.mjs`, có `editor-smoke.mjs`, `deploy-smoke.mjs`), tất cả `FAILED: 0`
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
- [ ] Image Editor ở MOCK: có nhãn `MOCK`; Lưu tạo ảnh mới trong phiên; ảnh mẫu (không có file thật) không mở được trong Editor

## E. Image Editor

| # | Bước | Kỳ vọng | Đạt |
|---|---|---|---|
| E1 | Sidebar → Chỉnh sửa ảnh → chọn JPG/PNG/WebP từ máy | Ảnh hiện giữa màn hình, thanh trên có tên và kích thước | [ ] |
| E2 | Chọn file sai định dạng hoặc > 10 MB | Báo lỗi, không mở Editor | [ ] |
| E3 | Thư viện → thẻ ảnh → **Chỉnh sửa** | Mở `/editor/{id}` với đúng ảnh (bản full, không phải thumbnail) | [ ] |
| E4 | Cắt tự do, rồi lần lượt các tỷ lệ 1:1, 4:3, 16:9, 9:16 → Áp dụng | Kích thước trên thanh trên đổi đúng tỷ lệ | [ ] |
| E5 | Xoay trái/phải, lật ngang/dọc | Ảnh đổi đúng hướng; xoay thì đổi rộng ↔ cao | [ ] |
| E6 | Kích thước: nhập chiều rộng khi đang khóa tỷ lệ | Chiều cao tự tính theo tỷ lệ; Áp dụng đổi kích thước | [ ] |
| E7 | Kéo từng thanh trượt trong 7 điều chỉnh | Ảnh xem trước đổi ngay | [ ] |
| E8 | Chọn lần lượt 7 bộ lọc | Ảnh nhỏ minh họa và ảnh chính đổi theo | [ ] |
| E9 | Hoàn tác / Làm lại (nút và Ctrl+Z / Ctrl+Y), Đặt lại tất cả | Quay về đúng các bước trước đó | [ ] |
| E10 | Phóng to, thu nhỏ, Vừa màn hình, Trước / Sau | Hoạt động; Trước hiển thị ảnh gốc | [ ] |
| E11 | Đã chỉnh sửa, chưa lưu → bấm mục khác trên sidebar / tải lại trang | Hỏi xác nhận trước khi rời trang | [ ] |
| E12 | Tải xuống → JPG, PNG, WebP; đổi chất lượng và tên file | Hiện kích thước và dung lượng; file mở được, giống ảnh đang sửa | [ ] |
| E13 | Lưu ảnh | Nút bị khóa khi đang lưu, có tiến độ; báo "Đã lưu bản chỉnh sửa mới" | [ ] |
| E14 | Thư viện sau khi lưu | Có thêm ảnh `...-edited.webp`; ảnh nguồn vẫn còn, không bị đổi | [ ] |
| E15 | Bấm "Mở bản đã lưu" | Mở lại bản chỉnh sửa để sửa tiếp | [ ] |
| E16 | Thẻ Thư viện / trang Chi tiết → Tải xuống | Tải về file `.webp` (không chỉ mở tab mới) | [ ] |
| E17 | Tài khoản B mở `/editor/{id của A}` | Báo không có quyền, không hiện ảnh | [ ] |
| E18 | Kiểm tra Desktop, Laptop, Tablet (≤1023px) và Mobile (≤640px) | Bố cục không vỡ; trên mobile thanh công cụ thành hàng ngang | [ ] |

## Mẫu báo lỗi

```
Tiêu đề: [RC1][Trang] mô tả ngắn
Môi trường: MOCK/REAL · trình duyệt · độ rộng màn hình · commit
Các bước: 1) … 2) …
Kỳ vọng: …
Thực tế: … (mã HTTP, ảnh chụp đã che token)
```
