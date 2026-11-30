# Design System — "Minimalist Light Blue"

> Phong cách: Minimalist · Modern · Professional Image Management. **Light mode only.**
> Nguyên tắc: ảnh là trung tâm; xanh dùng có chọn lọc (hành động chính, trạng thái active, focus); không gradient/glass/neon.
> Hiện thực: CSS custom properties trong `src/styles/tokens.css`, không thêm CSS framework.

## 1. Color tokens

Palette đề xuất đã được kiểm tra contrast (WCAG 2.1, công thức relative luminance). Hai màu được **tinh chỉnh** vì không đạt AA khi dùng làm chữ.

| Token | Giá trị | Dùng cho | Contrast trên #FFFFFF |
|---|---|---|---|
| `--color-primary` | `#2563EB` | nút chính, link, active nav, focus ring | 5.17:1 ✅ (chữ trắng trên nền này cũng 5.17:1) |
| `--color-primary-hover` | `#1D4ED8` | hover/pressed | 6.70:1 ✅ |
| `--color-primary-light` | `#EFF6FF` | nền nav active, dropzone hover, badge info | — |
| `--color-bg` | `#F8FAFC` | nền app | — |
| `--color-surface` | `#FFFFFF` | card, sidebar, dialog | — |
| `--color-surface-muted` | `#F1F5F9` | nền thumbnail chờ tải, skeleton, code | — |
| `--color-text` | `#0F172A` | chữ chính | 17.85:1 ✅ |
| `--color-text-secondary` | `#64748B` | mô tả, metadata | 4.76:1 ✅ (4.55:1 trên `--color-bg`) |
| `--color-border` | `#E2E8F0` | viền card/input | (trang trí) |
| `--color-border-strong` | `#CBD5E1` | viền input hover, dropzone | (trang trí) |
| `--color-success` | `#16A34A` | icon, thanh progress xong | 3.30:1 — **chỉ cho icon/đồ họa** (≥3:1) |
| `--color-success-text` | `#15803D` | chữ trạng thái thành công | 5.02:1 ✅ *(tinh chỉnh)* |
| `--color-success-bg` | `#F0FDF4` | nền badge DONE | — |
| `--color-warning` | `#D97706` | icon cảnh báo | 3.19:1 — **chỉ icon** |
| `--color-warning-text` | `#B45309` | chữ cảnh báo, badge PENDING/PROCESSING | 5.02:1 ✅ *(tinh chỉnh)* |
| `--color-warning-bg` | `#FFFBEB` | nền notice/badge cảnh báo | — |
| `--color-error` | `#DC2626` | chữ & icon lỗi, nút xóa | 4.83:1 ✅ |
| `--color-error-bg` | `#FEF2F2` | nền ErrorState, lỗi inline | — |
| `--color-mock` | `#7E22CE` / bg `#FAF5FF` | **MockBadge** (giữ phân biệt MOCK rõ ràng) | 6.97:1 ✅ |
| `--color-overlay` | `rgb(15 23 42 / 0.5)` | nền dialog | — |

Quy tắc: **không dùng màu làm tín hiệu duy nhất** — mọi trạng thái có icon + chữ.

## 2. Typography

- Font: **Be Vietnam Pro** (thiết kế cho tiếng Việt, dấu chồng đẹp) — weights **400 / 500 / 600** (chỉ 3). Fallback: `Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- Monospace (imageId, UID): `ui-monospace, "Cascadia Code", Consolas, monospace`.
- Nguồn font: xem Gate item G3 (Google Fonts `<link>` với `display=swap` — đề xuất; hoặc self-host).

| Token | Size / line-height | Weight | Dùng |
|---|---|---|---|
| `--text-display` | 40/48 | 600 | Landing hero (chỉ 1 chỗ) |
| `--text-h1` | 28/36 | 600 | Page heading |
| `--text-h2` | 20/28 | 600 | Section heading |
| `--text-h3` | 16/24 | 600 | Card heading |
| `--text-body` | 15/24 | 400 | Body |
| `--text-sm` | 14/20 | 400/500 | Nút, nav, label |
| `--text-xs` | 12/16 | 500 | Metadata, badge |

Số liệu (StatCard, dung lượng): `font-variant-numeric: tabular-nums`.

## 3. Spacing, radius, shadow, layout

- Spacing scale (4px base): `--space-1` 4 · `-2` 8 · `-3` 12 · `-4` 16 · `-5` 20 · `-6` 24 · `-8` 32 · `-10` 40 · `-12` 48 · `-16` 64.
- Radius: `--radius-sm` 6 (badge, input) · `--radius-md` 10 (button, card ảnh) · `--radius-lg` 14 (card lớn, dialog, dropzone) · `--radius-full` 999.
- Shadow: `--shadow-xs: 0 1px 2px rgb(15 23 42 / .05)` (card) · `--shadow-md: 0 4px 12px rgb(15 23 42 / .08)` (card hover, dropdown) · `--shadow-lg: 0 16px 40px rgb(15 23 42 / .16)` (dialog).
- Focus ring: `outline: 2px solid var(--color-primary); outline-offset: 2px;` qua `:focus-visible` cho mọi phần tử tương tác.
- Layout: sidebar `248px` (mở) / `72px` (rail); content max-width `1280px`, padding `32px` desktop, `24px` tablet.

## 4. Breakpoints & responsive strategy

| Tên | Khoảng | Sidebar | Gallery (gợi ý, thực tế dùng `auto-fill`) |
|---|---|---|---|
| `xl` | ≥ 1600 (1920×1080) | mở 248 | 4–5 cột |
| `lg` | 1280–1599 (1440×900) | mở 248 | 4 cột |
| `md` | 1024–1279 (1366×768, 1024×768) | **rail 72** + tooltip | 3 cột |
| `sm` | 768–1023 (768×1024) | rail 72 + tooltip | 2 cột |
| `xs` | < 768 (không bắt buộc) | top bar + drawer | 1–2 cột |

Gallery grid: `grid-template-columns: repeat(auto-fill, minmax(240px, 1fr))` → số cột theo **chiều rộng container**, không theo viewport. Thumbnail `aspect-ratio: 4 / 3` cố định → không layout shift.

Ghi chú 1366×768: content = 1366 − 72 = 1294px → 3–4 cột. Rail kích hoạt ở < 1280 để không chật.

## 5. Iconography

Không thêm dependency. Component `Icon` với bộ inline SVG tự vẽ (stroke 1.75, 20×20, `currentColor`, `aria-hidden` mặc định): `dashboard, upload, gallery, user, logout, image, trash, external, arrow-left, check, alert, x, refresh, info, chevron, compare, copy, menu, shield`. Thay thế toàn bộ emoji (⬆️ 🖼️ ⚠️).

## 6. Motion

- Thời lượng: `--duration-fast` 150ms (hover, nút) · `--duration-base` 200ms (dialog, sidebar) · `--duration-slow` 250ms (progress width).
- Easing: `cubic-bezier(0.2, 0, 0, 1)`.
- Dialog: fade + scale 0.98→1. Skeleton: shimmer nhẹ. Card hover: shadow-xs → shadow-md (không dịch chuyển layout).
- `@media (prefers-reduced-motion: reduce)` → tắt animation/transition (đã có tiền lệ trong CSS hiện tại, giữ và mở rộng).

## 7. Component inventory

"Hiện có" = tái sử dụng/làm mới; "Mới" = tạo. Không tạo component trùng chức năng.

| Component | Nguồn | Variants / states | Ghi chú |
|---|---|---|---|
| `AppShell` | **thay** `AppLayout` | sidebar mở / rail | giữ tên export `AppLayout` để App.jsx đổi tối thiểu |
| `Sidebar` | Mới (thay `Header`) | item: default / hover / active (`aria-current="page"`) / focus; rail + tooltip | logout + user block ở đáy; MockBadge khi auth MOCK |
| `PageHeader` | Mới (thay markup `page-header` lặp) | title, description, `actions`, badge slot | giữ class `page-header` |
| `Button` | CSS hiện có `.btn` → làm mới | `primary / secondary / ghost / danger`, `sm / md`, `loading`, `disabled`, `block` | giữ class `btn btn--primary…` (test & code đang dùng) |
| `IconButton` | Mới | `ghost / danger`, bắt buộc `aria-label`, có tooltip | dùng trên ImageCard |
| `Card` | CSS `.card` | `padded / flush` | |
| `StatCard` | Mới | `value`, `label`, `hint`, `unavailable` | unavailable → "Chưa có dữ liệu" (không bao giờ hiện 0 giả) |
| `ImageCard` | Hiện có → redesign | thumbnail lớn 4:3, hover actions, deleting, deleteError | giữ class `image-card*`, nhãn `Dung lượng gốc/Tiết kiệm/Tạo lúc` |
| `GalleryGrid` | Hiện có | — | grid auto-fill |
| `StatusBadge` | Hiện có → restyle | pending / done / failed / unknown + icon | |
| `UploadDropzone` | Tách từ `UploadPage` | idle / drag-over / disabled | input file thật, có label, nút "Chọn ảnh" |
| `UploadQueue` + `UploadFileCard` | Mới (tách từ `UploadFlowStatus`) | stage: validating / compressing / authorizing / uploading / confirming / done / error | đợt này queue 1 phần tử (B4) |
| `ProgressBar` | Mới, bọc `<progress>` gốc | determinate / indeterminate | giữ `<progress value>` (test) |
| `VariantList` | Mới | per-variant: chờ / đang gửi n% / — | chỉ hiển thị biến thể **đang gửi** theo dữ liệu thật (không suy diễn biến thể trước đã xong) |
| `ImageComparison` | Mới | `slider` / `side-by-side` | chỉ trong phiên upload; Before = **file gốc** người dùng chọn |
| `EmptyState` / `ErrorState` / `LoadingState` | Hiện có → restyle + Icon | | giữ props & copy |
| `Skeleton` | Mới | card / stat / line | thay spinner cho Gallery/Dashboard lần tải đầu (giữ text "Đang tải danh sách ảnh…" dạng `role="status"` visually-hidden-safe) |
| `ConfirmDialog` | Hiện có → thêm focus trap + trả focus | busy | giữ `role="alertdialog"` |
| `Tooltip` | Mới (CSS-only + `aria-describedby`) | | cho rail + IconButton |
| `Avatar` | Mới | initials (không có photoURL trong AuthUser) | |
| `Pagination` | = nút "Tải thêm" hiện có (cursor) | idle / loading / error | **không** đổi sang số trang (API là cursor) |
| `Toast` | Dùng lại `notice` của delete (`deletion.notice`) restyle thành toast góc dưới | success / error | `role="status"`; không thêm thư viện |
| `MockBadge` / `RealBadge` | Hiện có | | giữ class & text |
| `Icon` | Mới | xem §5 | |

## 8. Copy & giọng văn (ux-copy)

- Tiếng Việt, câu ngắn, động từ đầu nút ("Tải ảnh lên", "Xem chi tiết", "Xóa ảnh").
- Tách **copy người dùng** khỏi **chi tiết kỹ thuật**: `imageId`, URL, `public_id` vào khối `<details>` "Chi tiết kỹ thuật" (vẫn có để demo/bảo vệ).
- Không hứa hẹn không căn cứ: không "nhanh gấp X lần", không "bảo mật tuyệt đối", không % tiết kiệm cố định trên Landing.
- MOCK luôn được gọi tên là MOCK. Copy MOCK/REAL hiện có được giữ nguyên chữ (đang được test).
