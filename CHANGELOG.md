# Changelog

## [RC1] — 2026-11-30

Bản phát hành thử nghiệm đầu tiên để cả nhóm kiểm thử. Nhánh: `release/rc1-clean` (Frontend `feat/web` + Backend `feat/backend-integration-fix`).

### Chức năng
- Đăng nhập Google bằng Firebase Authentication. Có chế độ MOCK khi chưa cấu hình.
- Kiểm tra và nén ảnh trên trình duyệt thành 3 bản WebP (thumbnail ≤200px, medium ≤800px, full).
- Signed upload theo CONTRACT: `POST /images/cloudinary/authorize` → upload Cloudinary có chữ ký → `POST /images/cloudinary/confirm`.
  Có thử lại và hủy; khi Backend yêu cầu chờ (`Retry-After`) thì nút thử lại bị khóa trong thời gian đó.
- Thư viện ảnh có phân trang (`GET /images`), trang chi tiết (`GET /images/{id}`) và xóa có xác nhận (`DELETE /images/{id}`).
- Trang Tổng quan và trang Quản trị (`GET /admin/stats`, cần claim `admin`).
- Backend: xác minh Firebase ID token, chỉ trả ảnh của chủ sở hữu, giới hạn số grant mỗi giờ, CORS fail-closed.

### Giao diện
- Light mode tối giản, màu chủ đạo `#2563EB`, sidebar bên trái, toàn bộ tiếng Việt.
- REAL: bỏ nhãn REAL, các thông báo dành cho developer và chi tiết kỹ thuật (endpoint, public_id, URL nội bộ).
- MOCK: vẫn hiển thị rõ nhãn `MOCK` hoặc "Chế độ demo" cùng công cụ chọn kịch bản.

### Tài liệu
- `README.md`, `docs/SETUP_GUIDE.md`, `docs/TESTING_CHECKLIST.md`, `docs/REAL_MODE_E2E.md`.
- `CONTRACT.md` đồng bộ theo bản chính thức trên `dev` (#11).

### Kiểm thử
- Frontend: lint, build, 13 smoke suite. Backend: pytest. Tích hợp FE↔BE offline qua HTTP.
- E2E REAL trên trình duyệt: **chưa nghiệm thu đầy đủ** (xem Known Issues trong báo cáo bàn giao).
