# Changelog

## [Chưa phát hành] — nhánh `fix/editor-saved-image-source`

### Sửa lỗi: Image Editor / Tải xuống không mở được ảnh đã lưu
- Trước đây, mọi trường hợp đều chỉ báo một câu chung: *"không có bản lưu trữ hợp lệ… (không thuộc kho ảnh đã cấu hình)"*. Nay `describeDeliveryUrl` (`editorRules.js`) phân loại và báo đúng nguyên nhân:
  - ảnh thiếu `variants.webp`;
  - ảnh thuộc **Cloudinary cloud khác** (nêu tên cloud của ảnh và cloud đang dùng);
  - URL không an toàn;
  - ảnh Google Drive.
- `canOpen` dùng **cùng** allowlist với lúc tải ảnh. Ảnh không mở được sẽ không hiện nút Chỉnh sửa/Tải xuống, thay vì hiện nút rồi mới báo lỗi.
- Chính sách giữ nguyên: chỉ tải `https://res.cloudinary.com/<VITE_CLOUDINARY_CLOUD_NAME>/...` do Backend trả về, không cho URL tùy ý, không chuyển sang MOCK.

## [Chưa phát hành] — nhánh `feat/production-deployment`

### Sửa lỗi production: REAL trong bản build
- Bản build bị khóa ở lỗi "Gallery REAL chỉ chạy trong môi trường development". Upload, Gallery, Admin và Editor nay dùng chung một chính sách
  `checkRealBackendTarget` (`src/infrastructure/api/backendTarget.js`):
  - Backend `localhost` chỉ được dùng khi `npm run dev`.
  - Backend từ xa phải dùng **https + tên miền** (không dùng IP, không dùng http); khi đó REAL chạy được trong bản build.
- Vẫn fail closed: thiếu hoặc sai cấu hình thì hiện lỗi cấu hình, không chuyển sang MOCK, không upload unsigned. Không đổi CONTRACT hay API.

### Deploy
- `render.yaml`: Render Blueprint cho Backend.
  - Gói Free, `uvicorn` chạy trên `$PORT`, health check `/health`, không auto deploy.
  - Service account được nạp qua Secret File `/etc/secrets/firebase-admin.json`; Cloudinary key và secret khai báo `sync: false`.
  - CORS chỉ gồm Hosting của nhóm (https) và Vite dev localhost.
- `firebase.json`: thêm header `no-cache` và header bảo mật. Rewrite React Router giữ nguyên.
- `env.production.example` và `scripts/deploy.mjs`:
  - `npm run build:deploy` chạy kiểm tra cấu hình → build → kiểm tra `dist/` (không có bí mật, không có source map, không trỏ Backend localhost).
  - `npm run deploy:hosting -- --project <id>` từ chối project nhóm nếu thiếu `--allow-team-project`.
- Tài liệu: `docs/DEPLOYMENT.md`. Lệnh `npm run dev:fullstack` giữ nguyên.
- `npm run verify:production` (`tests/e2e/production-runtime-probe.mjs`) kiểm tra runtime thật bằng Chrome headless, đối chiếu hash bundle với `dist/`.
- `dist/build-info.json` ghi commit, nhánh, dirty, thời điểm build, Backend và project. `build:deploy` từ chối working tree chưa commit; `deploy:hosting` từ chối bản DIRTY; probe đọc và đối chiếu file này.

## [Chưa phát hành] — nhánh `feat/image-editor`

### Image Editor
- Route `/editor` (mở ảnh từ máy) và `/editor/:imageId` (mở ảnh đã lưu). Trang được tải theo nhu cầu (lazy) và nằm trong ProtectedRoute.
- Lối vào: mục "Chỉnh sửa ảnh" trên sidebar; nút trên trang Upload, thẻ Gallery và trang Chi tiết.
- Xử lý pixel thật: crop (tự do và theo tỷ lệ), xoay, lật, resize có khóa tỷ lệ, 7 điều chỉnh, 7 bộ lọc.
- Điều khiển: Undo/Redo (giới hạn số bước và bộ nhớ), đặt lại, zoom, vừa màn hình, so sánh Trước/Sau, cảnh báo khi chưa lưu.
- Lưu bản chỉnh sửa thành ảnh **mới** qua pipeline signed hiện có (authorize → upload có chữ ký → confirm). Không thêm API, field hay thay đổi CONTRACT.
- Tải xuống JPG/PNG/WebP có chọn chất lượng và tên file; JPG được tô nền trắng cho vùng trong suốt. Gallery và trang Chi tiết tải file bằng Blob.
- Mở ảnh đã lưu chỉ từ URL Backend trả về, thuộc đúng Cloudinary cloud đã cấu hình. Token Firebase không bao giờ được gửi sang Cloudinary.
- Không thêm dependency. ESLint bỏ qua `**/.venv`.

### Kiểm thử
- `tests/smoke/editor-smoke.mjs`: 187 check, gồm hồi quy cho các lỗi tìm thấy khi review.
- E2E REAL trên Firebase/Cloudinary test cá nhân (Chrome headless): 33/33. Chi tiết trong báo cáo bàn giao.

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
