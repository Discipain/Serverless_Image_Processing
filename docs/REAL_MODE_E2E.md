# Cấu hình REAL mode và hướng dẫn kiểm thử E2E

> Tài liệu chỉ liệt kê **tên biến**, không có giá trị. Không dán key, token hay mật khẩu vào tài liệu, chat hay commit.

## 0. Điều kiện bắt buộc trước khi chạy E2E

Trạng thái RC1: môi trường E2E đã được dựng (Firebase project test riêng, rules + indexes đã deploy, Cloudinary namespace `e2e`), nhưng **kịch bản ở mục 3 chưa được nghiệm thu đầy đủ trên trình duyệt**. Kết quả từng bước ghi vào [TESTING_CHECKLIST.md](TESTING_CHECKLIST.md).

Phải đủ 4 điều kiện sau mới bắt đầu:

1. **Chỉ dùng credentials mới, cấp riêng cho E2E.** Chủ dự án tạo service-account key và cấu hình Cloudinary cho môi trường test.
   Không dùng credential nào từng được chia sẻ qua repo, chat hay tài liệu.
2. **Đặt key mới ngoài repo.** Ví dụ `D:\LocalCredentials\sip-e2e-adminsdk.json`, rồi trỏ tới nó bằng `GOOGLE_APPLICATION_CREDENTIALS` hoặc `FIREBASE_CREDENTIALS_FILE`. `.gitignore` của cả hai repo đã chặn mọi tên file dạng `*adminsdk*.json`, `client_secret*.json` và `credentials/`. Các test `tests/smoke/repo-hygiene-smoke.mjs` (FE) và `backend/tests/test_repo_hygiene.py` (BE) sẽ **fail** nếu có file như vậy bị theo dõi.
3. **Dùng namespace test cô lập:**
   - Đặt `UPLOAD_ENVIRONMENT=e2e` (chỉ `[a-z0-9-]`, tối đa 20 ký tự) để mọi `public_id` có dạng `hybrid/e2e/<imageId>/...`, tách khỏi `dev`.
   - `UPLOAD_ENVIRONMENT` **không** tách Firestore: collection `images` dùng chung trong project. Tốt nhất dùng một Firebase project riêng cho test; nếu dùng chung, `/admin/stats` sẽ đếm cả ảnh của người khác trong 24h.
   - Dùng **tài khoản Google test riêng** (không phải tài khoản thật của thành viên).
   - Chỉ xóa ảnh do chính kịch bản E2E tạo ra.
4. **Cấp quyền admin cho tài khoản test.** Chủ dự án tự làm việc này bằng Admin SDK với key mới (xem mục 4). Không ai được tự cấp quyền admin cho tài khoản bất kỳ.

## 1. Backend (nhánh `release/rc1-clean` hoặc `feat/backend-integration-fix`, thư mục `backend/`)

Tạo file `backend/.env` (đã bị `.gitignore` chặn, **không commit**) dựa trên `backend/.env.example`:

| Biến | Giá trị cho E2E |
|---|---|
| `IMAGE_STORE` | `firestore` |
| `FIREBASE_PROJECT_ID` | project id Firebase |
| `FIREBASE_CREDENTIALS_FILE` *hoặc* `GOOGLE_APPLICATION_CREDENTIALS` | đường dẫn key **mới**, nằm ngoài repo |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | của Cloudinary test |
| `CLOUDINARY_CONFIRM_MODE` | `signed` |
| `CLOUDINARY_SIGNED_UPLOAD_ENABLED` | `true` |
| `UPLOAD_ENVIRONMENT` | `e2e` |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` |

Muốn chạy E2E mà **không sửa** `backend/.env` đang dùng hằng ngày: đặt các biến E2E làm biến môi trường của tiến trình. Biến môi trường được ưu tiên hơn `.env`:

```bash
FIREBASE_PROJECT_ID=<project test> FIREBASE_CREDENTIALS_FILE=<key test, ngoài repo> UPLOAD_ENVIRONMENT=e2e \n  uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Chạy Backend:

```bash
cd backend
python -m pytest tests                       # phải đạt trước khi chạy thật
uvicorn app.main:app --port 8000
```

## 2. Frontend (`release/rc1-clean` hoặc `feat/web`)

Tạo file `.env.local`, hoặc `.env.e2e.local` để giữ riêng bộ cấu hình E2E (cả hai đều bị `.gitignore` chặn), dựa trên `.env.example`:

| Biến | Giá trị REAL |
|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` | cấu hình **Web App** (công khai) của Firebase |
| `VITE_BACKEND_MODE` | `real` |
| `VITE_API_BASE_URL` | `http://localhost:8000` |
| `VITE_UPLOAD_MODE` | `real` |
| `VITE_GALLERY_MODE` | `real` (Gallery, Tổng quan, Chi tiết **và Quản trị**) |
| `VITE_CLOUDINARY_CLOUD_NAME` | tên cloud Cloudinary test |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | **để trống**: REAL chỉ dùng signed upload |

Chạy Frontend:

```bash
npm run dev -- --force                              # dùng .env.local
npm run dev -- --mode e2e --force --port 5173 --strictPort   # dùng .env.e2e.local
```

REAL chỉ bật khi đủ cả 4 điều kiện:
- Backend chạy ở localhost;
- chạy bằng `npm run dev`;
- dùng Firebase Auth thật;
- cấu hình hợp lệ.

Thiếu một điều kiện thì trang hiện **lỗi cấu hình** và **không** tự chuyển sang MOCK.

## 3. Kịch bản E2E (tài khoản test, namespace `e2e`)

| # | Bước | Kỳ vọng |
|---|---|---|
| 1 | Mở `/login`, đăng nhập Google bằng **tài khoản test A** | Vào `/dashboard`, nhãn REAL |
| 2 | `/upload`: chọn ảnh JPG ≤ 10 MB | Nén 3 bản → authorize → upload Cloudinary có chữ ký → confirm `DONE` |
| 3 | `/gallery` | Ảnh vừa tải nằm đầu lưới, thumbnail tải từ `res.cloudinary.com` |
| 4 | Bấm ảnh → `/gallery/{id}` | Xem được 3 phiên bản; F5 vẫn mở được |
| 5 | Đăng nhập **tài khoản test B**, dán URL chi tiết ảnh của A | 403, không lộ thông tin ảnh |
| 6 | Tài khoản A: Xóa ảnh → Xác nhận | 204, ảnh biến mất khỏi lưới; 3 asset `hybrid/e2e/<imageId>/(thumb|medium|full)` bị xóa trên Cloudinary; doc `images/<imageId>` biến mất, `uploadGrants/<imageId>` chuyển `DELETED` |
| 7 | Tài khoản **không** có claim admin mở `/admin` | Trang "không có quyền"; sidebar không có mục Quản trị |
| 8 | Tài khoản admin (mục 4) bấm "Kiểm tra lại quyền", mở `/admin` | Số liệu 24h khớp số ảnh vừa tạo, với độ trễ cache tối đa 5 phút |
| 9 | Đăng xuất | Về `/login`, không còn dữ liệu phiên cũ |

Ghi lại bằng chứng cho từng bước:
- ảnh chụp màn hình;
- mã HTTP trong DevTools → Network;
- log Backend, chỉ phần loại lỗi.

Bằng chứng **không** được chứa token: khi chụp tab Network, che header `Authorization`.

## 4. Cấp custom claim `admin` (chỉ chủ dự án làm)

Chạy trên máy của chủ dự án, với key **mới** nằm ngoài repo. **Không commit** script này:

```python
import firebase_admin
from firebase_admin import auth, credentials

firebase_admin.initialize_app(credentials.Certificate(r"<đường dẫn key mới, ngoài repo>"))
auth.set_custom_user_claims("<uid tài khoản test admin>", {"admin": True})
```

Claim chỉ có hiệu lực ở **token mới**. Sau khi cấp, trong ứng dụng bấm **"Kiểm tra lại quyền"** (lệnh này ép làm mới token) hoặc đăng xuất rồi đăng nhập lại.

Frontend đọc claim chỉ để hiện hoặc ẩn giao diện. Quyền thật luôn do Backend kiểm tra: `require_admin` trả 403 nếu `admin` không đúng là boolean `true`.

## 5. Kiểm thử đã có, không cần cloud

| Lệnh | Phạm vi |
|---|---|
| `npm run lint`, `npm run build` | Frontend |
| `EMPTY_ENV_DIR=<thư mục rỗng> node tests/smoke/<file>.mjs .` | 13 smoke suite của Frontend: MOCK/REAL qua fetch giả, SSR giao diện |
| `node tests/smoke/repo-hygiene-smoke.mjs .` | Chặn credentials bị commit lại |
| `python -m pytest tests` (thư mục `backend/`) | Backend dùng auth giả, kho RAM, Firestore giả và Cloudinary giả |
| `python tests/offline_server.py --port 8765` (BE), sau đó `node tests/integration/fe-be-offline.mjs . http://127.0.0.1:8765` (FE) | Tích hợp FE↔BE qua HTTP thật trên máy cục bộ: auth giả, kho RAM, không cloud |

**Các kiểm thử này KHÔNG thay thế E2E ở mục 3.** Chúng không đụng tới Google login, Firebase ID token thật, Firestore hay Cloudinary.
