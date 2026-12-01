# Deploy Fullstack REAL lên Internet

Mục tiêu: có **một đường link website** chạy REAL đầy đủ (Google Login, Signed Upload, Gallery, Chi tiết, Image Editor, Tải xuống, Xóa, Admin)
để cả nhóm kiểm thử mà không cần cài môi trường local.

| Thành phần | Dịch vụ | Gói | Chi phí |
|---|---|---|---|
| Frontend (React, `dist/`) | Firebase Hosting | Spark | 0đ |
| Backend (FastAPI) | Render Web Service | Free | 0đ |
| Đăng nhập | Firebase Authentication (Google) | Spark | 0đ |
| Metadata ảnh | Firestore | Spark | 0đ |
| Lưu ảnh | Cloudinary, signed upload | Free | 0đ |

> **Không bật gói trả phí.** Không nâng Firebase lên Blaze, không chọn instance Render khác `Free`. Nếu một màn hình đòi thẻ thanh toán
> thì dừng lại: các bước dưới đây đều làm được trên gói miễn phí.

> **Chỉ deploy lên project đã được cấp quyền.** Project chính thức của nhóm là `image-processing-project-ea23d`
> (`.firebaserc` → `default`). Hosting của nhóm đã có tại <https://image-processing-project-ea23d.web.app>.
> **Không deploy đè** khi nhóm chưa thống nhất. Script deploy tự **từ chối** project này nếu không có `--allow-team-project`.

### Hiện trạng (01/12/2026) và nguyên nhân lỗi Gallery

Bản đang chạy trên Hosting báo: *"Gallery REAL chỉ chạy trong môi trường development…"*. Có hai nguyên nhân:

1. **Mã nguồn.** Bản cũ chỉ cho chạy REAL khi `npm run dev` **và** Backend ở `localhost`. Nhánh `feat/production-deployment` đã sửa
   (`src/infrastructure/api/backendTarget.js`):
   - Backend `localhost` chỉ được dùng khi chạy dev.
   - Bản build được chạy REAL với Backend **https + tên miền**.
   - Thiếu hoặc sai cấu hình vẫn báo lỗi (fail closed), không chuyển sang MOCK.
2. **Cấu hình.** Bundle đang deploy được build với `VITE_API_BASE_URL=http://localhost:8000`. Trên máy người dùng, địa chỉ đó trỏ về
   **chính máy của họ**, nên phải có **Backend online (HTTPS)**. Nếu chỉ sửa mã mà vẫn build với localhost, trang sẽ báo lỗi cấu hình đúng như thiết kế.

Thứ tự triển khai: **Backend online (mục 1) → build và kiểm tra `dist/` (mục 3) → nhóm thống nhất → mới deploy lại Hosting.**

Trong tài liệu này:

- `<PROJECT_ID>`: `image-processing-project-ea23d`, hoặc một project test riêng đã được cấp quyền.
- `<RENDER_URL>`: URL Backend Render, ví dụ `https://serverless-image-api.onrender.com`.
- `<CLOUD_NAME>`: Cloudinary cloud name.

---

## 0. Chuẩn bị (một lần)

- [ ] Quyền **đọc** repo GitHub `Discipain/Serverless_Image_Processing`, có nhánh `feat/deployment` (Render cần kết nối repo này).
- [ ] Tài khoản Render (đăng nhập bằng GitHub): <https://dashboard.render.com>.
- [ ] Firebase CLI: `npm install -g firebase-tools`, sau đó chạy `firebase login`.
- [ ] Firebase project `<PROJECT_ID>` đã có:
  - Authentication với **Google** provider đã bật.
  - Firestore ở `asia-southeast1`.
  - Một Web App.
  - Rules và indexes đã deploy: `firebase deploy --only firestore --project <PROJECT_ID>`.
  - Chi tiết ở [SETUP_GUIDE.md](SETUP_GUIDE.md).
- [ ] **Credentials MỚI**, không dùng lại khóa cũ đã từng chia sẻ hay lộ:
  - **Service account Firebase Admin:** Firebase Console → Project settings → Service accounts → *Generate new private key*.
    Giữ file JSON **ngoài repo**, không gửi qua chat.
  - **Cloudinary API key và secret:** Cloudinary Console → Settings → API Keys → *Generate New API Key*.

---

## 1. Backend trên Render (Free)

### 1a. Tạo service từ Blueprint (`render.yaml`)

1. Render Dashboard → **New** → **Blueprint**.
> **Trước tiên hỏi Duy:** Backend đã được deploy ở đâu chưa (Render, Railway, VM…)? Nếu đã có, kiểm chứng rồi dùng lại:
> - `<URL>/health` trả `{"status":"ok"}`.
> - URL dùng https, tên miền hợp lệ.
> - Backend đang chạy code của `release/rc1-clean` trở lên.
> - `CORS_ALLOWED_ORIGINS` có `https://image-processing-project-ea23d.web.app`.
> - Bật `CLOUDINARY_CONFIRM_MODE=signed`.
>
> Nếu đạt cả năm điều kiện, bỏ qua mục 1 và chuyển tới mục 2. Bản Hosting hiện tại trỏ `localhost`, nên nhiều khả năng **chưa** có Backend online.

2. Kết nối GitHub, chọn repo `Serverless_Image_Processing`, branch **`feat/production-deployment`**.
3. Render đọc `render.yaml` và tạo service `serverless-image-api` với các thông số sau:
   - Gói **Free**, region Singapore, `rootDir: backend`.
   - Build: `pip install -r requirements.txt`.
   - Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
   - Health check: `/health`.
4. Render chỉ hỏi **hai biến bí mật** (`sync: false`):

| Biến | Giá trị |
|---|---|
| `CLOUDINARY_API_KEY` | key **mới** của cloud `zftcbu1g` (bí mật) |
| `CLOUDINARY_API_SECRET` | secret **mới** (bí mật) |

   Các biến công khai đã có sẵn trong `render.yaml`:

| Biến | Giá trị |
|---|---|
| `FIREBASE_PROJECT_ID` | `image-processing-project-ea23d` |
| `CLOUDINARY_CLOUD_NAME` | `zftcbu1g` |
| `UPLOAD_ENVIRONMENT` | `prod` |
| `CORS_ALLOWED_ORIGINS` | `https://image-processing-project-ea23d.web.app`, `https://image-processing-project-ea23d.firebaseapp.com`, `http://localhost:5173`, `http://127.0.0.1:5173` |
| `IMAGE_STORE` | `firestore` |
| `CLOUDINARY_CONFIRM_MODE` | `signed` |
| `CLOUDINARY_SIGNED_UPLOAD_ENABLED` | `true` |
| `FIREBASE_CREDENTIALS_FILE` | `/etc/secrets/firebase-admin.json` |
| `PYTHON_VERSION` | `3.12.10` |

   Hai origin localhost cho phép `npm run dev` gọi Backend online. Muốn đổi bất kỳ giá trị nào, sửa trong Render → **Environment**.
   Nếu deploy cho project test riêng, đổi `FIREBASE_PROJECT_ID`, `CLOUDINARY_CLOUD_NAME` và `CORS_ALLOWED_ORIGINS` cho phù hợp.

5. Bấm **Apply**. Lần build đầu tiên vẫn chạy được, nhưng **chưa xác thực được** cho tới khi bạn thêm Secret File ở bước 1b.

> Không có giao diện Blueprint? Tạo thủ công: **New** → **Web Service** → chọn repo/branch. Nhập Root Directory, Build/Start Command,
> Health Check Path và Instance Type **Free** giống bảng trên. Sau đó thêm các biến môi trường như bảng trên, cộng với các biến cố định
> `IMAGE_STORE`, `CLOUDINARY_CONFIRM_MODE`, `CLOUDINARY_SIGNED_UPLOAD_ENABLED`, `FIREBASE_CREDENTIALS_FILE`, `PYTHON_VERSION`.

### 1b. Service account bằng Secret File

1. Mở service → **Environment** → **Secret Files** → **Add Secret File**.
2. **Filename:** `firebase-admin.json`. Tên phải khớp chính xác, vì Render mount file tại `/etc/secrets/firebase-admin.json`.
3. **Contents:** dán toàn bộ nội dung file JSON service account **mới**, rồi bấm **Save Changes**.
4. Bấm **Manual Deploy** → **Deploy latest commit**. `render.yaml` đặt `autoDeploy: false`, nên Render không tự deploy khi push.

File này chỉ nằm trên Render. Không commit, không đặt vào biến `VITE_*`, không gửi cho người khác.

### 1c. Kiểm tra Backend

Mở `<RENDER_URL>/health`. Kết quả phải là `{"status":"ok",...}`.

- **Log báo `CORS_ALLOWED_ORIGINS ... không hợp lệ`:** Backend dừng ngay khi khởi động (fail closed). Sửa giá trị: chỉ dùng `https://...`,
  cách nhau bằng dấu phẩy, không có `/` cuối, không có `*`.
- **Request đầu tiên chậm:** gói Free ngủ sau khoảng 15 phút không có request, nên lần gọi đầu mất khoảng 30–60 giây.
  Trước buổi test, hãy mở `<RENDER_URL>/health` một lần để đánh thức Backend.

---

## 2. Firebase Authentication: Authorized domains

Firebase Console → Authentication → **Settings** → **Authorized domains**:

- Deploy Hosting **cùng project** `<PROJECT_ID>`: Firebase thường đã tự có `<PROJECT_ID>.web.app` và `<PROJECT_ID>.firebaseapp.com`.
  Kiểm tra lại cho chắc.
- Nếu thiếu, hoặc dùng tên miền khác, hoặc Hosting ở project khác: bấm **Add domain** và nhập tên miền, **không** kèm `https://`.
- **Không** cần thêm tên miền Render. Backend chỉ verify ID token, không chạy trang đăng nhập.

Thiếu tên miền sẽ khiến đăng nhập Google báo `auth/unauthorized-domain`.

---

## 3. Frontend trên Firebase Hosting (Spark)

Chạy tại thư mục gốc repo, trên nhánh `feat/deployment`:

```bash
npm ci
cp env.production.example .env.production.local   # nếu chưa có
```

Với project nhóm, chỉ cần điền **`VITE_API_BASE_URL=<RENDER_URL>`**. Các giá trị còn lại giống Web App config đang chạy trên Hosting.
Tất cả giá trị trong file này đều **công khai**:

| Biến | Giá trị |
|---|---|
| `VITE_FIREBASE_*` | Web App config của `<PROJECT_ID>` |
| `VITE_CLOUDINARY_CLOUD_NAME` | `<CLOUD_NAME>`, phải trùng Backend |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | để **trống** |
| `VITE_BACKEND_MODE` | `real` |
| `VITE_API_BASE_URL` | `<RENDER_URL>`: https, không có `/` cuối |
| `VITE_UPLOAD_MODE`, `VITE_GALLERY_MODE` | `real` |

Build và deploy:

```bash
npm run build:deploy                                 # 1) kiểm tra cấu hình  2) vite build  3) kiểm tra dist/
npm run deploy:hosting -- --project <PROJECT_ID>     # firebase deploy --only hosting --project <PROJECT_ID>
```

- `build:deploy` **dừng** nếu gặp một trong các trường hợp sau. Script không bao giờ tự chuyển sang MOCK.
  - Có chế độ nào không phải `real`.
  - Backend là `localhost`, `http` hoặc địa chỉ IP.
  - Có upload preset.
  - Có biến `VITE_*` trông như bí mật.
  - Đang dùng project chính thức của nhóm.
  - `dist/` chứa private key, source map hoặc URL Backend localhost.
- `deploy:hosting` **bắt buộc** có `--project`. Script từ chối project mặc định của nhóm nếu thiếu `--allow-team-project`.
  Chỉ thêm cờ này khi nhóm trưởng đã đồng ý.
- Project nhóm, **sau khi nhóm đã thống nhất** deploy lại thay bản của Duy:

  ```bash
  npm run build:deploy -- --allow-team-project
  npm run deploy:hosting -- --project image-processing-project-ea23d --allow-team-project
  ```

- Muốn xem thử trước khi đè bản đang chạy, dùng **preview channel**. Bản chính vẫn giữ nguyên, và kênh tự hết hạn sau 7 ngày:

  ```bash
  firebase hosting:channel:deploy prod-fix --project image-processing-project-ea23d --expires 7d
  ```

  Link preview có dạng `https://image-processing-project-ea23d--prod-fix-xxxx.web.app`. Để đăng nhập Google được trên link này,
  thêm tên miền preview vào Authorized domains (mục 2). Thêm cả origin preview vào `CORS_ALLOWED_ORIGINS` trên Render
  (tối đa 10 origin), rồi bấm **Manual Deploy**.
- `firebase.json` phục vụ `dist/`, rewrite mọi đường dẫn về `/index.html` (để React Router chạy được khi F5 hoặc mở deep link
  `/gallery`, `/editor/:id`…), và thêm header bảo mật.

Sau khi deploy, link gửi cho nhóm là **`https://<PROJECT_ID>.web.app`**.

**Nghiệm thu runtime (bắt buộc sau mỗi lần deploy):**

```bash
npm run verify:production -- --dist dist
```

Script mở site bằng Chrome headless và xác nhận các điều kiện sau:
- Có `/build-info.json` hợp lệ, không DIRTY, trùng `dist/`.
- Auth chạy `firebase`.
- Upload, Gallery, Admin, Editor chạy `real`, không có lỗi cấu hình.
- Bundle đang chạy trùng sha256 với `dist/`.

**`build-info.json`:** `npm run build:deploy` ghi `dist/build-info.json`, và file được phục vụ công khai tại `https://<PROJECT_ID>.web.app/build-info.json`. Nội dung chỉ gồm commit SHA, nhánh, cờ dirty, thời điểm build (UTC), mode, Backend URL và Firebase project ID; không có tên người build, tên máy, đường dẫn hay secret.
- `build:deploy` **từ chối** khi working tree có thay đổi chưa commit. Thêm `--allow-dirty` chỉ khi build thử; bản đó được đánh dấu `dirty: true` và `deploy:hosting` sẽ **từ chối** deploy.
- Muốn biết bản đang chạy được build từ đâu: mở `/build-info.json` trên site. Nếu site không có file này, bản đó không được build bằng quy trình chính thức.

Nếu script báo *"website phục vụ bundle KHÔNG có trong dist/"* thì đã có người deploy một bản khác đè lên. **Chỉ một người phụ trách deploy Hosting.** Nếu tự build, chỉ build từ code đã sửa (`release/rc1-clean` từ `69020e8`, hoặc `feat/production-deployment`) bằng `npm run build:deploy`. Không build bằng `npm run build` từ nhánh cũ.

> `.env.production.local` chỉ áp dụng cho bản build. `npm run dev` và `npm run dev:fullstack` vẫn dùng `.env.local` và Backend localhost như cũ.

---

## 4. Kiểm thử trên bản deploy

1. Mở `<RENDER_URL>/health` để đánh thức Backend. Sau đó mở `https://<PROJECT_ID>.web.app`.
2. Đăng nhập Google. Nếu gặp `auth/unauthorized-domain`, xem lại mục 2.
3. **Tải ảnh lên** (JPG/PNG/WebP ≤ 10MB). Kết quả mong đợi:
   - Ảnh ở trạng thái DONE.
   - DevTools → Network có đủ ba request: `POST /images/cloudinary/authorize`, upload lên `api.cloudinary.com`, `POST /images/cloudinary/confirm`.
4. **Thư viện:** ảnh vừa tải lên có trong danh sách. Mở trang Chi tiết, rồi bấm F5 trên `/gallery/<id>` (kiểm tra rewrite).
5. **Image Editor:**
   - Mở từ Chi tiết, cắt / xoay / chỉnh màu rồi **Lưu**. Một ảnh mới `*-edited.webp` xuất hiện; ảnh gốc giữ nguyên.
   - **Tải xuống** dưới dạng JPG, PNG và WebP.
6. **Xóa** một ảnh của chính mình.
7. **Phân quyền:**
   - Tài khoản thứ hai không thấy ảnh của tài khoản đầu.
   - `/admin` trả 403 với tài khoản không có claim `admin`.
8. **CORS:** gọi `<RENDER_URL>/images` từ một trang web khác. Trình duyệt phải chặn, vì Backend chỉ trả `Access-Control-Allow-Origin` cho hai tên miền Hosting.

Checklist chi tiết: [TESTING_CHECKLIST.md](TESTING_CHECKLIST.md).

---

## 5. Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách sửa |
|---|---|
| Trang hiện **Lỗi cấu hình** | `dist/` build sai env. Sửa `.env.production.local`, chạy lại `npm run build:deploy` và deploy lại |
| Console: *blocked by CORS policy* | `CORS_ALLOWED_ORIGINS` trên Render chưa có đúng origin Hosting (https, không có `/` cuối). Sửa rồi **Manual Deploy** |
| 503 *Authentication service unavailable* | Thiếu hoặc sai Secret File `firebase-admin.json`, hoặc `FIREBASE_PROJECT_ID` không khớp project của service account |
| 401 khi gọi API | Frontend và Backend dùng hai Firebase project khác nhau (`VITE_FIREBASE_PROJECT_ID` ≠ `FIREBASE_PROJECT_ID`) |
| Upload báo 503 | Thiếu hoặc sai `CLOUDINARY_*`, hoặc cloud name khác Frontend. Không bao giờ có đường lùi về unsigned |
| Request đầu báo quá thời gian chờ | Render Free đang khởi động lại. Đợi khoảng 1 phút rồi bấm thử lại |
| `auth/unauthorized-domain` | Thêm tên miền Hosting vào Authorized domains (mục 2) |
| Editor/Tải xuống: *"được lưu ở Cloudinary cloud "X", khác cloud đang dùng"* | Ảnh cũ hoặc ảnh được tải lên qua một Backend dùng cloud khác. Vì an toàn, chỉ mở ảnh của cloud `VITE_CLOUDINARY_CLOUD_NAME`; nút Chỉnh sửa/Tải xuống được ẩn với những ảnh này. Kiểm tra `CLOUDINARY_CLOUD_NAME` của Backend có trùng Frontend không |
| Editor/Tải xuống: *"không có bản WebP đầy đủ đã lưu"* | Document ảnh thiếu `variants.webp` (dữ liệu cũ hoặc upload dở). Upload lại ảnh |
| Editor/Tải xuống: *"không phải kho Cloudinary an toàn"* | URL không phải `https://res.cloudinary.com/...` nên bị từ chối có chủ đích |

## 6. Rollback và dọn dẹp

- **Frontend:** Firebase Console → Hosting → Release history → chọn bản trước → **Rollback**.
- **Backend:** Render → service → **Events** → chọn deploy cũ → **Rollback**.
- Khi xong đợt test:
  - Có thể **Suspend** service Render.
  - Có thể tắt site Hosting bằng `firebase hosting:disable --project <PROJECT_ID>`.
  - Thu hồi Cloudinary API key và service account key dùng cho đợt test này.
