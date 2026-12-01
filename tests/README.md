# tests/ — file kiểm thử Frontend (chỉ để kiểm thử, KHÔNG thuộc ứng dụng và không có trong bản build)

Không có file nào ở đây được import từ `src/`. Vite chỉ build `index.html`, nên thư mục này không vào `dist/`.

```
tests/
  README.md
  manual/   cloudinary-check.html, cloudinaryCheck.js     (kiểm thử thủ công H2)
  smoke/    smoke.mjs (H1), h2-smoke.mjs, h3a-smoke.mjs, h4a-smoke.mjs, int3a-gallery-smoke.mjs, int3b-gallery-ui-smoke.mjs,
            int3c1-provider-smoke.mjs, h4b4-signed-upload-smoke.mjs (+ h4b4-harness.mjs: Backend/Cloudinary/auth GIẢ dùng chung), h4b5-upload-mode-smoke.mjs,
            int4-delete-smoke.mjs, upload-gallery-sync-smoke.mjs, admin-stats-smoke.mjs, deploy-smoke.mjs, repo-hygiene-smoke.mjs
  integration/ fe-be-offline.mjs   (FE <-> BE qua HTTP thật, Backend offline: backend/tests/offline_server.py)
  e2e/      production-runtime-probe.mjs   (kiểm tra RUNTIME bản deploy bằng Chrome headless, xem mục e2e/ bên dưới)
```

## manual/ — trang kiểm thử thủ công H2 (Cloudinary)

- Chạy `npm run dev`, rồi mở <http://localhost:5173/tests/manual/cloudinary-check.html>
- Trang **không tự upload**. Chỉ khi chọn ảnh → nén → tick xác nhận → bấm "Upload thật" mới gửi **3 ảnh WebP THẬT**
  lên Cloudinary của nhóm (unsigned preset, không có thao tác xóa). Không gọi Backend, không ghi Firestore.
  Chỉ dùng ảnh thử không nhạy cảm.
- Cần `VITE_CLOUDINARY_CLOUD_NAME` và `VITE_CLOUDINARY_UPLOAD_PRESET` trong `.env.local` (không commit file này).

## smoke/ — smoke test Node + Vite SSR (không gọi mạng)

Mỗi script chạy độc lập, chỉ cần `node_modules` của dự án (đã `npm install`). Không phụ thuộc file nào ngoài repo.
Mạng được thay bằng **XMLHttpRequest giả (H2)**, **fetch giả (H3A)** hoặc **bẫy ném lỗi + đếm request (H4A)**; token trong
test là chuỗi giả. Không gọi Cloudinary, Backend hay Firebase thật.

| Script | Phạm vi | Kết quả mong đợi |
|---|---|---|
| `smoke.mjs` | H1: Auth (Firebase/MOCK), Header (không có công cụ sao chép ID token), Login | `PASSED: 47`, `FAILED: 0` |
| `h2-smoke.mjs` | H2: Cloudinary uploader, upload 3 biến thể | `PASSED: 85`, `FAILED: 0` |
| `h3a-smoke.mjs` | H3A: Backend client, payload confirm, MOCK Backend | `PASSED: 244`, `FAILED: 0` |
| `h4a-smoke.mjs` | H4A: luồng upload Hybrid bằng MOCK | `PASSED: 141`, `FAILED: 0` |
| `int3a-gallery-smoke.mjs` | INT-3A: Gallery API client (`GET /images`, `GET /images/{id}`), ánh xạ schema, MOCK | `PASSED: 188`, `FAILED: 0` |
| `int3b-gallery-ui-smoke.mjs` | INT-3B: chọn MOCK/REAL, controller phân trang, đổi user/response muộn, giao diện Gallery (SSR) | `PASSED: 189`, `FAILED: 0` |
| `int3c1-provider-smoke.mjs` | INT-3C.1 (F1): thiếu `GalleryServicesContext.Provider` — MOCK có cảnh báo; REAL/giá trị lạ -> lỗi cấu hình, không MOCK | `PASSED: 125`, `FAILED: 0` |
| `h4b4-signed-upload-smoke.mjs` | H4B-4: Signed Upload (authorize -> upload có chữ ký -> confirm) qua DI: kiểm tra response authorize, uploader ký, retry/TTL/partial/existing, đổi UID, không fallback, không nối vào ứng dụng | `PASSED: 398`, `FAILED: 0` |
| `h4b5-upload-mode-smoke.mjs` | H4B-5: chọn MOCK/REAL theo `VITE_UPLOAD_MODE` (bảng điều kiện), thiếu Provider, `uploadFlowController` (single-flight, retry thủ công, Retry-After, bắt đầu lại, hủy, đổi UID/đăng xuất/đăng nhập lại, response muộn), giao diện (SSR), Gallery không bị ảnh hưởng, không rò chữ ký/token | `PASSED: 280`, `FAILED: 0` |
| `int4-delete-smoke.mjs` | INT-4: xóa ảnh `DELETE /images/{imageId}` (CONTRACT signed mục 7): request (Bearer, không body/uid, 401 làm mới token 1 lần), bảng lỗi 400/401/403/404/503/mạng, MOCK Backend, hộp thoại xác nhận + single-flight + response muộn (`imageDeleteController`), gỡ ảnh khỏi lưới không reload (`removeItem`), giao diện (SSR) | `PASSED: 111`, `FAILED: 0` |
| `upload-gallery-sync-smoke.mjs` | Regression MOCK Upload → Gallery: ảnh upload DONE vào kho dùng chung (`sessionMockImageStore`) đúng chủ sở hữu, xuất hiện trong Gallery, xem chi tiết, Dashboard tính từ cùng nguồn, xóa (chỉ ảnh tải lên trong phiên) cập nhật lại; ảnh xem trước từ blob đã nén (object URL), giải phóng khi xóa / `clearUploads`; lỗi confirm/không owner => không ghi; nối dây trong `main.jsx`; giao diện SSR: thẻ MOCK tải lên render `<img src="blob:…">` + nhãn MOCK, REAL không bao giờ nhận `blob:`; Light Mode (không có `prefers-color-scheme: dark`, có `<meta name="color-scheme" content="light">`); render THẬT `MockImageDetailBody` (3 phiên bản từ blob, ảnh mẫu không preview, deep link/F5), `ErrorBoundary` bọc trang, cổng ESLint `no-undef` | `PASSED: 60`, `FAILED: 0` |
| `admin-stats-smoke.mjs` | Admin Dashboard (CONTRACT mục 0.2 + 8): đọc custom claim `admin` (chỉ đúng boolean `true`; Firebase `getIdTokenResult`, MOCK, cấu hình lỗi), máy trạng thái quyền của AuthProvider (bỏ kết quả của uid khác/lượt cũ), mapper `/admin/stats` fail-closed, client `GET /admin/stats?window=24h` (Bearer, không uid, 401 làm mới token 1 lần, 403/404/400/5xx/mạng/JSON sai/hủy, không rò token), MOCK cùng công thức Backend (24h, mọi chủ sở hữu, avg/p95 nearest-rank, savedPercent theo tổng dung lượng), composition MOCK/REAL/invalid, giao diện SSR (AdminRoute, sidebar, trang thống kê mọi trạng thái), đã bỏ công cụ sao chép ID token | `PASSED: 153`, `FAILED: 0` |
| `deploy-smoke.mjs` | Deploy: chính sách Backend cho bản build (`backendTarget.js`: localhost chỉ khi dev, từ xa bắt buộc https + tên miền), `scripts/deploy.mjs` (check / verify-dist / hosting từ chối MOCK, localhost, IP, preset unsigned, biến VITE bí mật, project chính thức của nhóm, thiếu `--project`), `firebase.json` (dist + rewrite React Router + header bảo mật), `render.yaml` (Free, `$PORT`, `/health`, secret `sync: false`, Secret File), `build-info.json` (đúng tập khóa, commit = HEAD, không thông tin cá nhân; thiếu/khóa lạ/DIRTY => dừng) | `PASSED: 153`, `FAILED: 0` |
| `repo-hygiene-smoke.mjs` | Vệ sinh repo (chỉ đọc, dùng `git`): `.gitignore` chặn `.env*`, credentials/service-account/client secret/OAuth token/PEM; không file credentials nào được theo dõi; không file nào chứa private key/refresh token/client secret. Chạy được trên repo Backend: `node <repo FE>/tests/smoke/repo-hygiene-smoke.mjs .` | `PASSED: 20`, `FAILED: 0` |

`int3a-gallery-smoke.mjs` dùng "Backend giả" mô phỏng ngữ nghĩa Backend thật (uid từ token, cursor mờ, JSON dạng Firestore) và
**chặn mọi fetch/XHR toàn cục** (đếm = 0 là điều kiện đạt). Bản thân nó KHÔNG chứng minh tích hợp với Backend thật.

`int3b-gallery-ui-smoke.mjs` không có DOM (không cài jsdom): giao diện kiểm bằng SSR (`renderToString`), còn phân trang/đổi user/response muộn
kiểm trực tiếp trên `galleryListController` (store thuần mà hook gắn vào React bằng `useSyncExternalStore`). Hành vi trong trình duyệt thật
(StrictMode, sự kiện `onError` của `<img>`, bấm nút) cần kiểm thủ công.

`int3c1-provider-smoke.mjs` tạo `.env` TẠM (thư mục hệ thống, ngoài repo) cho từng giá trị `VITE_GALLERY_MODE` để Vite nạp biến thật rồi render
`GalleryPage` có/không có Provider (SSR). Mạng toàn cục bị chặn và đếm.

`h4b4-signed-upload-smoke.mjs` dùng `h4b4-harness.mjs`: Backend GIẢ mô phỏng ngữ nghĩa Backend 30318ee (authorize/confirm signed, grant, idempotency,
Retry-After), Cloudinary GIẢ qua `XMLHttpRequest` giả và auth giả; `fetch`/`XMLHttpRequest` toàn cục là bẫy (đếm = 0 là điều kiện đạt). Nó KHÔNG chứng minh
tích hợp với Backend/Cloudinary thật; hợp đồng với Backend FastAPI thật được kiểm riêng bằng script HTTP loopback (ngoài repo) trong báo cáo H4B-4.
Từ H4B-5, Signed Upload được nối vào UploadPage qua `createUploadModeServices` (`VITE_UPLOAD_MODE`, MẶC ĐỊNH MOCK; REAL chỉ khi đủ điều kiện, xem `.env.example`).
`h4b5-upload-mode-smoke.mjs` kiểm REAL qua DI (Backend/Cloudinary/auth GIẢ); hook React (`useUploadFlow`: StrictMode, đổi user, unmount, đếm ngược) được kiểm bằng Chrome headless
qua harness NGOÀI repo (báo cáo H4B-5), không có trong bộ smoke vì repo không cài jsdom/trình duyệt.

### Chạy (PowerShell, từ thư mục gốc dự án)

`EMPTY_ENV_DIR` phải trỏ tới một thư mục **rỗng**, để Vite không đọc `.env.local` khi chạy test.

```powershell
$env:EMPTY_ENV_DIR = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP 'smoke-empty-env') -Force).FullName
node tests/smoke/smoke.mjs .
node tests/smoke/h2-smoke.mjs .
node tests/smoke/h3a-smoke.mjs .
node tests/smoke/h4a-smoke.mjs .
node tests/smoke/int3a-gallery-smoke.mjs .
node tests/smoke/int3b-gallery-ui-smoke.mjs .
node tests/smoke/int3c1-provider-smoke.mjs .
node tests/smoke/h4b4-signed-upload-smoke.mjs .
node tests/smoke/h4b5-upload-mode-smoke.mjs .
node tests/smoke/int4-delete-smoke.mjs .
```

Tham số cuối `.` là thư mục gốc dự án. Mã thoát 0 và dòng `FAILED: 0` là đạt; test lỗi sẽ in `✗ <tên kiểm tra>` và thoát mã 1.

### Lưu ý

- Truyền `.` hoặc đường dẫn có ổ đĩa **viết hoa** (`D:\...`). Ổ đĩa viết thường (`d:\...`) khiến Vite SSR nạp 2 bản React và
  smoke báo "Invalid hook call".
- **Không hardcode cấu hình Cloudinary trong test.** Kiểm tra "không hardcode cloud name/preset" của `h2-smoke.mjs` và
  `h3a-smoke.mjs` luôn kiểm theo cấu trúc (không URL Cloudinary nào trong `src/` mang cloud name viết thẳng). Muốn so thêm
  với giá trị thật của nhóm, đặt biến môi trường trước khi chạy (giá trị chỉ nằm trong phiên shell, không ghi vào file):

  ```powershell
  $env:SMOKE_REAL_CLOUD_NAME = '<cloud name của nhóm>'
  $env:SMOKE_REAL_UPLOAD_PRESET = '<unsigned preset của nhóm>'
  ```

  Khi chưa đặt, script in một dòng `NOTE:` nói rõ mới chỉ kiểm theo cấu trúc.
- `h4a-smoke.mjs` đọc `tests/manual/cloudinaryCheck.js` để xác nhận trang kiểm thử không tự upload; đừng đổi tên file này
  mà không sửa script.

## integration/ — FE <-> BE qua HTTP thật, OFFLINE

`fe-be-offline.mjs` gọi CHÍNH app FastAPI (nhánh `feat/backend-integration-fix`) chạy bằng `backend/tests/offline_server.py` (auth giả, kho RAM,
Cloudinary key/secret rỗng, chỉ 127.0.0.1) bằng composition root + backendClient thật của Frontend: `/admin/stats` (admin/không admin/token sai/
window lạ), Gallery (`GET /images`, `GET /images/{id}`, 403/404), DELETE (403/404/503 không gọi cloud), CORS preflight, API đã retire (410).
Kết quả mong đợi `PASSED: 26`, `FAILED: 0`. **Không phải E2E thật** (không Google login/Firestore/Cloudinary) — xem `docs/REAL_MODE_E2E.md`.

## e2e/ — kiểm tra runtime bản deploy (Chrome headless)

`production-runtime-probe.mjs` mở website bằng Chrome/Edge headless (đặt `CHROME_PATH`, hoặc để script tự tìm ở vị trí cài đặt chuẩn).
Script đọc giá trị mà các Provider **thực sự nhận khi chạy**, nên kiểm tra được nhiều hơn HTTP 200. Không cần đăng nhập, không gọi Backend, không đọc token hay storage.

```bash
npm run verify:production -- --dist dist          # mặc định: .web.app và .firebaseapp.com của project nhóm
node tests/e2e/production-runtime-probe.mjs http://localhost:4173/ --dist dist   # bản vite preview
```

Script **đạt** khi mọi URL thỏa đủ các điều kiện:
- Auth chạy `firebase`; Upload, Gallery, Admin, Editor chạy `real`.
- Không module nào ở MOCK hay báo `configError`, và trang không hiện "Lỗi cấu hình".
- Website có `/build-info.json` hợp lệ (do `npm run build:deploy` ghi), không DIRTY. Script in commit, nhánh, thời điểm build và Backend của bản đang chạy.
- Nếu có `--dist`: mọi script `/assets/*.js` mà trang tải có sha256 trùng file cùng tên trong `dist/`. `build-info.json` trên website cũng phải trùng commit và thời điểm build của `dist/`. Nếu website phục vụ một bundle không có trong `dist/`, script báo ngay (dấu hiệu có người deploy bản khác).

Mã thoát: 0 = đạt, 1 = không đạt, 2 = thiếu trình duyệt hoặc lỗi môi trường.

