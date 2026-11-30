# UI Audit — Frontend `feat/web` (Phase A)

> Ngày audit: 2026-11-30 · Repo: `Discipain/Serverless_Image_Processing` · Nhánh: `feat/web` @ `4803e41`
> Phạm vi: chỉ đọc. Không sửa source code ở bước này.

## 1. Trạng thái repository

| Mục | Kết quả |
|---|---|
| Branch | `feat/web` (HEAD `4803e41 feat(gallery): implement image deletion…`) |
| Thay đổi local chưa commit | `M CLAUDE.md`, `M CONTRACT.md`, `M README.md`; untracked `PHUONG-AN-HYBRID.md`, `docs/` |
| Stash | `stash@{0}: On feat/web: pre-delete-feature: local doc edits` — **giữ nguyên, không đụng** |
| Remote | `origin` = GitHub `Discipain/Serverless_Image_Processing` |
| CONTRACT chính thức | `origin/dev:CONTRACT.md` (merge PR #11 `docs/contract-signed`, bản 27/11). `CONTRACT.md` trong working tree đã bị sửa local → **không dùng làm nguồn** |
| Backend (tham chiếu, không sửa) | `be-clean/backend` nhánh `feat/backend-hybrid-confirm` |

## 2. Stack thực tế (`package.json`)

- React 19.3 + React Router 8.5 (`react-router`, không phải `react-router-dom`), Vite 8, JavaScript (không TypeScript).
- `firebase` 13.4, `browser-image-compression` 2.0.
- **Không** có UI library, icon library, CSS framework, chart library. Toàn bộ style trong 1 file `src/styles/index.css` (873 dòng, 104 lần dùng CSS variables).
- Scripts: `dev`, `build`, `preview`, `lint`. **Không có script `test`** — smoke test chạy tay bằng Node (xem §6).

## 3. Kiến trúc (Clean Architecture — giữ nguyên)

```
src/domain/          quy tắc thuần (imageRules, imageStatus, models, validators)
src/application/     use cases + ports + errors + mode resolvers
src/infrastructure/  Firebase, Cloudinary (signed), backendClient, galleryMapper, mock adapters
src/app/             composition roots (createAuthServices, createUploadModeServices, createGalleryServices…)
src/presentation/    pages, components, hooks/controllers (thuần, test được), contexts, utils/format
```

Redesign chỉ chạm `src/presentation/**`, `src/styles/**`, `src/App.jsx`, `index.html` và (một điểm cần duyệt) `src/app/createGalleryServices.js` — xem §8.

## 4. Kiểm kê route, page, component

### Route hiện có (`src/App.jsx`, `src/presentation/constants/routes.js`)

| Route | Element | Bảo vệ |
|---|---|---|
| `/login` | `LoginPage` | public |
| `/` | `Navigate → /gallery` | ProtectedRoute |
| `/upload` | `UploadPage` | ProtectedRoute + `AppLayout` |
| `/gallery` | `GalleryPage` (MOCK / REAL / invalid) | ProtectedRoute + `AppLayout` |
| `*` | `NotFoundPage` | public |

### Component

| Nhóm | File | Ghi chú |
|---|---|---|
| layout | `AppLayout`, `Header`, `ProtectedRoute` | Header ngang: brand, 2 nav link, MockBadge, UID, AccountMenu, nút Đăng xuất |
| auth | `AccountMenu` | `<details>` dropdown: tên, email, UID (copy), copy ID token (dev tool, token không hiển thị) |
| common | `ConfirmDialog`, `EmptyState`, `ErrorState`, `LoadingState`, `MockBadge`, `RealBadge` | ConfirmDialog đã có focus Cancel, Esc, chặn đóng khi busy; **chưa có focus trap** |
| gallery | `GalleryGrid`, `ImageCard`, `RealGalleryView`, `StatusBadge`, `galleryCardModel.js` | Card model fail-closed, chỉ nhận URL https |
| upload | `UploadFlowStatus` (316 dòng) | Progress / Result (MOCK & REAL) / Error + Retry-After countdown |

### Hook / controller (logic — **không đổi**)

`uploadFlowController`, `uploadFlowReducer`, `galleryListController`, `imageDeleteController`, `useUploadFlow`, `useGalleryList`, `useImageDelete`, `useImageList` (MOCK cũ), `useAuth`, `useGalleryServices`, `useUploadServices`.

## 5. Phân loại chức năng

| Chức năng | Trạng thái | Bằng chứng |
|---|---|---|
| Google Login / Logout / Protected route | **REAL** (Firebase) hoặc **MOCK** khi thiếu `VITE_FIREBASE_*` | `createAuthServices`, `LoginPage`, `ProtectedRoute` |
| Upload 1 ảnh: validate → nén 3 WebP → authorize → upload ký → confirm | **REAL** (khi `VITE_UPLOAD_MODE=real` + điều kiện) / **MOCK** mặc định | `createUploadModeServices`, `uploadImageSigned`, smoke h4b4/h4b5 |
| Tiến độ upload | REAL: `overallPercent` + **chỉ biến thể đang gửi** (`variant`, `variantPercent`) | `uploadFlowReducer` PROGRESS |
| Retry / restart / cancel / Retry-After | **Có** | `UploadFlowStatus` ErrorBlock |
| **Upload nhiều ảnh (queue)** | **CHƯA CÓ** — controller single-flight, `handleFiles` lấy `files[0]` | `UploadPage.jsx` |
| Gallery phân trang cursor, Tải thêm, lỗi load-more | **REAL** / MOCK (kho cũ) | `galleryListController`, `RealGalleryView` |
| Xóa ảnh + xác nhận + single-flight + gỡ khỏi lưới | **REAL** (backend DELETE ❌ chưa code theo CONTRACT §2) | `imageDeleteController`, smoke int4 |
| Chi tiết ảnh `GET /images/{id}` | Use case **có** (`getGalleryImage`) nhưng **chưa expose** ra GalleryServices, **chưa có UI** | `createBackendServices.js:52`, `createGalleryServices.js:92-109` |
| Dashboard người dùng | **CHƯA CÓ**. Không có API tổng hợp cho user | CONTRACT §2 |
| Admin stats `GET /admin/stats` | **CHƯA CÓ** ở client; backend ❌ chưa code; `AuthUser` không có custom claim `admin` | CONTRACT §2, `firebaseAuthRepository.js:23-35` |
| Profile | Chỉ có dropdown `AccountMenu`. `AuthUser` = `{ uid, displayName, email }` — **không có `photoURL`, không có provider** | `firebaseAuthRepository.js` |
| Search / filter / sort Gallery | **CHƯA CÓ**, API không hỗ trợ | CONTRACT §5 |
| Download | **CHƯA CÓ** action riêng; variants là URL https Cloudinary | `galleryMapper.js` |
| Landing page | **CHƯA CÓ** (`/` redirect thẳng gallery) | `App.jsx` |

Lưu ý dữ liệu: `GET /images` theo CONTRACT §5 chỉ trả `imageId, fileName, status, previewUrl, variants, createdAt`. Mapper hỗ trợ thêm `original.size`, `processedSize`, `savedPercent`… vì backend thực tế trả nguyên doc, **nhưng đây không phải cam kết của CONTRACT** → mọi metric dựa trên size phải chịu được trường hợp thiếu.

## 6. Baseline (đã chạy thật, 2026-11-30)

| Lệnh | Kết quả |
|---|---|
| `npm run lint` | ✅ exit 0, không lỗi |
| `npm run build` | ✅ build thành công; ⚠️ cảnh báo chunk `index-*.js` 908 KB (gzip 279 KB) > 500 KB — có sẵn, chủ yếu do Firebase SDK |
| Smoke (`EMPTY_ENV_DIR=<dir rỗng> node tests/smoke/<f>.mjs .`) | ✅ 10/10 suite, **1.831 check PASSED, 0 FAILED** (smoke 47 · h2 85 · h3a 244 · h4a 141 · int3a 188 · int3b 189 · int3c1 125 · h4b4 398 · h4b5 303 · int4 111) |

Ghi chú: chạy smoke **thiếu** tham số `.` và `EMPTY_ENV_DIR` sẽ crash (`paths[0] undefined`) — không phải lỗi code.

**Ràng buộc quan trọng cho redesign:** 6 suite render SSR và assert chuỗi/class/role cụ thể, ví dụ: `mock-badge`, `real-badge`, `image-card`, `image-card__thumb-label`, `scenario-bar`, `Thử trạng thái MOCK`, `Chưa có ảnh nào`, `Đang tải danh sách ảnh`, `Không tải được thư viện`, `Tải thêm`, `Đã hiển thị hết ảnh`, `Dung lượng gốc`, `Tiết kiệm`, `Tạo lúc`, `role="alertdialog"`, `aria-busy="true"`, `<progress … value=…>`, `Đăng nhập với Google`, `Đăng nhập (MOCK)`, `MOCK – Không upload`, `Lỗi cấu hình Upload`, `CHƯA kết nối Firestore`, `DỮ LIỆU THẬT`… → Redesign **giữ nguyên các copy/class/role này** (thêm class mới bên cạnh, không đổi tên). Không sửa test để "cho qua".

Screenshot "trước": **chưa chụp** — chưa xác minh browser tool hoạt động trong phiên này. Sẽ thử ở Phase E; nếu không được sẽ ghi rõ.

## 7. Vấn đề UI/UX hiện tại (design critique)

**Bố cục & điều hướng**
1. Header ngang chật: brand + nav + MockBadge + UID dạng `<code>` + "Tài khoản" + "Đăng xuất" + lỗi logout trên cùng một hàng → vỡ dòng ở 1024px, UID dài lộ thông tin kỹ thuật lên vị trí chính.
2. Chỉ 2 mục nav; không có trang chủ/tổng quan; `/` nhảy thẳng Gallery — người xem demo không có "điểm vào" giải thích hệ thống.
3. Không có Landing page; Login là card trơn không có ngữ cảnh sản phẩm.

**Visual hierarchy**
4. Banner MOCK/REAL, notice, scenario bar, page header xếp chồng ở đầu mỗi trang với cùng trọng lượng thị giác → nội dung chính (dropzone, lưới ảnh) bị đẩy xuống.
5. Font `system-ui` (khác nhau giữa máy), thang chữ không thống nhất; heading và body cùng màu.
6. Icon là emoji (⬆️ 🖼️ ⚠️) — render khác nhau theo OS, không đồng bộ với UI chuyên nghiệp.

**Upload**
7. Trang Upload phơi bày quá nhiều chi tiết kỹ thuật cho người dùng cuối: `imageId`, URL Cloudinary, `public_id` hiển thị trực tiếp trong kết quả. Hữu ích cho debug/bảo vệ đồ án nhưng nên gom vào vùng "Chi tiết kỹ thuật" thu gọn được.
8. Kết quả chỉ có thumbnail 200px từ data URL; không có so sánh trước/sau dù ảnh gốc (`result.file`) còn trong phiên. `LocalPreview` dùng `FileReader` → data URL base64 (tốn bộ nhớ hơn object URL).
9. Tiến độ là 1 `<progress>` gốc + dòng chữ; 3 biến thể không có trạng thái trực quan.

**Gallery**
10. Card nhỏ, metadata chiếm nhiều chỗ hơn ảnh; không bấm được vào ảnh (không có trang chi tiết).
11. Nút Xóa luôn hiện, màu đỏ lớn trên mỗi card → nặng nề khi lưới nhiều ảnh.
12. Placeholder MOCK là ô màu hue ngẫu nhiên — chấp nhận được, nhưng cần đồng bộ ngôn ngữ thị giác.

**Accessibility**
13. `ConfirmDialog` không có focus trap và không trả focus về nút gốc khi đóng.
14. Không có skip link; focus ring mặc định trình duyệt không đồng nhất.
15. Status badge chỉ khác màu + chữ (ổn), nhưng tông pending/done/failed chưa được kiểm contrast theo palette mới.
16. CSS hiện hỗ trợ dark mode theo OS → yêu cầu mới là **Light only** (bỏ nhánh dark).

**Responsive**
17. Chỉ có breakpoint `max-width: 640px`; khoảng 768–1366px (tablet/laptop — trọng tâm yêu cầu) chưa được thiết kế riêng.

## 8. Blocker & điểm cần quyết định

| # | Vấn đề | Ảnh hưởng | Đề xuất |
|---|---|---|---|
| B1 | `GET /admin/stats` backend chưa code; client không có API; `AuthUser` không có claim `admin` | Không thể xác định quyền admin → **không được hiện menu Admin** | **Không triển khai Admin Dashboard** trong đợt này. Ghi "chưa hỗ trợ". Kế hoạch riêng: (a) leader code endpoint, (b) thêm `getIdTokenResult().claims.admin` vào auth adapter, (c) use case `getAdminStats`. |
| B2 | Image Detail: use case có nhưng `createGalleryServices` chưa expose `getImage` | Trang Detail REAL cần thêm ~3 dòng wiring ở composition root (`src/app/`) | Cần bạn duyệt (Gate item G1). Không sửa use case, mapper, API client. |
| B3 | Không có API thống kê cho user | Dashboard chỉ tính được trên **trang ảnh đầu tiên (≤ 20 ảnh mới nhất)** đã tải | Ghi rõ phạm vi trên UI; metric thiếu dữ liệu → "Chưa có dữ liệu". (G2) |
| B4 | Multi-upload chưa có | Queue chỉ hiển thị 1 file | Thiết kế component Queue nhận danh sách, đợt này truyền 1 phần tử; multi-upload là đề xuất riêng. |
| B5 | `DELETE /images/{id}` backend chưa code (CONTRACT §2 ❌) | Xóa REAL có thể lỗi từ backend | Không che lỗi; giữ nguyên thông báo lỗi hiện có. |
