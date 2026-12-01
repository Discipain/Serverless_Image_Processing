// Smoke test — Admin Dashboard (CONTRACT mục 0.2 + 8): đọc custom claim admin, bảo vệ route /admin, GET /admin/stats?window=24h,
// kiểm tra response (fail-closed), bảng lỗi 401/403/404/5xx/mạng/hủy, adapter MOCK (cùng công thức Backend), composition MOCK/REAL/invalid,
// giao diện (SSR) và việc bỏ công cụ sao chép ID token.
// KHÔNG gọi mạng thật: fetch được thay bằng hàm giả (bẫy fetch toàn cục ném lỗi). Token trong test là chuỗi giả.
// Dùng (từ thư mục gốc dự án): EMPTY_ENV_DIR=<thư mục rỗng> node tests/smoke/admin-stats-smoke.mjs .
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const settle = async (p) => { try { return { value: await p }; } catch (error) { return { error }; } };

let globalFetchCalls = 0;
globalThis.fetch = () => { globalFetchCalls += 1; throw new Error('KHÔNG được gọi fetch toàn cục'); };

const BASE = 'http://localhost:8000';
const TOKEN = 'FAKE-ID-TOKEN-abc';
const CONTRACT_EXAMPLE = { byStatus: { DONE: 95, FAILED: 2 }, total: 97, avgProcessingMs: 1840, p95ProcessingMs: 3200, savedPercent: 83.2, window: '24h' };

// fetch giả: trả lần lượt các phản hồi đã chuẩn bị, ghi lại mọi request.
function makeFetch(replies) {
  const calls = [];
  const queue = [...replies];
  const f = async (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error('hết phản hồi giả');
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(url, init);
    const body = typeof next.body === 'string' ? next.body : JSON.stringify(next.body ?? null);
    return { status: next.status, headers: { get: () => null }, text: async () => body };
  };
  f.calls = calls;
  return f;
}
const reply = (status, body) => ({ status, body });

const server = await createServer({
  root, envDir: process.env.EMPTY_ENV_DIR, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const load = (p) => server.ssrLoadModule(p);
  const { createCheckAdminAccess } = await load('/src/application/usecases/auth.js');
  const { createFirebaseAuthRepository } = await load('/src/infrastructure/firebase/firebaseAuthRepository.js');
  const { createMockAuthRepository } = await load('/src/infrastructure/mock/mockAuthRepository.js');
  const { createUnavailableAuthRepository } = await load('/src/infrastructure/unavailableAuthRepository.js');
  const { createAuthServices } = await load('/src/app/createAuthServices.js');
  const mapper = await load('/src/infrastructure/api/adminStatsMapper.js');
  const { createBackendClient } = await load('/src/infrastructure/api/backendClient.js');
  const { createGetAdminStats } = await load('/src/application/usecases/getAdminStats.js');
  const { computeMockAdminStats, createMockAdminStatsApi } = await load('/src/infrastructure/mock/mockAdminStatsApi.js');
  const { createMockImageStore } = await load('/src/infrastructure/mock/mockImageStore.js');
  const { MOCK_IMAGES } = await load('/src/infrastructure/mock/mockImages.js');
  const { createUploadServices } = await load('/src/app/createUploadServices.js');
  const { createAdminServices } = await load('/src/app/createAdminServices.js');
  const { toAdminStatsView, describeAdminError, formatDuration } = await load('/src/presentation/utils/adminStatsView.js');
  const { deriveAdminStatus } = await load('/src/presentation/utils/adminAccess.js');
  const { ERROR_CODE } = await load('/src/application/errors.js');

  // ---------- 1. Custom claim admin: CHỈ đúng boolean true ----------
  {
    const repoWith = (claims) => ({ calls: [], async getIdTokenClaims(force) { this.calls.push(force); return claims; } });
    for (const [claims, expected, label] of [
      [{ admin: true }, true, 'admin=true'],
      [{ admin: 'true' }, false, 'admin="true" (chuỗi)'],
      [{ admin: 1 }, false, 'admin=1'],
      [{ admin: false }, false, 'admin=false'],
      [{}, false, 'không có claim'],
      [null, false, 'claims null'],
    ]) {
      const repo = repoWith(claims);
      check(`claim/${label} -> ${expected}`, (await createCheckAdminAccess({ authRepository: repo })()) === expected);
    }
    const repo = repoWith({ admin: true });
    await createCheckAdminAccess({ authRepository: repo })({ forceRefresh: true });
    await createCheckAdminAccess({ authRepository: repo })();
    check('claim/forceRefresh truyền xuống adapter (true rồi false)', JSON.stringify(repo.calls) === '[true,false]');
    check('claim/adapter không có getIdTokenClaims -> false (đóng an toàn)', (await createCheckAdminAccess({ authRepository: {} })()) === false);
    const err = await settle(createCheckAdminAccess({ authRepository: { async getIdTokenClaims() { throw Object.assign(new Error('net'), { code: 'NETWORK' }); } } })());
    check('claim/lỗi adapter được giữ nguyên (không biến thành false)', err.error?.code === 'NETWORK');
  }

  // ---------- 2. Adapter Firebase: getIdTokenResult -> chỉ trả claims, không trả token ----------
  {
    const forces = [];
    const user = { uid: 'u1', async getIdTokenResult(force) { forces.push(force); return { token: TOKEN, claims: { admin: true, email: 'a@x' } }; } };
    const auth = { currentUser: user };
    const repo = createFirebaseAuthRepository({ auth, sdk: { onAuthStateChanged: () => () => {} } });
    const claims = await repo.getIdTokenClaims(true);
    check('firebase/claims đọc từ getIdTokenResult', claims.admin === true && forces[0] === true);
    check('firebase/kết quả KHÔNG chứa token', !JSON.stringify(claims).includes(TOKEN) && !('token' in claims));
    auth.currentUser = null;
    const noUser = await settle(repo.getIdTokenClaims());
    check('firebase/chưa đăng nhập -> UNAUTHENTICATED', noUser.error?.code === ERROR_CODE.UNAUTHENTICATED);
    auth.currentUser = { uid: 'u1', async getIdTokenResult() { throw Object.assign(new Error('x'), { code: 'auth/network-request-failed' }); } };
    const net = await settle(repo.getIdTokenClaims());
    check('firebase/lỗi SDK được map (NETWORK)', net.error?.code === ERROR_CODE.NETWORK);
    auth.currentUser = { uid: 'u1', async getIdTokenResult() { return { token: TOKEN }; } };
    check('firebase/không có claims -> {} (không phải admin)', JSON.stringify(await repo.getIdTokenClaims()) === '{}');
  }

  // ---------- 3. Adapter MOCK / cấu hình lỗi / composition ----------
  {
    const storage = new Map();
    const fakeStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
    const mock = createMockAuthRepository({ latencyMs: 0, storage: fakeStorage });
    check('mock/chưa đăng nhập -> UNAUTHENTICATED', (await settle(mock.getIdTokenClaims())).error?.code === ERROR_CODE.UNAUTHENTICATED);
    await mock.signInWithGoogle();
    const c = await mock.getIdTokenClaims();
    check('mock/người dùng MOCK là admin GIẢ LẬP (có cờ mock)', c.admin === true && c.mock === true);
    const notAdmin = createMockAuthRepository({ latencyMs: 0, storage: null, isAdmin: false });
    await notAdmin.signInWithGoogle();
    check('mock/isAdmin=false -> không có claim admin', (await notAdmin.getIdTokenClaims()).admin === undefined);
    const unavailable = createUnavailableAuthRepository({ message: 'Cấu hình sai', missing: ['VITE_FIREBASE_PROJECT_ID'] });
    check('unavailable/getIdTokenClaims -> CONFIG', (await settle(unavailable.getIdTokenClaims())).error?.code === ERROR_CODE.CONFIG);
    const services = createAuthServices({ client: { isFirebaseConfigured: false, hasAnyFirebaseConfig: false, missingFirebaseConfig: [] } });
    check('createAuthServices có use case checkAdminAccess', typeof services.useCases.checkAdminAccess === 'function');
  }

  // ---------- 4. deriveAdminStatus (máy trạng thái của AuthProvider) ----------
  {
    const d = deriveAdminStatus;
    check('status/chưa đăng nhập -> signed-out', d({ uid: null, hasChecker: true, check: null, nonce: 0 }) === 'signed-out');
    check('status/không có checker -> denied (không tự coi là admin)', d({ uid: 'u1', hasChecker: false, check: null, nonce: 0 }) === 'denied');
    check('status/chưa có kết quả -> checking', d({ uid: 'u1', hasChecker: true, check: { uid: null, nonce: -1, status: 'checking' }, nonce: 0 }) === 'checking');
    check('status/kết quả đúng uid + lượt -> dùng', d({ uid: 'u1', hasChecker: true, check: { uid: 'u1', nonce: 0, status: 'granted' }, nonce: 0 }) === 'granted');
    check('status/kết quả của uid KHÁC -> bỏ qua (checking)', d({ uid: 'u2', hasChecker: true, check: { uid: 'u1', nonce: 0, status: 'granted' }, nonce: 0 }) === 'checking');
    check('status/kết quả lượt CŨ (sau Kiểm tra lại) -> checking', d({ uid: 'u1', hasChecker: true, check: { uid: 'u1', nonce: 0, status: 'granted' }, nonce: 1 }) === 'checking');
  }

  // ---------- 5. Mapper response /admin/stats (fail-closed) ----------
  {
    const m = mapper.mapAdminStats(CONTRACT_EXAMPLE, '24h');
    check('mapper/ví dụ CONTRACT mục 8 hợp lệ', JSON.stringify(m) === JSON.stringify(CONTRACT_EXAMPLE));
    check('mapper/kết quả bị đóng băng', Object.isFrozen(m) && Object.isFrozen(m.byStatus));
    const empty = { byStatus: {}, total: 0, avgProcessingMs: null, p95ProcessingMs: null, savedPercent: null, window: '24h' };
    check('mapper/không có dữ liệu (null) hợp lệ', mapper.mapAdminStats(empty, '24h').avgProcessingMs === null);
    const extra = mapper.mapAdminStats({ ...CONTRACT_EXAMPLE, debug: 'x', ownerIds: ['a'] }, '24h');
    check('mapper/field lạ bị bỏ', !('debug' in extra) && !('ownerIds' in extra));
    check('mapper/savedPercent âm (bản nén lớn hơn) vẫn hợp lệ', mapper.mapAdminStats({ ...CONTRACT_EXAMPLE, savedPercent: -12.5 }, '24h').savedPercent === -12.5);
    const bad = [
      ['không phải object', []],
      ['byStatus là mảng', { ...CONTRACT_EXAMPLE, byStatus: [] }],
      ['đếm âm', { ...CONTRACT_EXAMPLE, byStatus: { DONE: -1 }, total: -1 }],
      ['đếm thập phân', { ...CONTRACT_EXAMPLE, byStatus: { DONE: 96.5, FAILED: 0.5 } }],
      ['key trạng thái lạ', { ...CONTRACT_EXAMPLE, byStatus: { 'done<script>': 97 } }],
      ['tổng byStatus khác total', { ...CONTRACT_EXAMPLE, total: 100 }],
      ['total là chuỗi', { ...CONTRACT_EXAMPLE, total: '97' }],
      ['avgProcessingMs âm', { ...CONTRACT_EXAMPLE, avgProcessingMs: -1 }],
      ['p95 là chuỗi', { ...CONTRACT_EXAMPLE, p95ProcessingMs: '3200' }],
      ['savedPercent > 100', { ...CONTRACT_EXAMPLE, savedPercent: 101 }],
      ['savedPercent NaN', { ...CONTRACT_EXAMPLE, savedPercent: Number.NaN }],
      ['window khác yêu cầu', { ...CONTRACT_EXAMPLE, window: '7d' }],
      ['thiếu window', { ...CONTRACT_EXAMPLE, window: undefined }],
    ];
    for (const [label, body] of bad) {
      let error = null;
      try { mapper.mapAdminStats(body, '24h'); } catch (e) { error = e; }
      check(`mapper/từ chối: ${label}`, error?.details?.kind === 'INVALID_RESPONSE', String(error?.message));
    }
    check('path/24h', mapper.buildAdminStatsPath('24h') === '/admin/stats?window=24h');
    let err = null;
    try { mapper.buildAdminStatsPath('7d'); } catch (e) { err = e; }
    check('path/window lạ -> VALIDATION', err?.code === ERROR_CODE.VALIDATION);
  }

  // ---------- 6. Backend client: GET /admin/stats ----------
  {
    const client = (f, getIdToken = async () => TOKEN, extra = {}) => createBackendClient({ baseUrl: BASE, getIdToken, fetchImpl: f, ...extra });
    const f = makeFetch([reply(200, CONTRACT_EXAMPLE)]);
    const stats = await client(f).getAdminStats('24h');
    const { url, init } = f.calls[0];
    check('client/GET đúng URL CONTRACT', url === `${BASE}/admin/stats?window=24h` && init.method === 'GET', url);
    check('client/Bearer token, không body, không cookie', init.headers.Authorization === `Bearer ${TOKEN}` && init.body === undefined && init.credentials === 'omit');
    check('client/KHÔNG gửi uid/ownerId', !/uid|owner/i.test(url));
    check('client/200 -> số liệu đúng', stats.total === 97 && stats.savedPercent === 83.2);

    const forbidden = await settle(client(makeFetch([reply(403, { detail: 'Forbidden' })])).getAdminStats('24h'));
    check('client/403 -> FORBIDDEN, thông báo quyền quản trị (không nói "ảnh")',
      forbidden.error?.code === ERROR_CODE.FORBIDDEN && forbidden.error.message.includes('không có quyền quản trị') && !forbidden.error.message.includes('ảnh này'), forbidden.error?.message);
    check('client/403 giữ detail của Backend', forbidden.error?.details?.detail === 'Forbidden' && forbidden.error?.details?.httpStatus === 403);

    const tokens = [];
    const gt = async (o) => { tokens.push(o?.forceRefresh === true); return o?.forceRefresh ? 'FRESH' : TOKEN; };
    const f401 = makeFetch([reply(401, { detail: 'Missing token' }), reply(200, CONTRACT_EXAMPLE)]);
    const r401 = await settle(client(f401, gt).getAdminStats('24h'));
    check('client/401 -> làm mới token, gửi lại đúng 1 lần', r401.value?.total === 97 && f401.calls.length === 2 && f401.calls[1].init.headers.Authorization === 'Bearer FRESH');
    const f401b = makeFetch([reply(401, { detail: 'Missing token' }), reply(401, { detail: 'Missing token' })]);
    const r401b = await settle(client(f401b, gt).getAdminStats('24h'));
    check('client/401 hai lần -> UNAUTHENTICATED, không lặp', r401b.error?.code === ERROR_CODE.UNAUTHENTICATED && f401b.calls.length === 2);

    const r404 = await settle(client(makeFetch([reply(404, { detail: 'Not Found' })])).getAdminStats('24h'));
    check('client/404 -> báo Backend chưa có API /admin/stats', r404.error?.code === ERROR_CODE.NOT_FOUND && r404.error.message.includes('/admin/stats'));
    const r503 = await settle(client(makeFetch([reply(503, { detail: 'Image store unavailable' })])).getAdminStats('24h'));
    check('client/503 -> lỗi server, retryable', r503.error?.details?.kind === 'SERVER_ERROR' && r503.error.details.retryable === true);
    const r400 = await settle(client(makeFetch([reply(400, { detail: 'Unsupported window' })])).getAdminStats('24h'));
    check('client/400 -> VALIDATION kèm detail', r400.error?.code === ERROR_CODE.VALIDATION && r400.error.message.includes('Unsupported window'));
    const rNet = await settle(client(makeFetch([new TypeError('Failed to fetch')])).getAdminStats('24h'));
    check('client/mất mạng -> NETWORK', rNet.error?.code === ERROR_CODE.NETWORK);
    const rHtml = await settle(client(makeFetch([reply(200, '<html>proxy</html>')])).getAdminStats('24h'));
    check('client/200 không phải JSON -> INVALID_RESPONSE', rHtml.error?.details?.kind === 'INVALID_RESPONSE');
    const rShape = await settle(client(makeFetch([reply(200, { ...CONTRACT_EXAMPLE, total: 5 })])).getAdminStats('24h'));
    check('client/200 sai cấu trúc -> INVALID_RESPONSE (không hiện một phần)', rShape.error?.details?.kind === 'INVALID_RESPONSE' && rShape.value === undefined);
    const fNo = makeFetch([]);
    const rWin = await settle(client(fNo).getAdminStats('7d'));
    check('client/window lạ -> lỗi TRƯỚC khi gọi mạng', rWin.error?.code === ERROR_CODE.VALIDATION && fNo.calls.length === 0);
    const ctl = new AbortController();
    ctl.abort();
    const rAbort = await settle(client(makeFetch([reply(200, CONTRACT_EXAMPLE)])).getAdminStats('24h', { signal: ctl.signal }));
    check('client/đã hủy -> CANCELLED', rAbort.error?.code === ERROR_CODE.CANCELLED);
    const all = [forbidden, r401b, r404, r503, r400, rNet, rHtml, rShape].map((r) => `${r.error?.message} ${JSON.stringify(r.error?.details ?? {})}`).join(' ');
    check('client/không lỗi nào chứa token', !all.includes(TOKEN) && !all.includes('FRESH'));

    const useCase = createGetAdminStats({ backendApi: client(makeFetch([reply(200, CONTRACT_EXAMPLE)])) });
    check('use case getAdminStats -> qua backendApi', (await useCase({ window: '24h' })).total === 97);
    check('use case/backendApi không hỗ trợ -> CONFIG', (await settle(createGetAdminStats({ backendApi: {} })({ window: '24h' }))).error?.code === ERROR_CODE.CONFIG);
  }

  // ---------- 7. MOCK: cùng công thức với Backend (backend/app/services/admin_stats.py) ----------
  {
    const empty = computeMockAdminStats([], '24h');
    check('mock-stats/không có ảnh -> total 0, các số liệu null', empty.total === 0 && empty.avgProcessingMs === null && empty.p95ProcessingMs === null && empty.savedPercent === null);
    const docs = [
      ...Array.from({ length: 20 }, (_, i) => ({ status: 'DONE', processingMs: (i + 1) * 100, originalSize: 1000, processedSize: 250 })),
      { status: 'FAILED' },
      { status: 'DONE', processingMs: null, originalSize: 1000 }, // thiếu processedSize: không tính vào savedPercent, không có thời gian
    ];
    const s = computeMockAdminStats(docs, '24h');
    check('mock-stats/byStatus + total', s.byStatus.DONE === 21 && s.byStatus.FAILED === 1 && s.total === 22);
    check('mock-stats/avg trên ảnh DONE có processingMs', s.avgProcessingMs === 1050, String(s.avgProcessingMs));
    check('mock-stats/p95 nearest-rank (20 mẫu -> mẫu thứ 19)', s.p95ProcessingMs === 1900, String(s.p95ProcessingMs));
    check('mock-stats/savedPercent theo tổng dung lượng, chỉ ảnh đủ 2 số', s.savedPercent === 75, String(s.savedPercent));

    const now = new Date('2026-11-30T12:00:00Z');
    const store = createMockImageStore({ seed: [
      { imageId: 'a', ownerId: 'u1', status: 'DONE', createdAt: new Date('2026-11-30T11:00:00Z'), processingMs: 500, originalSize: 1000, processedSize: 100 },
      { imageId: 'b', ownerId: 'u2', status: 'FAILED', createdAt: new Date('2026-11-29T12:30:00Z') },
      { imageId: 'c', ownerId: 'u1', status: 'DONE', createdAt: new Date('2026-11-28T12:00:00Z'), processingMs: 9999 },
    ] });
    const api = createMockAdminStatsApi({ store, now: () => now, latencyMs: 0 });
    const r = await api.getAdminStats('24h');
    check('mock-api/chỉ ảnh trong 24h, MỌI chủ sở hữu', r.total === 2 && r.byStatus.DONE === 1 && r.byStatus.FAILED === 1);
    check('mock-api/ảnh ngoài cửa sổ không ảnh hưởng thời gian', r.avgProcessingMs === 500 && r.savedPercent === 90);
    check('mock-api/window lạ -> VALIDATION', (await settle(api.getAdminStats('7d'))).error?.code === ERROR_CODE.VALIDATION);
    const seedOnly = await createMockAdminStatsApi({ store: createMockImageStore({ seed: MOCK_IMAGES }), now: () => now, latencyMs: 0 }).getAdminStats('24h');
    check('mock-api/ảnh mẫu (ngày cố định trong quá khứ) KHÔNG được tính như dữ liệu 24h', seedOnly.total === 0);

    // Upload MOCK -> thống kê quản trị MOCK thấy ngay (cùng kho dùng chung).
    const shared = createMockImageStore({ seed: MOCK_IMAGES });
    const webp = (n) => new Blob([new Uint8Array(n)], { type: 'image/webp' });
    const processor = { async process() { return { blobs: { thumbnail: webp(1000), medium: webp(20000), webp: webp(300000) }, width: 4000, height: 3000, processingMs: 321 }; } };
    let n = 0;
    const upload = createUploadServices({ imageProcessor: processor, generateId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '7')}`, latencyMs: 0, mockImageStore: shared, getOwnerId: () => 'uid-A' });
    await upload.uploadImage({ file: { name: 'a.jpg', type: 'image/jpeg', size: 2_000_000 } });
    const after = await createMockAdminStatsApi({ store: shared, latencyMs: 0 }).getAdminStats('24h');
    check('mock-api/ảnh vừa upload MOCK xuất hiện trong thống kê', after.total === 1 && after.byStatus.DONE === 1 && after.avgProcessingMs === 321 && after.savedPercent === 85, JSON.stringify(after));
    shared.clearUploads();
  }

  // ---------- 8. Composition: MOCK / REAL / invalid ----------
  {
    const store = createMockImageStore({ seed: [] });
    const firebaseAuth = { mode: 'firebase', useCases: { getIdToken: async () => TOKEN } };
    const mockAuth = { mode: 'mock', useCases: { getIdToken: async () => { throw new Error('no token'); } } };
    const before = globalFetchCalls;

    const m = createAdminServices({ env: {}, isDev: true, authServices: mockAuth, mockStore: store, mockLatencyMs: 0 });
    check('compose/mặc định MOCK', m.mode === 'mock' && m.isMock === true && m.configError === null);
    check('compose/MOCK lấy số liệu không cần mạng', (await m.getStats({ window: '24h' })).total === 0);
    const noStore = createAdminServices({ env: {}, isDev: true, authServices: mockAuth });
    check('compose/MOCK thiếu kho -> invalid (không bịa số liệu)', noStore.mode === 'invalid' && noStore.getStats === null && noStore.configError?.message);
    const env = { VITE_GALLERY_MODE: 'real', VITE_BACKEND_MODE: 'real', VITE_API_BASE_URL: BASE };
    const f = makeFetch([reply(200, CONTRACT_EXAMPLE)]);
    const real = createAdminServices({ env, isDev: true, authServices: firebaseAuth, fetchImpl: f, mockStore: store });
    check('compose/REAL hợp lệ', real.mode === 'real' && real.isMock === false && f.calls.length === 0);
    check('compose/REAL gọi GET /admin/stats', (await real.getStats({ window: '24h' })).total === 97 && f.calls[0].url === `${BASE}/admin/stats?window=24h`);
    const prod = createAdminServices({ env, isDev: false, authServices: firebaseAuth, fetchImpl: f, mockStore: store });
    check('compose/REAL Backend localhost trong bản build -> invalid, không MOCK', prod.mode === 'invalid' && prod.getStats === null && /development/.test(prod.configError.message));
    const mockLogin = createAdminServices({ env, isDev: true, authServices: mockAuth, fetchImpl: f, mockStore: store });
    check('compose/REAL + đăng nhập MOCK -> invalid', mockLogin.mode === 'invalid' && /Firebase/.test(mockLogin.configError.message));
    const weird = createAdminServices({ env: { VITE_GALLERY_MODE: 'prod' }, isDev: true, authServices: firebaseAuth, mockStore: store });
    check('compose/giá trị mode lạ -> invalid', weird.mode === 'invalid');
    const remote = createAdminServices({ env: { ...env, VITE_API_BASE_URL: 'https://api.example.com' }, isDev: false, authServices: firebaseAuth, mockStore: store });
    check('compose/Backend HTTPS từ xa trong bản build (deploy) -> real', remote.mode === 'real' && remote.isMock === false);
    const remoteIp = createAdminServices({ env: { ...env, VITE_API_BASE_URL: 'https://192.168.1.5' }, isDev: true, authServices: firebaseAuth, mockStore: store });
    check('compose/Backend IP từ xa -> invalid', remoteIp.mode === 'invalid');
    check('compose/không gọi fetch toàn cục', globalFetchCalls === before);
  }

  // ---------- 9. Định dạng giao diện + phân loại lỗi ----------
  {
    const v = toAdminStatsView(CONTRACT_EXAMPLE);
    check('view/tổng', v.totalText === '97' && !v.isEmpty);
    check('view/thời gian', v.avgText === '1,8 giây' && v.p95Text === '3,2 giây', `${v.avgText} ${v.p95Text}`);
    check('view/tiết kiệm', v.savedText === '83,2%', v.savedText);
    check('view/tỷ lệ thành công trên ảnh đã kết thúc', v.successText === '97,9%', v.successText);
    check('view/thứ tự + nhãn trạng thái', v.statusRows.map((r) => r.label).join('|') === 'Hoàn tất|Lỗi' && v.statusRows[0].percent === 97.9);
    const e = toAdminStatsView({ byStatus: {}, total: 0, avgProcessingMs: null, p95ProcessingMs: null, savedPercent: null, window: '24h' });
    check('view/rỗng -> null (Chưa có dữ liệu), không bịa 0', e.isEmpty && e.avgText === null && e.savedText === null && e.successText === null);
    check('view/ms nhỏ', formatDuration(840) === '840 ms');
    check('view/trạng thái lạ vẫn hiện (cuối danh sách)', toAdminStatsView({ ...CONTRACT_EXAMPLE, byStatus: { UNKNOWN: 1, DONE: 96 } }).statusRows.at(-1).label === 'Không rõ');
    check('lỗi/403 -> forbidden', describeAdminError({ code: 'FORBIDDEN' }).kind === 'forbidden');
    check('lỗi/401 -> login', describeAdminError({ code: 'UNAUTHENTICATED' }).kind === 'login');
    check('lỗi/mạng -> retry', describeAdminError({ code: 'NETWORK' }).kind === 'retry');
    check('lỗi/CONFIG -> config', describeAdminError({ code: 'CONFIG' }).kind === 'config');
  }

  // ---------- 10. Giao diện (SSR) ----------
  {
    const nativeImport = (spec) => import(pathToFileURL(path.join(root, 'node_modules', spec)).href);
    const reactMod = await nativeImport('react/index.js');
    const React = reactMod.default ?? reactMod;
    const domServer = await nativeImport('react-dom/server.node.js');
    const renderToString = (domServer.default ?? domServer).renderToString ?? domServer.renderToString;
    const Router = await nativeImport('react-router/dist/production/index.js');
    const { AuthContext } = await load('/src/presentation/contexts/AuthContext.js');
    const { AdminServicesContext } = await load('/src/presentation/contexts/AdminServicesContext.js');
    const { AdminRoute } = await load('/src/presentation/components/layout/AdminRoute.jsx');
    const { Header } = await load('/src/presentation/components/layout/Header.jsx');
    const { AdminDashboardPage, AdminStatsView } = await load('/src/presentation/pages/AdminDashboardPage.jsx');
    const h = React.createElement;
    const user = { uid: 'REAL-UID-1', displayName: 'Admin A', email: 'a@example.com' };
    const base = { user, initializing: false, isMock: false, mode: 'firebase', configError: null, authError: null, login: async () => {}, logout: async () => {}, adminStatus: 'denied', isAdmin: false, adminError: null, refreshAdminAccess: () => {} };
    const strip = (html) => html.replace(/<!--.*?-->/g, '');
    const render = (ctx, element, url = '/admin', admin = null) => strip(renderToString(
      h(Router.MemoryRouter, { initialEntries: [url] },
        h(AuthContext.Provider, { value: { ...base, ...ctx } },
          admin ? h(AdminServicesContext.Provider, { value: admin }, element) : element)),
    ));
    const guarded = h(Router.Routes, null,
      h(Router.Route, { element: h(AdminRoute) }, h(Router.Route, { path: '/admin', element: h('p', null, 'ADMIN-CONTENT') })));

    let html = render({ adminStatus: 'checking' }, guarded);
    check('route/checking -> đang kiểm tra, chưa hiện nội dung', html.includes('Đang kiểm tra quyền quản trị') && !html.includes('ADMIN-CONTENT'));
    html = render({ adminStatus: 'denied' }, guarded);
    check('route/denied -> 403, không hiện nội dung, có Kiểm tra lại quyền', html.includes('không có quyền truy cập trang Quản trị') && html.includes('Kiểm tra lại quyền') && !html.includes('ADMIN-CONTENT') && html.includes('role="alert"'));
    html = render({ adminStatus: 'error', adminError: { message: 'Lỗi kết nối mạng.' } }, guarded);
    check('route/error -> báo lỗi + Thử lại, không hiện nội dung', html.includes('Không kiểm tra được quyền quản trị') && html.includes('Thử lại') && !html.includes('ADMIN-CONTENT'));
    html = render({ adminStatus: 'granted', isAdmin: true }, guarded);
    check('route/granted -> hiện nội dung admin', html.includes('ADMIN-CONTENT'));

    html = render({ adminStatus: 'granted', isAdmin: true }, h(Header), '/dashboard');
    check('sidebar/admin -> có mục Quản trị trỏ /admin', html.includes('Thống kê hệ thống') && html.includes('href="/admin"'));
    html = render({ adminStatus: 'denied', isAdmin: false }, h(Header), '/dashboard');
    check('sidebar/không phải admin -> KHÔNG có mục Quản trị', !html.includes('Thống kê hệ thống') && !html.includes('href="/admin"'));
    check('sidebar/không có công cụ sao chép ID token', !html.includes('ID token'));

    const view = (props) => render({ adminStatus: 'granted', isAdmin: true }, h(AdminStatsView, { isMock: false, status: 'ready', data: CONTRACT_EXAMPLE, error: null, onReload: () => {}, onRecheck: () => {}, ...props }));
    html = view({});
    check('page/ready -> số liệu CONTRACT', html.includes('97') && html.includes('1,8 giây') && html.includes('3,2 giây') && html.includes('83,2%'));
    check('page/ready -> phân bố trạng thái có meter + %', html.includes('role="meter"') && html.includes('Hoàn tất') && html.includes('97.9%') && html.includes('aria-valuenow="95"'));
    check('page/REAL -> nhãn REAL, không nhãn MOCK', !html.includes('Dữ liệu MOCK') && html.includes('Làm mới') && html.includes('24 giờ qua') && html.includes('5 phút'));
    html = view({ isMock: true });
    check('page/MOCK -> ghi rõ dữ liệu MOCK', html.includes('Dữ liệu MOCK'));
    html = view({ status: 'loading', data: null });
    check('page/loading -> skeleton + trạng thái đọc màn hình, nút Làm mới bị khóa', html.includes('Đang tải thống kê quản trị') && html.includes('skeleton') && /<button[^>]*disabled[^>]*>.*Đang tải/.test(html));
    html = view({ data: { byStatus: {}, total: 0, avgProcessingMs: null, p95ProcessingMs: null, savedPercent: null, window: '24h' } });
    check('page/rỗng -> Chưa có dữ liệu, không bịa 0%', html.includes('Chưa có ảnh nào được tạo trong 24 giờ qua') && html.includes('Chưa có dữ liệu') && !html.includes('0%'));
    html = view({ status: 'error', data: null, error: { code: 'FORBIDDEN', message: 'Tài khoản này không có quyền quản trị (HTTP 403).' } });
    check('page/403 từ Backend -> trang không có quyền + Kiểm tra lại', html.includes('không có quyền truy cập trang Quản trị') && html.includes('Kiểm tra lại quyền') && !html.includes('1,8 giây'));
    html = view({ status: 'error', data: null, error: { code: 'NETWORK', message: 'Không kết nối được tới Backend.' } });
    check('page/mạng -> lỗi + Thử lại', html.includes('Không tải được thống kê quản trị') && html.includes('Thử lại') && html.includes('Không kết nối được tới Backend'));
    html = view({ status: 'error', data: null, error: { code: 'UNAUTHENTICATED', message: 'Hãy đăng nhập lại.' } });
    check('page/401 -> phiên không hợp lệ', html.includes('Phiên đăng nhập không còn hợp lệ'));

    html = render({ adminStatus: 'granted', isAdmin: true }, h(AdminDashboardPage));
    check('page/thiếu Provider -> lỗi cấu hình, không MOCK', html.includes('Cấu hình thống kê quản trị không hợp lệ') && html.includes('AdminServicesContext.Provider') && !html.includes('Dữ liệu MOCK'));
    html = render({ adminStatus: 'granted', isAdmin: true }, h(AdminDashboardPage), '/admin', { mode: 'invalid', isMock: false, configError: { message: 'Gallery REAL chưa dùng được: X' }, getStats: null });
    check('page/invalid -> lỗi cấu hình', html.includes('Gallery REAL chưa dùng được'));
    let called = 0;
    html = render({ adminStatus: 'granted', isAdmin: true }, h(AdminDashboardPage), '/admin', { mode: 'mock', isMock: true, configError: null, getStats: async () => { called += 1; return CONTRACT_EXAMPLE; } });
    check('page/render đầu -> loading (gọi API trong effect, không trong render)', html.includes('Đang tải thống kê quản trị') && called === 0);
  }

  // ---------- 11. Đã bỏ công cụ debug sao chép Firebase ID token ----------
  {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const files = walk(path.join(root, 'src')).filter((f) => /\.(jsx?|css)$/.test(f));
    const presentation = files.filter((f) => f.includes(`${path.sep}presentation${path.sep}`));
    check('token/không còn file app/devTools.js', !fs.existsSync(path.join(root, 'src/app/devTools.js')));
    check('token/không còn chữ "Sao chép ID token" trong src', !files.some((f) => fs.readFileSync(f, 'utf8').includes('Sao chép ID token')));
    check('token/Presentation không gọi getIdToken', !presentation.some((f) => /getIdToken\s*\(/.test(fs.readFileSync(f, 'utf8'))));
    check('token/Presentation không dùng clipboard cho token', !presentation.some((f) => /clipboard[\s\S]{0,200}getIdToken|getIdToken[\s\S]{0,200}clipboard/.test(fs.readFileSync(f, 'utf8'))));
    const admin = ['src/presentation/pages/AdminDashboardPage.jsx', 'src/presentation/components/layout/AdminRoute.jsx', 'src/presentation/hooks/useAdminStats.js', 'src/presentation/utils/adminStatsView.js'];
    check('admin/Presentation không đọc import.meta / không fetch trực tiếp', admin.every((f) => !/import\.meta|fetch\(/.test(fs.readFileSync(path.join(root, f), 'utf8'))));
  }
} finally {
  await server.close();
}

console.log(`PASSED: ${passed}`);
console.log(`FAILED: ${failures.length}`);
for (const f of failures) console.log(`  ✗ ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
