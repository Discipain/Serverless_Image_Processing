# Serverless Image Processing

Đồ án Điện toán đám mây: ứng dụng web tối ưu và quản lý ảnh theo mô hình **Hybrid Edge-Cloud**.

- Ảnh được kiểm tra và nén thành 3 bản WebP (thumbnail ≤200px, medium ≤800px, full) **ngay trên trình duyệt**.
- Backend FastAPI cấp **chữ ký upload** → trình duyệt tải thẳng lên **Cloudinary** → Backend **xác minh** asset rồi ghi **Firestore**.
- Đăng nhập Google bằng **Firebase Authentication**. Mỗi người chỉ xem và xóa được ảnh của mình. Trang Quản trị cần custom claim `admin`.

API chính thức: [CONTRACT.md](CONTRACT.md). Lược đồ dữ liệu: [SCHEMA.md](SCHEMA.md).

## Cấu trúc mã nguồn

| Thành phần | Nhánh | Thư mục |
|---|---|---|
| Frontend React + Vite | `feat/web` | thư mục gốc (`src/`, `tests/`) |
| Backend FastAPI | `feat/backend-integration-fix` | `backend/` |
| **Bản RC1 đã ghép cả hai** | `release/rc1-clean` | cả hai |

Để kiểm thử toàn bộ hệ thống, hãy dùng nhánh **`release/rc1-clean`**.

## Chạy nhanh (MOCK, không cần tài khoản cloud)

Yêu cầu: Node.js `^20.19` hoặc `>=22.12`.

```bash
git clone https://github.com/Discipain/Serverless_Image_Processing.git
cd Serverless_Image_Processing
git checkout release/rc1-clean
npm ci
npm run dev            # mở http://localhost:5173
```

Không có `.env.local` thì ứng dụng chạy ở chế độ **MOCK**: đăng nhập giả lập, dữ liệu mẫu, có nhãn `MOCK` trên giao diện.

## Chạy đầy đủ (REAL)

REAL cần Firebase project, Cloudinary và Backend chạy cục bộ. Làm theo [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md):

1. Cấu hình Firebase (Google Auth, Firestore, Web App) và deploy rules + indexes.
2. Tạo `backend/.venv` (Python 3.12) và cấu hình `backend/.env`.
3. Cấu hình Frontend `.env.local` với `VITE_*_MODE=real`.
4. Khởi động cả hai bằng **một lệnh**:

```bash
npm run dev:fullstack                  # Backend :8000 + Frontend :5173, đọc .env.local
npm run dev:fullstack -- --mode e2e    # dùng .env.e2e.local thay cho .env.local
npm run dev:fullstack -- --check       # chỉ kiểm tra cấu hình, không khởi động
```

Lệnh này kiểm tra dependencies, credentials và cấu hình hai bên. Nếu thiếu hoặc sai, lệnh báo lỗi rõ ràng và **không** tự chuyển sang MOCK. Nhấn **Ctrl+C** để dừng cả hai server.
Chi tiết ở [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) mục 6.

> Backend `localhost` chỉ được dùng khi chạy dev server (`npm run dev` hoặc `npm run dev:fullstack`). Bản build chạy REAL khi trỏ tới Backend **HTTPS có tên miền** (ví dụ Render).

## Deploy lên Internet (Firebase Hosting + Render Free)

Frontend lên Firebase Hosting (Spark), Backend FastAPI lên Render Free Web Service, đều REAL. Hướng dẫn từng bước: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

```bash
cp env.production.example .env.production.local   # điền giá trị PUBLIC
npm run build:deploy                               # kiểm tra cấu hình -> build -> kiểm tra dist/
npm run deploy:hosting -- --project <project-id>   # bắt buộc --project, từ chối project chính thức của nhóm
```

## Image Editor (chỉnh sửa ảnh)

Mở mục **Chỉnh sửa ảnh** trên sidebar, hoặc bấm nút **Chỉnh sửa** ở trang Tải ảnh lên, trên thẻ Thư viện hay ở trang Chi tiết ảnh.

- `/editor`: chọn ảnh từ máy. `/editor/:imageId`: mở ảnh đã lưu (bản WebP đầy đủ trên Cloudinary).
- **Công cụ:**
  - Cắt (tự do, 1:1, 4:3, 16:9, 9:16), xoay 90°, lật ngang hoặc dọc, đổi kích thước theo pixel (có khóa tỷ lệ).
  - 7 điều chỉnh: độ sáng, tương phản, bão hòa, phơi sáng, độ sắc nét, nhiệt độ màu, làm mờ.
  - 7 bộ lọc.
  - Hoàn tác / Làm lại (Ctrl+Z / Ctrl+Y), đặt lại tất cả, phóng to / thu nhỏ, vừa màn hình, so sánh Trước / Sau.
- Mọi chỉnh sửa xử lý **pixel thật** trên trình duyệt (Canvas). Ảnh xem trước được thu nhỏ để chạy nhanh, nhưng ảnh xuất luôn đủ độ phân giải.
- **Lưu ảnh:** tạo một **ảnh mới**, với `imageId` mới và tên dạng `ten-anh-edited.webp`, qua đúng luồng upload có chữ ký hiện có. Ảnh nguồn **không** bị ghi đè hay xóa.
- **Tải xuống:** tải kết quả đang chỉnh sửa về máy dưới dạng JPG, PNG hoặc WebP (chọn được chất lượng và tên file), kể cả khi chưa lưu. Thư viện và trang Chi tiết cũng có nút Tải xuống.
- Rời trang khi chưa lưu sẽ được hỏi xác nhận.
- URL ảnh Cloudinary là URL **công khai**: ai có link đều xem được ảnh. Upload có chữ ký chỉ bảo vệ việc **ghi** ảnh.

## Kiểm thử

| Lệnh | Ý nghĩa |
|---|---|
| `npm run lint` · `npm run build` | Frontend |
| `node tests/smoke/<suite>.mjs .` | 15 smoke suite Frontend, gồm `editor-smoke.mjs` của Image Editor và `deploy-smoke.mjs` của cấu hình deploy (không cần cloud) |
| `cd backend && python -m pytest tests` | Backend (auth, Firestore, Cloudinary đều giả) |
| `python backend/tests/offline_server.py --port 8765` + `node tests/integration/fe-be-offline.mjs . http://127.0.0.1:8765` | Tích hợp FE↔BE qua HTTP, không cloud |

Sau khi deploy: `npm run verify:production -- --dist dist` (Chrome headless, xác nhận runtime REAL và hash bundle, xem [tests/README.md](tests/README.md)).

Checklist kiểm thử thủ công cho cả nhóm: [docs/TESTING_CHECKLIST.md](docs/TESTING_CHECKLIST.md). Kịch bản E2E REAL: [docs/REAL_MODE_E2E.md](docs/REAL_MODE_E2E.md).

## Bảo mật

- **Không commit** `.env`, `.env.local`, service-account JSON, OAuth client secret, refresh token hay Cloudinary API secret.
  `.gitignore` đã chặn các file này và test `repo-hygiene` sẽ fail nếu chúng bị theo dõi.
- Biến `VITE_*` được nhúng vào trình duyệt nên chỉ chứa cấu hình công khai. Secret chỉ đặt ở `backend/.env` (local) hoặc Environment/Secret Files của Render (deploy).
- Mỗi người dùng credential do nhóm trưởng cấp, không dùng lại khóa cũ đã từng chia sẻ.

Lịch sử thay đổi: [CHANGELOG.md](CHANGELOG.md).
