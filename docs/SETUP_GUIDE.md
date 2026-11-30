# Hướng dẫn cấu hình môi trường

> Tài liệu chỉ nêu **tên biến** và cách lấy giá trị. Không dán key, token, secret vào tài liệu, chat hay commit.
> Môi trường **chung của nhóm** chỉ được kết nối sau khi nhóm trưởng xác nhận credentials mới và phân quyền.
> Mỗi thành viên có thể tự tạo **Firebase project riêng để test** (mục 2): làm như vậy không ảnh hưởng dữ liệu của nhóm.

## 1. Cài đặt công cụ

| Công cụ | Phiên bản | Ghi chú |
|---|---|---|
| Node.js | `^20.19` hoặc `>=22.12` | Frontend (Vite 8) |
| Python | **3.12** | Backend; các gói trong `requirements.txt` không cài được trên 3.14 |
| Firebase CLI | mới nhất | `npm i -g firebase-tools` — chỉ cần để deploy rules/indexes |

```bash
# Frontend (thư mục gốc repo, nhánh release/rc1-clean)
npm ci

# Backend
cd backend
python -m venv .venv               # dùng Python 3.12
.venv\Scripts\activate             # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
```

## 2. Firebase

1. Firebase Console → tạo project (hoặc dùng project nhóm khi được cấp quyền).
2. **Authentication** → Sign-in method → bật **Google**. Authentication → Settings → Authorized domains phải có `localhost`.
   Hãy mở ứng dụng bằng `http://localhost:5173`. Với `127.0.0.1`, Google sẽ báo lỗi `auth/unauthorized-domain`.
3. **Firestore Database** → Create database (Native mode).
4. Project settings → General → **Your apps** → thêm **Web App**. Mục *SDK setup and configuration* chứa các giá trị `VITE_FIREBASE_*` cho Frontend.
5. Project settings → **Service accounts** → *Generate new private key*. File JSON này là **secret**:
   - lưu **ngoài thư mục repo**, ví dụ `D:\LocalCredentials\<tên>.json`;
   - không gửi qua chat và không commit.

### Deploy Firestore rules và indexes

Repo có sẵn `firestore.rules` và `firestore.indexes.json`. **Luôn ghi rõ `--project`** để không deploy nhầm vào project khác (`.firebaserc` đang trỏ tới project chung của nhóm):

```bash
firebase login
firebase deploy --only firestore:rules,firestore:indexes --project <project-id>
```

Index cần vài phút để build xong. Trong thời gian đó, Gallery có thể trả lỗi `FAILED_PRECONDITION`.

## 3. Cloudinary (Signed Upload)

1. Cloudinary Console → Dashboard: lấy **Cloud name**, **API Key**, **API Secret**.
2. API Key và API Secret chỉ đặt trong `backend/.env`, **không bao giờ** đặt vào `VITE_*`.
3. Luồng chính thức là **signed upload**: Backend ký từng `public_id`, Frontend không dùng upload preset.
   Nếu tài khoản có *unsigned upload preset* cũ, người quản trị nên tắt nó trong Settings → Upload.
4. `UPLOAD_ENVIRONMENT` (chỉ gồm `[a-z0-9-]`, tối đa 20 ký tự) tách asset theo môi trường: `public_id` có dạng `hybrid/<env>/<imageId>/(thumb|medium|full)`.
   Mỗi người nên dùng giá trị riêng (ví dụ `dev-<tên>` hoặc `e2e`) để không lẫn ảnh của nhau.

## 4. Backend — `backend/.env`

Sao chép `backend/.env.example` thành `backend/.env` (file này đã được `.gitignore` chặn).

| Biến | Bắt buộc | Giá trị |
|---|---|---|
| `IMAGE_STORE` | ✔ | `firestore` (`memory` chỉ dùng thử cục bộ, mất dữ liệu khi tắt) |
| `FIREBASE_PROJECT_ID` | ✔ nếu khác mặc định | project id. **Không để dòng trống** `FIREBASE_PROJECT_ID=` vì sẽ gây 503 |
| `FIREBASE_CREDENTIALS_FILE` | ✔ khi chạy cục bộ | đường dẫn service-account JSON nằm ngoài repo (hoặc dùng `GOOGLE_APPLICATION_CREDENTIALS`) |
| `CLOUDINARY_CLOUD_NAME` | ✔ | cloud name |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | ✔ | secret, chỉ có ở đây |
| `CLOUDINARY_CONFIRM_MODE` | ✔ | `signed` |
| `CLOUDINARY_SIGNED_UPLOAD_ENABLED` | ✔ | `true` |
| `UPLOAD_ENVIRONMENT` | nên đặt | ví dụ `dev-<tên>`; mặc định `dev` |
| `CORS_ALLOWED_ORIGINS` | tùy chọn | mặc định `http://localhost:5173,http://127.0.0.1:5173` |

Thiếu hoặc sai một biến upload thì `authorize`/`confirm` trả **503**. Backend không bao giờ tự quay về upload không ký.

### CORS

`CORS_ALLOWED_ORIGINS` là danh sách origin cách nhau bằng dấu phẩy, dạng `scheme://host[:port]`:
- không dùng `*`, không có path;
- `http` chỉ hợp lệ cho `localhost`, `127.0.0.1` và `[::1]`.

Nếu sai định dạng, Backend **không khởi động**. Khi chạy Frontend ở cổng khác 5173, phải thêm origin đó vào danh sách.

### Chạy Backend

```bash
cd backend
python -m pytest tests                      # phải xanh trước khi chạy thật (xem mục 9 nếu có test fail)
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Mở `http://127.0.0.1:8000/docs` để xem API. Gọi API không kèm token sẽ nhận 401, đó là phản hồi đúng.

## 5. Frontend — `.env.local`

Sao chép `.env.example` thành `.env.local` (đã được `.gitignore` chặn).

| Biến | REAL | Ghi chú |
|---|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` | ✔ | từ Web App (công khai) |
| `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | tùy chọn | từ Web App |
| `VITE_BACKEND_MODE` | `real` | |
| `VITE_API_BASE_URL` | `http://localhost:8000` | Backend phải ở localhost |
| `VITE_UPLOAD_MODE` | `real` | |
| `VITE_GALLERY_MODE` | `real` | áp dụng cho Thư viện, Tổng quan, Chi tiết và Quản trị |
| `VITE_CLOUDINARY_CLOUD_NAME` | ✔ | trùng với Backend |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | **để trống** | REAL chỉ dùng signed upload |

```bash
npm run dev -- --force          # --force xóa cache của Vite sau khi đổi .env
```

**Giữ nhiều bộ cấu hình song song:** đặt bộ thứ hai vào `.env.<mode>.local` (ví dụ `.env.e2e.local`) rồi chạy
`npm run dev -- --mode e2e --force`. File theo mode sẽ ghi đè `.env.local` mà không cần sửa `.env.local`.

## 6. Chạy Fullstack bằng một lệnh

Sau khi làm xong mục 4 (venv + `backend/.env`) và mục 5 (`.env.local`), chạy từ thư mục gốc repo:

```bash
npm run dev:fullstack                  # Backend :8000 + Frontend :5173, Frontend đọc .env.local
npm run dev:fullstack -- --mode e2e    # Frontend đọc .env.e2e.local (bộ cấu hình riêng, ví dụ project test)
npm run dev:fullstack -- --check       # chỉ kiểm tra, không khởi động server
npm run dev:fullstack -- --self-test   # khởi động, kiểm tra hai server phản hồi rồi tự dừng
```

Lệnh (`scripts/dev-fullstack.mjs`, chạy được trên Windows, macOS và Linux) làm theo thứ tự:

1. **Kiểm tra dependencies**: Node.js, `node_modules` (`npm ci`), thư mục `backend/`, Python trong `backend/.venv` có đủ thư viện.
   Nếu venv ở chỗ khác, đặt biến `BACKEND_PYTHON` trỏ tới `python.exe` của venv đó.
2. **Kiểm tra Backend**: đọc cấu hình bằng chính `app.config` của Backend (`backend/.env` cùng biến môi trường), rồi kiểm tra:
   - `IMAGE_STORE=firestore`;
   - credentials Firebase Admin: file tồn tại, là service-account, đúng `FIREBASE_PROJECT_ID`, nằm ngoài repo;
   - signed upload đã bật, có Cloudinary API key/secret;
   - CORS có `http://localhost:5173`.
3. **Kiểm tra Frontend**: đọc `.env*` theo đúng thứ tự ưu tiên của Vite, rồi kiểm tra:
   - đủ `VITE_FIREBASE_*` bắt buộc;
   - ba biến `VITE_*_MODE` đều là `real`;
   - `VITE_API_BASE_URL=http://localhost:8000`;
   - Firebase project và cloud name **trùng** với Backend.
4. **Kiểm tra cổng** 8000 và 5173 còn trống.
5. **Khởi động** Backend, chờ `/openapi.json` sẵn sàng, rồi khởi động Frontend. Log của hai bên có tiền tố `[BE]`/`[FE]`.

- Bất kỳ bước kiểm tra nào lỗi: lệnh in danh sách lỗi kèm cách sửa, **không khởi động server nào** và **không chuyển sang MOCK**.
  Muốn chạy MOCK, dùng `npm run dev`.
- Giá trị bí mật (API secret, private key) không bao giờ được in ra.
- **Dừng**: nhấn **Ctrl+C**, cả hai server cùng dừng (trên Windows, script dừng cả cây tiến trình).
  Nếu một server tự dừng bất ngờ, server còn lại cũng bị dừng theo.
- Trên Windows, nếu chạy qua `cmd.exe` và sau Ctrl+C thấy câu hỏi `Terminate batch job (Y/N)?`, hãy trả lời `Y`.
  Lúc đó hai server đã dừng rồi; câu hỏi này là của `npm`.

### Image Editor

Image Editor **không cần cấu hình thêm**:
- Mở ảnh đã lưu dùng chung cấu hình với Thư viện (`VITE_GALLERY_MODE`) và `VITE_CLOUDINARY_CLOUD_NAME`.
- Lưu bản chỉnh sửa dùng chung cấu hình với Tải ảnh lên (`VITE_UPLOAD_MODE`).

Editor chỉ mở được ảnh có URL `https://res.cloudinary.com/<VITE_CLOUDINARY_CLOUD_NAME>/...`. Cloud name ở Frontend vì vậy phải trùng với Backend; lệnh `npm run dev:fullstack` đã kiểm tra điều này.
Ảnh được tải trực tiếp từ Cloudinary bằng CORS. Cloudinary mặc định đã cho phép CORS, nên không cần proxy và không gửi token sang Cloudinary.

## 7. Chuyển MOCK / REAL

| Muốn | Cách làm |
|---|---|
| MOCK hoàn toàn | không có `.env.local`, hoặc để trống mọi `VITE_FIREBASE_*` và đặt các `VITE_*_MODE=mock` |
| Đăng nhập thật, dữ liệu MOCK | điền `VITE_FIREBASE_*`, giữ `VITE_UPLOAD_MODE=mock`, `VITE_GALLERY_MODE=mock` |
| REAL đầy đủ | như mục 5 |

Ứng dụng **không bao giờ tự chuyển** từ REAL sang MOCK. Cấu hình thiếu hoặc sai sẽ hiện **lỗi cấu hình**. Sau khi đổi `.env*`, phải dừng rồi chạy lại `npm run dev`.

## 8. Cấp quyền Admin

Chỉ người giữ service-account của project mới cấp được quyền này. Chạy trên máy của người đó, và **không commit script**:

```python
import firebase_admin
from firebase_admin import auth, credentials

firebase_admin.initialize_app(credentials.Certificate(r"<đường dẫn service-account, ngoài repo>"))
auth.set_custom_user_claims("<uid>", {"admin": True})   # uid: Firebase Console → Authentication → Users
```

Claim chỉ có hiệu lực ở token mới. Trong ứng dụng, bấm **"Kiểm tra lại quyền"** hoặc đăng xuất rồi đăng nhập lại.
Backend chỉ chấp nhận `admin` là boolean `true`. Giao diện đọc claim chỉ để ẩn hoặc hiện menu.

## 9. Lỗi cấu hình thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Backend trả `503 Authentication service unavailable` | thiếu credential, file JSON sai đường dẫn, hoặc `FIREBASE_PROJECT_ID=` để trống. Xem log Backend (`DefaultCredentialsError`…) |
| Đăng nhập Google báo `auth/unauthorized-domain` | đang mở bằng `127.0.0.1` hoặc domain lạ. Hãy dùng `http://localhost:5173` hoặc thêm domain vào Authorized domains |
| Trình duyệt báo lỗi CORS | origin của Frontend chưa có trong `CORS_ALLOWED_ORIGINS`, hoặc Frontend chạy ở cổng khác |
| `authorize`/`confirm` trả 503 | chưa đặt đồng thời `CLOUDINARY_CONFIRM_MODE=signed` và `CLOUDINARY_SIGNED_UPLOAD_ENABLED=true`, hoặc thiếu API key/secret |
| Upload báo "Chưa xác minh được ảnh đã tải lên" | API key/secret không thuộc đúng cloud name, hoặc đồng hồ máy lệch nhiều |
| 401 dù đã đăng nhập, log ghi lệch giờ | bật đồng bộ thời gian của hệ điều hành (`FIREBASE_CLOCK_SKEW_SECONDS` tối đa 60) |
| Gallery lỗi ngay sau khi tạo project | index Firestore đang build. Chờ vài phút hoặc kiểm tra lại bước deploy indexes |
| `/admin` báo không có quyền dù đã cấp | token cũ. Bấm "Kiểm tra lại quyền" hoặc đăng nhập lại |
| Trang hiện "Lỗi cấu hình" | thiếu biến bắt buộc, `VITE_API_BASE_URL` không phải localhost, hoặc đang chạy bản build thay vì `npm run dev` |
| `Port 5173 is already in use` / `Cổng 8000 (5173) đang bị tiến trình khác dùng` | một Backend hoặc Vite cũ còn chạy. Hãy tắt nó (`Get-NetTCPConnection -LocalPort 5173` để xem PID), vì chạy ở cổng khác sẽ bị CORS chặn |
| `dev:fullstack` báo "Chưa có môi trường Python cho Backend" | tạo `backend/.venv` theo mục 1, hoặc đặt `BACKEND_PYTHON` trỏ tới venv đã có |
| Editor báo "không thuộc kho ảnh đã cấu hình" | `VITE_CLOUDINARY_CLOUD_NAME` khác cloud của ảnh đã lưu. Hãy dùng cùng cloud với Backend |
| Editor báo lỗi mạng/CORS khi mở ảnh đã lưu | mạng chặn `res.cloudinary.com`, hoặc ảnh đã bị xóa trên Cloudinary. Thử lại hoặc kiểm tra ảnh trong thư viện |
| `dev:fullstack` báo lệch Firebase project hoặc cloud name | `.env.local` (hoặc `.env.<mode>.local`) và `backend/.env` đang trỏ tới hai môi trường khác nhau. Hãy dùng cùng một bộ |
| 10 test Backend fail về `CLOUDINARY_CONFIRM_MODE` | pytest đọc `backend/.env` đang bật `signed`. Chạy `CLOUDINARY_CONFIRM_MODE=disabled CLOUDINARY_SIGNED_UPLOAD_ENABLED=false python -m pytest tests` |
