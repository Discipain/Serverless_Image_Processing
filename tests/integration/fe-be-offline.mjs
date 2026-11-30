// Kiểm thử TÍCH HỢP Frontend <-> Backend qua HTTP THẬT, hoàn toàn OFFLINE (không Firebase, không Firestore, không Cloudinary).
//
// Backend: CHÍNH app FastAPI của nhánh feat/backend-integration-fix, chạy bằng backend/tests/offline_server.py
//   (auth giả: token `offline-user-<uid>` / `offline-admin-<uid>`; kho RAM có seed; Cloudinary key/secret rỗng; chỉ 127.0.0.1).
// Frontend: CHÍNH composition root + backendClient + mapper + use case (createAdminServices / createGalleryServices) với fetch thật của Node.
//
// Đây KHÔNG phải E2E thật: không có Google login, Firebase ID token thật, Firestore hay Cloudinary. Nó chứng minh hai bên khớp
// CONTRACT trên dây (URL, header, mã lỗi, JSON) — phần còn lại cần E2E trên môi trường cloud test cô lập (docs/REAL_MODE_E2E.md).
//
// Chạy:
//   1) (repo Backend, thư mục backend/)  python tests/offline_server.py --port 8765
//   2) (repo Frontend)                   EMPTY_ENV_DIR=<thư mục rỗng> node tests/integration/fe-be-offline.mjs . http://127.0.0.1:8765
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? '.');
const BASE = (process.argv[3] ?? 'http://127.0.0.1:8765').replace(/\/+$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(BASE)) {
  console.error('Chỉ chạy với Backend OFFLINE trên máy cục bộ (http://127.0.0.1:<port>).');
  process.exit(2);
}
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const settle = async (p) => { try { return { value: await p }; } catch (error) { return { error }; } };

const health = await settle(fetch(`${BASE}/health`));
if (!health.value?.ok) {
  console.error(`Không kết nối được Backend OFFLINE tại ${BASE}. Hãy chạy backend/tests/offline_server.py trước.`);
  process.exit(2);
}

const server = await createServer({
  root, envDir: process.env.EMPTY_ENV_DIR, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const load = (p) => server.ssrLoadModule(p);
  const { createAdminServices } = await load('/src/app/createAdminServices.js');
  const { createGalleryServices } = await load('/src/app/createGalleryServices.js');
  const { ERROR_CODE } = await load('/src/application/errors.js');
  const env = { VITE_GALLERY_MODE: 'real', VITE_BACKEND_MODE: 'real', VITE_API_BASE_URL: BASE };
  const auth = (token) => ({ mode: 'firebase', useCases: { getIdToken: async () => token } });

  // ---------- GET /admin/stats ----------
  const admin = createAdminServices({ env, isDev: true, authServices: auth('offline-admin-root') });
  check('compose/REAL với Backend offline', admin.mode === 'real', JSON.stringify(admin.configError));
  const stats = await settle(admin.getStats({ window: '24h' }));
  const s = stats.value;
  check('admin/200 qua mapper FE (fail-closed) thành công', !!s, stats.error?.message);
  check('admin/byStatus + total khớp seed (ảnh >24h bị loại)', s?.total === 4 && s.byStatus.DONE === 3 && s.byStatus.FAILED === 1, JSON.stringify(s));
  check('admin/avg = 2000, p95 (nearest-rank) = 3000', s?.avgProcessingMs === 2000 && s.p95ProcessingMs === 3000);
  check('admin/savedPercent theo tổng dung lượng = 75', s?.savedPercent === 75);
  check('admin/window = 24h', s?.window === '24h');

  const user = createAdminServices({ env, isDev: true, authServices: auth('offline-user-alice') });
  const forbidden = await settle(user.getStats({ window: '24h' }));
  check('admin/người không phải admin -> 403 FORBIDDEN', forbidden.error?.code === ERROR_CODE.FORBIDDEN && forbidden.error.details?.detail === 'Forbidden', forbidden.error?.message);
  check('admin/thông báo 403 nói về quyền quản trị', /quyền quản trị/.test(forbidden.error?.message ?? ''));
  const bad = await settle(createAdminServices({ env, isDev: true, authServices: auth('not-a-valid-token') }).getStats({ window: '24h' }));
  check('admin/token sai -> 401 UNAUTHENTICATED ("Missing token")', bad.error?.code === ERROR_CODE.UNAUTHENTICATED && bad.error.details?.detail === 'Missing token', bad.error?.message);
  const raw7d = await fetch(`${BASE}/admin/stats?window=7d`, { headers: { Authorization: 'Bearer offline-admin-root' } });
  check('admin/window lạ -> Backend 400', raw7d.status === 400);
  const rawNoAuth = await fetch(`${BASE}/admin/stats?window=24h`);
  check('admin/không có token -> 401 (xác thực chạy trước phân quyền)', rawNoAuth.status === 401);

  // ---------- Gallery: GET /images, GET /images/{id}, DELETE ----------
  const gallery = (token) => createGalleryServices({ env, isDev: true, authServices: auth(token) });
  const alice = gallery('offline-user-alice');
  const page = await settle(alice.listPage({ ownerId: 'alice', limit: 20 }));
  check('gallery/GET /images qua mapper FE', !!page.value, page.error?.message);
  check('gallery/chỉ ảnh của alice, mới nhất trước', page.value?.items.length === 3 && page.value.items.every((i) => i.ownerId === 'alice') && page.value.items[0].imageId === 'offline-a1',
    JSON.stringify(page.value?.items.map((i) => i.imageId)));
  const wrongOwner = await settle(alice.listPage({ ownerId: 'bob', limit: 20 }));
  check('gallery/kiểm tra phòng thủ expectedOwnerId ở client', !!wrongOwner.error);
  const detail = await settle(alice.getImage({ imageId: 'offline-a1', ownerId: 'alice' }));
  check('gallery/GET /images/{id} của chính mình', detail.value?.imageId === 'offline-a1' && detail.value.status === 'DONE', detail.error?.message);
  const other = await settle(alice.getImage({ imageId: 'offline-b1', ownerId: 'alice' }));
  check('gallery/ảnh người khác -> 403', other.error?.code === ERROR_CODE.FORBIDDEN, other.error?.message);
  const missing = await settle(alice.getImage({ imageId: 'does-not-exist', ownerId: 'alice' }));
  check('gallery/không có ảnh -> 404 "Image not found"', missing.error?.code === ERROR_CODE.NOT_FOUND && missing.error.details?.detail === 'Image not found', missing.error?.message);

  const delOther = await settle(alice.deleteImage({ imageId: 'offline-b1' }));
  check('delete/ảnh người khác -> 403, không xóa', delOther.error?.code === ERROR_CODE.FORBIDDEN);
  const delOwn = await settle(alice.deleteImage({ imageId: 'offline-a1' }));
  check('delete/thiếu cấu hình Cloudinary -> 503 "Delete unavailable" (không gọi cloud)', delOwn.error?.details?.httpStatus === 503 && delOwn.error.details.detail === 'Delete unavailable', delOwn.error?.message);
  const after = await settle(alice.listPage({ ownerId: 'alice', limit: 20 }));
  check('delete/503 -> ảnh vẫn còn (Firestore giữ nguyên)', after.value?.items.some((i) => i.imageId === 'offline-a1'));
  const delMissing = await settle(alice.deleteImage({ imageId: 'does-not-exist' }));
  check('delete/không có ảnh -> 404', delMissing.error?.code === ERROR_CODE.NOT_FOUND);

  // ---------- CORS (trình duyệt gọi từ Vite dev server) ----------
  const preflight = async (origin, method, pathName) => fetch(`${BASE}${pathName}`, {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'authorization' },
  });
  const p1 = await preflight('http://localhost:5173', 'GET', '/admin/stats?window=24h');
  check('cors/preflight GET /admin/stats từ localhost:5173 được phép', p1.status === 200 && p1.headers.get('access-control-allow-origin') === 'http://localhost:5173');
  const p2 = await preflight('http://localhost:5173', 'DELETE', '/images/offline-a1');
  check('cors/preflight DELETE được phép', p2.status === 200 && /DELETE/.test(p2.headers.get('access-control-allow-methods') ?? ''));
  const p3 = await preflight('https://evil.example', 'GET', '/admin/stats?window=24h');
  check('cors/origin lạ KHÔNG được phép', p3.headers.get('access-control-allow-origin') === null);
  const p4 = await preflight('http://localhost:5173', 'PUT', '/images/offline-a1');
  check('cors/PUT không được phép', p4.status !== 200 || !/PUT/.test(p4.headers.get('access-control-allow-methods') ?? ''));

  // ---------- API đã retire ----------
  const retired = await fetch(`${BASE}/images/upload-url`, { method: 'POST', headers: { Authorization: 'Bearer offline-user-alice', 'Content-Type': 'application/json' }, body: '{}' });
  check('retired/POST /images/upload-url -> 410', retired.status === 410, String(retired.status));
} finally {
  await server.close();
}

console.log(`PASSED: ${passed}`);
console.log(`FAILED: ${failures.length}`);
for (const f of failures) console.log(`  ✗ ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
