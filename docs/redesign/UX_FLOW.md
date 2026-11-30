# UX Flow, Sitemap & Wireframes

## 1. Sitemap

```
/                      Landing (public)                         [MỚI]
/login                 Đăng nhập Google                         [redesign]
── (ProtectedRoute + AppShell) ─────────────────────────────────
/dashboard             Tổng quan                                [MỚI]
/upload                Tải ảnh lên                              [redesign]
/gallery               Thư viện ảnh                             [redesign]
/gallery/:imageId      Chi tiết ảnh                             [MỚI — cần G1]
/profile               Tài khoản                                [MỚI, thay dropdown AccountMenu]
(/admin)               KHÔNG triển khai — blocker B1
*                      404                                      [restyle]
```

Thay đổi điều hướng: `/` từ "redirect → /gallery" thành Landing. Sau đăng nhập, đích mặc định đổi `/gallery` → `/dashboard` (giữ cơ chế `state.from`). Người đã đăng nhập vào `/` vẫn thấy Landing, CTA đổi thành "Mở ứng dụng".

## 2. User flows

**F1 — Lần đầu demo:** Landing → "Bắt đầu" → Login → Google popup → Dashboard (empty: "Chưa có ảnh nào" + CTA Upload) → Upload.

**F2 — Upload (REAL):** Upload → chọn/kéo 1 ảnh → validate (lỗi định dạng/size báo ngay, không gọi API) → card: Đang nén → Đang xin quyền → Đang tải (overall % + biến thể đang gửi) → Đang chờ Backend xác nhận → **Hoàn tất**: so sánh Trước/Sau (file gốc vs WebP full, trong phiên), số liệu, "Xem trong thư viện" / "Tải ảnh khác". Lỗi: thông điệp + nút retry đúng bước (+ đếm ngược Retry-After) / "Bắt đầu lại" / "Chọn ảnh khác".

**F3 — Gallery → Detail → Delete:** Gallery (lưới, Tải thêm) → bấm ảnh → `/gallery/:id` (GET /images/{id}) → Xem biến thể / Mở ảnh → Xóa → ConfirmDialog → 204 → quay về Gallery, ảnh biến mất, toast "Đã xóa ảnh…". Xóa cũng làm được trực tiếp trên card (IconButton) như hiện nay.

**F4 — Profile/Logout:** Sidebar → Tài khoản → xem tên/email/UID/chế độ đăng nhập → Đăng xuất (cũng có ở chân sidebar).

## 3. Application Shell

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ ◧ ImageFlow  │  Thư viện ảnh                    [DỮ LIỆU THẬT] [↻][+ Tải ảnh lên]
│              │  Ảnh của bạn, mới nhất trước.                             │
│ ▣ Tổng quan  │ ─────────────────────────────────────────────────────────│
│ ⇪ Tải ảnh lên│                                                           │
│ ▦ Thư viện ◀ │   (content, max-width 1280, padding 32)                   │
│ ◯ Tài khoản  │                                                           │
│              │                                                           │
│              │                                                           │
│ ──────────── │                                                           │
│ (AN) An N.   │                                                           │
│ an@gmail…    │                                                           │
│ ⎋ Đăng xuất  │                                                           │
└──────────────┴──────────────────────────────────────────────────────────┘
 248px            Rail 72px ở < 1280px: chỉ icon + tooltip, cùng vị trí → không layout shift
```

- Skip link "Bỏ qua tới nội dung" ở đầu trang. `<nav aria-label="Điều hướng chính">`, `NavLink` tự đặt `aria-current="page"`.
- Tên sản phẩm: dùng wordmark trung tính **"Image Processing"** (tên hiện tại) + logo SVG đơn giản. *(Muốn đổi tên → báo, không tự đặt.)*
- MockBadge nằm dưới wordmark khi auth MOCK (thay vị trí trong header cũ). UID không còn hiện ở shell (chuyển sang Profile).

## 4. Wireframes theo trang

### 4.1 Landing `/`
```
[logo Image Processing]                          [Đăng nhập] [Bắt đầu →]
──────────────────────────────────────────────────────────────────────────
 Tối ưu và quản lý ảnh                    ┌───────────────────────────┐
 ngay trên trình duyệt.                   │  minh họa SVG pipeline:   │
 Nén ảnh thành 3 bản WebP, tải lên        │  [JPG] → [thumb|medium|   │
 Cloudinary bằng chữ ký từ Backend và     │   full .webp] → ☁ → ▦     │
 xem lại trong thư viện riêng của bạn.    └───────────────────────────┘
 [Bắt đầu sử dụng]  [Xem quy trình ↓]
──────────────────────────────────────────────────────────────────────────
 Quy trình 4 bước (cards):  1 Chọn ảnh → 2 Nén trên trình duyệt (3 WebP)
                            → 3 Upload có chữ ký → 4 Backend xác minh & lưu
──────────────────────────────────────────────────────────────────────────
 Lợi ích thực tế (3 cards): Ảnh nhẹ hơn cho từng ngữ cảnh (200/800/full) ·
 Chỉ bạn thấy ảnh của mình (Firebase Auth + kiểm tra chủ sở hữu ở Backend) ·
 Thư viện có phân trang, xem chi tiết, xóa có xác nhận
──────────────────────────────────────────────────────────────────────────
 Footer: Đồ án Điện toán đám mây · React · Firebase Auth · FastAPI · Cloudinary
```
Không có số liệu %, không ảnh stock (minh họa SVG tự vẽ).

### 4.2 Login `/login`
```
┌────────────────────────────┬───────────────────────────────┐
│ [logo] Image Processing    │                               │
│                            │   nền primary-light + minh    │
│ Chào mừng trở lại          │   họa SVG 3 khung ảnh          │
│ Đăng nhập để tải ảnh lên   │   (thumb · medium · full)     │
│ và xem thư viện của bạn.   │                               │
│ [G  Đăng nhập với Google ] │   (ẩn ở < 1024px)             │
│ ⚠ khối lỗi (role=alert)    │                               │
│ ⓘ ghi chú MOCK/Firebase    │                               │
│ ← Về trang giới thiệu      │                               │
└────────────────────────────┴───────────────────────────────┘
```
Giữ nguyên logic `LoginPage` (describeError, misconfigured, redirect). Không thêm form email/password.

### 4.3 Dashboard `/dashboard`
```
Tổng quan                                              [+ Tải ảnh lên]
Số liệu tính trên 20 ảnh mới nhất đã tải — không phải toàn bộ thư viện.  (ⓘ)
┌──────────┬──────────────┬──────────────┬──────────────┐
│ Ảnh      │ Dung lượng   │ Sau nén      │ Tiết kiệm    │
│ 20+      │ gốc 48,2 MB  │ 6,1 MB       │ 87,3%        │
│ (còn nữa)│ (18/20 ảnh   │ (18/20 ảnh   │ trên 18 ảnh  │
│          │  có dữ liệu) │  có dữ liệu) │ đủ dữ liệu   │
└──────────┴──────────────┴──────────────┴──────────────┘
Ảnh gần đây                                       Xem tất cả →
[img][img][img][img][img][img]  (6 ảnh đầu, bấm → Detail)
Trạng thái:  ✓ Hoàn tất 18 · ⏳ Đang xử lý 1 · ✕ Lỗi 1   (chỉ hiện khi có >1 loại)
```
Quy tắc tính (hàm thuần `computeDashboardMetrics(items, hasMore)`):
- `count` = `items.length`; hiển thị `"{n}+"` nếu `hasMore`.
- `originalTotal` = Σ `originalSize` của ảnh **có** số; `processedTotal` = Σ `processedSize` của ảnh có số.
- `savedPercent` = `1 − Σprocessed / Σoriginal` **chỉ trên tập ảnh có cả hai** số; tập rỗng → `null` → "Chưa có dữ liệu".
- Không dùng `savedPercent` từng ảnh để lấy trung bình (sai trọng số). Không có biểu đồ (dữ liệu 1 trang không đủ giá trị).
- Dữ liệu: REAL → 1 lần `listPage({limit: 20})` (cùng use case Gallery); MOCK → `useImageList` (kho MOCK) + MockBadge. Invalid → ErrorState cấu hình.

### 4.4 Upload `/upload`
```
Tải ảnh lên [REAL|MOCK]
Ảnh được kiểm tra, nén thành 3 phiên bản WebP… (copy hiện có)
[banner MOCK/REAL — thu gọn 1 dòng, giữ nguyên chữ]     [Thử trạng thái MOCK: …] (chỉ MOCK)
┌────────────────────────────────────────────────────────────────┐
│                         ⇪                                      │
│        Kéo thả ảnh vào đây hoặc bấm để chọn                    │
│        JPG, PNG, WebP · Tối đa 10 MB mỗi ảnh                   │
│                     [ Chọn ảnh ]                               │
│        Mỗi lần tải 1 ảnh.                                      │
└────────────────────────────────────────────────────────────────┘
Hàng đợi (1)
┌────────────────────────────────────────────────────────────────┐
│ [thumb]  anh-bien.jpg · 2,3 MB (gốc)          ● Đang tải lên   │
│          ████████████░░░░░░  62%                                │
│          Thumbnail ≤200px  9,6 KB  ✓ đã nén                    │
│          Medium ≤800px    59,6 KB  ↑ đang gửi 40%              │
│          Full WebP       402 KB                                │
│          [Hủy]                       ▸ Chi tiết kỹ thuật (imageId)│
└────────────────────────────────────────────────────────────────┘
Khi Hoàn tất:
┌ Hoàn tất [REAL] ───────────────────────────────────────────────┐
│ [ Trước | Sau ]  ◀━━━━━●━━━━▶  (slider)   / chế độ cạnh nhau   │
│ Gốc 2,3 MB · 4000×3000   →   WebP full 402 KB   Tiết kiệm ...  │
│ Thời gian nén 1 840 ms · savedPercent từ Backend: 83,2%        │
│ [Xem thư viện ảnh] [Tải ảnh khác]   ▸ Chi tiết kỹ thuật (URL, public_id) │
└────────────────────────────────────────────────────────────────┘
```
- "✓ đã nén" = biến thể đã có `bytes` sau bước nén (dữ liệu thật trong `state.variants`). Trong UPLOADING chỉ biến thể `progress.variant` hiện "đang gửi n%"; **không** đánh dấu biến thể khác là "đã tải" vì reducer không cung cấp dữ liệu đó.
- Before/After: Before = `result.file` (File gốc người dùng chọn), After = `result.processed.blobs.webp`. Object URL tạo khi mount, `URL.revokeObjectURL` khi unmount. Không tồn tại sau khi rời trang → ghi chú "Chỉ xem được trong phiên tải lên này".
- "Tiết kiệm" giữ 2 dòng tách bạch như hiện nay: số tính cục bộ (MOCK) / `savedPercent từ Backend`.

### 4.5 Gallery `/gallery`
```
Thư viện ảnh [DỮ LIỆU THẬT]                           [↻ Làm mới] [+ Tải ảnh lên]
20 ảnh đã tải · còn nữa · mỗi lần tải tối đa 20 ảnh.
┌─────────────┐┌─────────────┐┌─────────────┐┌─────────────┐
│             ││             ││             ││   (hover:   │
│   ảnh 4:3   ││             ││             ││  [↗][🗑])   │
│             ││             ││             ││             │
├─────────────┤├─────────────┤└─────────────┘└─────────────┘
│anh-1.jpg ✓Hoàn tất
│Dung lượng gốc 2,3 MB · Tiết kiệm 83% · Tạo lúc 27/11 09:20
└─────────────┘
                     [ Tải thêm ]  / Đã hiển thị hết ảnh.
```
- Cả thumbnail và tên là `<Link to=/gallery/:id>` (một focus stop). Action Xóa = IconButton luôn hiển thị trên tablet (không phụ thuộc hover), hiện khi hover/focus trên desktop.
- `loading="lazy"`, `decoding="async"`, dùng `previewUrl`/thumbnail (≤200px). Thumbnail 200px phóng to trên card ~300px sẽ mờ → **đề xuất** dùng `variants.medium` (≤800px) cho card với `srcset` (`thumbnail 200w, medium 800w`, `sizes`) — trình duyệt tự chọn; vẫn không tải full.
- Không có search/filter/sort (API không hỗ trợ).
- MOCK: giữ scenario bar, notice "CHƯA kết nối Firestore", placeholder MOCK.

### 4.6 Image Detail `/gallery/:imageId` (cần G1)
```
← Thư viện ảnh
anh-bien.jpg                                   [↗ Mở ảnh] [🗑 Xóa ảnh]
┌───────────────────────────────────────┬────────────────────────┐
│                                       │ Trạng thái  ✓ Hoàn tất │
│      ảnh medium (≤800px), contain     │ Tạo lúc     27/11 09:20│
│                                       │ Dung lượng gốc  2,3 MB │
│                                       │ Sau xử lý     402 KB   │
│                                       │ Tiết kiệm       83,2%  │
│ [Thumbnail] [Medium] [Full WebP] tabs │ Thời gian nén 1 840 ms │
│                                       │ Kích thước  4000×3000  │
│                                       │ Nguồn       Cloudinary │
│                                       │ ▸ Chi tiết kỹ thuật    │
└───────────────────────────────────────┴────────────────────────┘
```
- Tab biến thể đổi ảnh xem trước; "Mở ảnh" = link `target="_blank" rel="noopener noreferrer"` tới URL biến thể đang chọn (gọi là **Mở ảnh**, không gọi "Tải xuống" vì thuộc tính `download` bị bỏ qua với URL khác origin).
- Field thiếu → "—". Không có Before/After ở đây (ảnh gốc không được lưu trên cloud).
- 404 → EmptyState "Không tìm thấy ảnh"; 403 → ErrorState "Không có quyền". Xóa thành công → điều hướng `/gallery`.
- MOCK: tra ảnh trong kho MOCK hiện có (cùng `useImageList`), nhãn MOCK, không có ảnh thật.
- Tablet < 1024: metadata panel xuống dưới ảnh.

### 4.7 Profile `/profile`
```
Tài khoản
┌───────────────────────────────────────────────┐
│ (AN)  An Nguyễn                    [MOCK?]    │
│       an@gmail.com                            │
│ Phương thức đăng nhập  Google (Firebase Auth) │  ← suy ra từ auth mode, không từ user
│ UID   abc-uid-1   [Sao chép]                  │
├───────────────────────────────────────────────┤
│ Công cụ cho nhà phát triển                    │
│ [Sao chép ID token]  (giữ nguyên hành vi cũ)  │
├───────────────────────────────────────────────┤
│ [⎋ Đăng xuất]                                 │
└───────────────────────────────────────────────┘
```
Không có đổi mật khẩu / sửa email / role management.

### 4.8 Admin — không triển khai (B1). Menu ẩn hoàn toàn.

## 5. Trạng thái chung mỗi trang

| Trạng thái | Hiển thị |
|---|---|
| Loading lần đầu | Skeleton theo hình dạng nội dung + text `role="status"` (giữ copy hiện có) |
| Empty | EmptyState + icon + CTA |
| Error | ErrorState `role="alert"` + "Thử lại" |
| Config invalid | ErrorState cấu hình (không bao giờ fallback MOCK) |
| Destructive | ConfirmDialog, busy chặn đóng/double submit |
