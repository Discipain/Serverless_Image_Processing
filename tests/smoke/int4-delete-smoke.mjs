// Smoke/UI test INT-4 — Xóa ảnh: DELETE /images/{imageId} (CONTRACT signed mục 7) từ Gallery REAL.
// fetch/token GIẢ; mọi fetch/XHR toàn cục bị CHẶN và đếm. KHÔNG gọi Backend/Firebase/Cloudinary thật.
// Dùng (từ thư mục gốc dự án): EMPTY_ENV_DIR=<thư mục rỗng> node tests/smoke/int4-delete-smoke.mjs .  (xem tests/README.md)
// "Backend giả" mô phỏng ngữ nghĩa route DELETE của Duy (origin/feat/upload 484c7b4): uid từ Bearer token, 404 -> 403 -> provider -> 503,
// 204 không body, lỗi thì doc giữ nguyên. Giao diện kiểm bằng SSR (renderToString); luồng xác nhận/single-flight kiểm trên controller thuần.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const settle = async (p) => { try { return { value: await p }; } catch (error) { return { error }; } };
const out = (s) => process.stdout.write(s + '\n');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Watchdog: Promise bị treo (vd single-flight hỏng tạo request thừa không bao giờ xong) => FAILED thay vì treo mãi.
const watchdog = setTimeout(() => { out(`PASSED: ${passed}`); out(`FAILED: ${failures.length + 1}`); out('  ✗ watchdog: test bị treo quá 120 giây'); process.exit(1); }, 120_000);
watchdog.unref();
const until = async (fn, label = '') => { for (let i = 0; i < 200; i += 1) { if (fn()) return true; await tick(1); } failures.push(`hết thời gian chờ: ${label}`); return false; };

// ---------- bẫy mạng toàn cục + ghi console ----------
let globalNetCalls = 0;
globalThis.fetch = async () => { globalNetCalls += 1; throw new Error('INT-4 smoke: bị chặn gọi mạng thật'); };
globalThis.XMLHttpRequest = class { constructor() { globalNetCalls += 1; throw new Error('INT-4 smoke: bị chặn XHR'); } };
const logged = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) console[m] = (...a) => { logged.push(a.map(String).join(' ')); };

// ---------- Backend giả ----------
const BASE = 'http://localhost:8000';
const TOKENS = { 'TOKEN-A': 'uid-A', 'TOKEN-A2': 'uid-A', 'TOKEN-B': 'uid-B' };
const res = (status, body) => ({ status, text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)), headers: { get: () => null } });
const urlOf = (id, n) => `https://res.cloudinary.com/demo-cloud/image/upload/v1/${id}_${n}.webp`;
const isoAt = (i) => `${new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString().slice(0, 19)}.000000+00:00`;
const cdoc = (id, owner, i, over = {}) => ({
  imageId: id, ownerId: owner, createdAt: isoAt(i), updatedAt: isoAt(i), status: 'DONE', provider: 'cloudinary', fileName: `${id}.png`,
  original: { size: 2457600, width: 4000, height: 3000 }, variants: { thumbnail: urlOf(id, 't'), medium: urlOf(id, 'm'), webp: urlOf(id, 'w') },
  publicIds: { thumbnail: `x/${id}_t`, medium: `x/${id}_m`, webp: `x/${id}_w` }, previewUrl: urlOf(id, 't'), processedSize: 412000, savedPercent: 83.2, ...over,
});
const ddoc = (fid, owner, i) => ({ imageId: `drive_${fid}`, ownerId: owner, provider: 'google_drive', status: 'DONE', createdAt: isoAt(i), updatedAt: isoAt(i), previewUrl: `/images/preview/${fid}` });

/** Backend giả: GET /images (1 trang, phân trang đơn giản) + DELETE /images/{id}. `opts.unavailable`: Cloudinary lỗi => 503. */
function makeBackend(docs, opts = {}) {
  const store = new Map(docs.map((d) => [d.imageId, d]));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (opts.networkFail) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    const auth = init.headers?.Authorization ?? '';
    const uid = TOKENS[auth.startsWith('Bearer ') ? auth.slice(7) : ''];
    // Route của Duy dùng get_current_uid => detail 401 tiếng Việt (KHÔNG phải "Missing token" như CONTRACT): Frontend phải dựa vào mã HTTP.
    if (!uid || opts.rejectToken?.(auth.slice(7))) return res(401, { detail: 'Firebase Bearer token không hợp lệ hoặc đã hết hạn' });
    if (init.method === 'GET' && u.pathname === '/images') {
      const limit = Number(u.searchParams.get('limit') ?? 20);
      const mine = [...store.values()].filter((d) => d.ownerId === uid).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      const start = u.searchParams.get('cursor') ? Number(u.searchParams.get('cursor').replace('c', '')) : 0;
      const items = mine.slice(start, start + limit);
      const hasMore = start + limit < mine.length;
      return res(200, { items, nextCursor: hasMore ? `c${start + limit}` : null, hasMore });
    }
    const m = /^\/images\/([^/]+)$/.exec(u.pathname);
    if (init.method === 'DELETE' && m) {
      const id = decodeURIComponent(m[1]);
      const doc = store.get(id);
      if (!doc) return res(404, { detail: 'Image not found' });
      if (doc.ownerId !== uid) return res(403, { detail: 'Forbidden' });
      if (doc.provider !== 'cloudinary') return res(400, { detail: 'Unsupported provider' });
      if (opts.unavailable) return res(503, { detail: 'Delete unavailable' });
      store.delete(id);
      return res(204);
    }
    return res(405, { detail: 'Method Not Allowed' });
  };
  fetchImpl.calls = calls;
  fetchImpl.store = store;
  fetchImpl.deletes = () => calls.filter((c) => c.init.method === 'DELETE');
  fetchImpl.gets = () => calls.filter((c) => c.init.method === 'GET');
  return fetchImpl;
}
function deferredFetch() { // mỗi request chờ giải phóng thủ công
  const pending = []; const calls = [];
  const f = (url, init) => new Promise((resolve, reject) => {
    calls.push({ url: String(url), init });
    pending.push({ resolve, reject, init });
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  f.calls = calls; f.pending = pending;
  return f;
}
const tokenSource = (tokens = ['TOKEN-A']) => { let i = 0; const fn = async ({ forceRefresh } = {}) => { if (forceRefresh) i = Math.min(i + 1, tokens.length - 1); fn.calls += 1; return tokens[i]; }; fn.calls = 0; return fn; };

const server = await createServer({
  root, envDir: process.env.EMPTY_ENV_DIR, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const load = (p) => server.ssrLoadModule(p);
  const nativeImport = (spec) => import(pathToFileURL(path.join(root, 'node_modules', spec)).href);
  const reactMod = await nativeImport('react/index.js'); const React = reactMod.default ?? reactMod;
  const domServer = await nativeImport('react-dom/server.node.js'); const renderToString = (domServer.default ?? domServer).renderToString ?? domServer.renderToString;
  const Router = await nativeImport('react-router/dist/production/index.js');
  const h = React.createElement;
  const netBefore = globalNetCalls;

  const { createBackendClient, createUnavailableBackendApi } = await load('/src/infrastructure/api/backendClient.js');
  const { createMockBackendApi, MOCK_BACKEND_SCENARIOS } = await load('/src/infrastructure/mock/mockBackendApi.js');
  const { createDeleteGalleryImage } = await load('/src/application/usecases/deleteGalleryImage.js');
  const { createBackendServices } = await load('/src/app/createBackendServices.js');
  const { createGalleryServices } = await load('/src/app/createGalleryServices.js');
  const { createImageDeleteController, describeDeleteError, EMPTY_DELETE_STATE } = await load('/src/presentation/hooks/imageDeleteController.js');
  const { createGalleryController } = await load('/src/presentation/hooks/galleryListController.js');
  const { RealGalleryView } = await load('/src/presentation/components/gallery/RealGalleryView.jsx');
  const { ImageCard } = await load('/src/presentation/components/gallery/ImageCard.jsx');
  const { ConfirmDialog } = await load('/src/presentation/components/common/ConfirmDialog.jsx');
  const { GalleryPage } = await load('/src/presentation/pages/GalleryPage.jsx');
  const { AuthContext } = await load('/src/presentation/contexts/AuthContext.js');
  const { GalleryServicesContext } = await load('/src/presentation/contexts/GalleryServicesContext.js');
  const { mapGalleryImage } = await load('/src/infrastructure/api/galleryMapper.js');
  const { AppError, ERROR_CODE } = await load('/src/application/errors.js');
  check('nạp module/không gọi mạng', globalNetCalls === netBefore);

  const ID1 = 'b1f4c2e0-0000-4000-8000-000000000001';
  const ID2 = 'b1f4c2e0-0000-4000-8000-000000000002';
  const IDB = 'b1f4c2e0-0000-4000-8000-0000000000bb';
  const seed = () => [cdoc(ID1, 'uid-A', 2), cdoc(ID2, 'uid-A', 1), cdoc(IDB, 'uid-B', 3), ddoc('f1', 'uid-A', 0)];
  const client = (f, tokens) => createBackendClient({ baseUrl: BASE, getIdToken: tokenSource(tokens), fetchImpl: f });

  // ============ 1. backendClient.deleteImage — request đúng CONTRACT ============
  {
    const f = makeBackend(seed());
    const r = await settle(client(f).deleteImage(ID1));
    const call = f.calls[0];
    check('client/204 => trả {imageId, deleted:true}', r.value?.imageId === ID1 && r.value?.deleted === true && r.value?.isMock === false, r.error?.message);
    check('client/đúng 1 request', f.calls.length === 1);
    check('client/method DELETE', call?.init.method === 'DELETE');
    check('client/URL = BASE/images/{imageId}, không query', call?.url === `${BASE}/images/${ID1}`, call?.url);
    check('client/Authorization: Bearer <Firebase ID token>', call?.init.headers.Authorization === 'Bearer TOKEN-A');
    check('client/không gửi body, không Content-Type', call?.init.body === undefined && !('Content-Type' in call.init.headers));
    check('client/không gửi uid/ownerId/X-User-Id', !/uid|owner/i.test(call?.url) && !('X-User-Id' in call.init.headers));
    check('client/credentials omit + no-store', call?.init.credentials === 'omit' && call?.init.cache === 'no-store');
    check('client/204 thật sự xóa ở Backend giả', !f.store.has(ID1));
  }
  {
    // 204 body rỗng; 200 có body lạ vẫn coi là đã xóa (2xx), không parse JSON.
    const f = async () => res(200, 'not-json');
    const r = await settle(createBackendClient({ baseUrl: BASE, getIdToken: tokenSource(), fetchImpl: f }).deleteImage(ID1));
    check('client/2xx body không phải JSON vẫn thành công', r.value?.deleted === true, r.error?.message);
  }
  // ---- lỗi theo CONTRACT ----
  {
    const cases = [
      ['403 ảnh người khác', seed(), IDB, {}, (e) => e.code === ERROR_CODE.FORBIDDEN && e.details.httpStatus === 403 && e.details.detail === 'Forbidden'],
      ['404 không tồn tại', seed(), 'khong-ton-tai', {}, (e) => e.code === ERROR_CODE.NOT_FOUND && e.details.httpStatus === 404 && e.details.detail === 'Image not found'],
      ['400 Unsupported provider (Drive)', seed(), 'drive_f1', {}, (e) => e.code === ERROR_CODE.VALIDATION && e.details.httpStatus === 400 && e.details.detail === 'Unsupported provider'],
      ['503 Delete unavailable', seed(), ID1, { unavailable: true }, (e) => e.details.httpStatus === 503 && e.details.retryable === true && e.details.detail === 'Delete unavailable'],
      ['mạng lỗi', seed(), ID1, { networkFail: true }, (e) => e.code === ERROR_CODE.NETWORK && e.details.retryable === true],
    ];
    for (const [label, docs, id, opts, ok] of cases) {
      const f = makeBackend(docs, opts);
      const r = await settle(client(f).deleteImage(id));
      check(`client/${label} => lỗi đúng mã`, r.error && ok(r.error), r.error ? `${r.error.code} ${r.error.details?.httpStatus} ${r.error.details?.detail}` : 'không lỗi');
      check(`client/${label} => KHÔNG tự retry`, f.calls.length === 1, String(f.calls.length));
    }
    const f503 = makeBackend(seed(), { unavailable: true });
    await settle(client(f503).deleteImage(ID1));
    check('client/503 => doc vẫn còn ở Backend (xóa lại được)', f503.store.has(ID1));
  }
  // ---- 401: làm mới token đúng 1 lần ----
  {
    const f = makeBackend(seed(), { rejectToken: (t) => t === 'TOKEN-A' });
    const r = await settle(client(f, ['TOKEN-A', 'TOKEN-A2']).deleteImage(ID1));
    check('client/401 -> làm mới token -> gửi lại 1 lần -> 204', r.value?.deleted === true && f.calls.length === 2 && f.calls[1].init.headers.Authorization === 'Bearer TOKEN-A2', r.error?.message);
    const g = makeBackend(seed(), { rejectToken: () => true });
    const r2 = await settle(client(g, ['TOKEN-A']).deleteImage(ID1));
    check('client/401 token không đổi => KHÔNG gửi lại, lỗi UNAUTHENTICATED (dựa mã HTTP, không dựa detail)', r2.error?.code === ERROR_CODE.UNAUTHENTICATED && r2.error.details.httpStatus === 401 && g.calls.length === 1);
    check('client/lỗi không chứa token', !JSON.stringify({ m: r2.error?.message, d: r2.error?.details }).includes('TOKEN-'));
  }
  // ---- imageId sai: chặn TRƯỚC khi gọi mạng ----
  {
    const f = makeBackend(seed());
    for (const bad of ['', '../admin', 'a/b', 'x?y=1', 'a'.repeat(129)]) {
      const r = await settle(client(f).deleteImage(bad));
      check(`client/imageId sai "${bad.slice(0, 12)}" => lỗi, không gọi mạng`, r.error?.code === ERROR_CODE.VALIDATION);
    }
    check('client/imageId sai => 0 request', f.calls.length === 0);
    const un = await settle(createUnavailableBackendApi({ message: 'cấu hình sai', missing: ['X'] }).deleteImage(ID1));
    check('unavailable API/deleteImage => CONFIG, không MOCK', un.error?.code === ERROR_CODE.CONFIG);
  }
  // ---- hủy ----
  {
    const d = deferredFetch();
    const ac = new AbortController();
    const p = settle(createBackendClient({ baseUrl: BASE, getIdToken: tokenSource(), fetchImpl: d }).deleteImage(ID1, { signal: ac.signal }));
    await until(() => d.calls.length === 1, 'deferred delete');
    ac.abort();
    const r = await p;
    check('client/abort => CANCELLED', r.error?.code === ERROR_CODE.CANCELLED, r.error?.code);
  }

  // ============ 2. Use case + composition ============
  {
    let seen = null;
    const uc = createDeleteGalleryImage({ backendApi: { deleteImage: async (id, o) => { seen = { id, o }; return { imageId: id, deleted: true }; } } });
    const ac = new AbortController();
    const r = await settle(uc({ imageId: ID1, signal: ac.signal }));
    check('use case/gọi backendApi.deleteImage với imageId + signal', r.value?.imageId === ID1 && seen?.id === ID1 && seen?.o.signal === ac.signal);
    seen = null;
    const r2 = await settle(uc({}));
    check('use case/thiếu imageId => VALIDATION, không gọi API', r2.error?.code === ERROR_CODE.VALIDATION && seen === null);
    const r3 = await settle((async () => createDeleteGalleryImage({ backendApi: {} }))());
    check('use case/backendApi thiếu deleteImage => TypeError sớm', r3.error instanceof TypeError);
    const backend = createBackendServices({ config: { mode: 'real', baseUrl: BASE, configError: null }, getIdToken: tokenSource(), fetchImpl: makeBackend(seed()) });
    check('createBackendServices/có useCase deleteGalleryImage', typeof backend.useCases.deleteGalleryImage === 'function');
    check('createBackendServices/vẫn giữ confirm/list/get', ['confirmCloudinaryUpload', 'listGalleryImages', 'getGalleryImage'].every((k) => typeof backend.useCases[k] === 'function'));
  }
  {
    const fakeAuth = { mode: 'firebase', useCases: { getIdToken: tokenSource() } };
    const GOOD = { VITE_GALLERY_MODE: 'real', VITE_BACKEND_MODE: 'real', VITE_API_BASE_URL: BASE };
    const f = makeBackend(seed());
    const real = createGalleryServices({ env: GOOD, isDev: true, authServices: fakeAuth, fetchImpl: f });
    check('GalleryServices REAL/có deleteImage', real.mode === 'real' && typeof real.deleteImage === 'function');
    const r = await settle(real.deleteImage({ imageId: ID2 }));
    check('GalleryServices REAL/deleteImage gửi DELETE tới Backend', r.value?.imageId === ID2 && f.deletes().length === 1 && !f.store.has(ID2), r.error?.message);
    const mock = createGalleryServices({ env: {}, isDev: true, authServices: fakeAuth, fetchImpl: f });
    check('GalleryServices MOCK/deleteImage = null (không request)', mock.mode === 'mock' && mock.deleteImage === null);
    const inv = createGalleryServices({ env: { VITE_GALLERY_MODE: 'real' }, isDev: true, authServices: fakeAuth, fetchImpl: f });
    check('GalleryServices invalid/deleteImage = null, không fallback MOCK', inv.mode === 'invalid' && inv.deleteImage === null);
  }

  // ============ 3. MOCK Backend ============
  {
    const items = seed();
    const api = createMockBackendApi({ latencyMs: 0, ownerId: 'uid-A', galleryItems: items });
    const r = await settle(api.deleteImage(ID1));
    check('mock/xóa thành công (isMock)', r.value?.deleted === true && r.value.isMock === true);
    const page = await api.listImages({ limit: 20 });
    check('mock/ảnh đã xóa biến mất khỏi GET /images', !page.items.some((i) => i.imageId === ID1) && page.items.some((i) => i.imageId === ID2));
    check('mock/xóa lại => 404', (await settle(api.deleteImage(ID1))).error?.details.httpStatus === 404);
    check('mock/GET ảnh đã xóa => 404', (await settle(api.getImage(ID1))).error?.details.httpStatus === 404);
    check('mock/ảnh người khác => 403', (await settle(api.deleteImage(IDB))).error?.details.httpStatus === 403);
    check('mock/ảnh Drive => 400 Unsupported provider', (await settle(api.deleteImage('drive_f1'))).error?.details.detail === 'Unsupported provider');
    const api503 = createMockBackendApi({ latencyMs: 0, ownerId: 'uid-A', galleryItems: seed(), getScenario: () => MOCK_BACKEND_SCENARIOS.DELETE_UNAVAILABLE });
    const e = await settle(api503.deleteImage(ID1));
    check('mock/kịch bản delete-unavailable => 503, ảnh giữ nguyên', e.error?.details.httpStatus === 503 && !api503.debug.isDeleted(ID1));
    check('mock/không đụng mảng galleryItems truyền vào', items.length === 4);
  }

  // ============ 4. describeDeleteError — bảng lỗi CONTRACT ============
  {
    const err = (code, httpStatus, detail, kind) => new AppError(code, 'm', { httpStatus, detail, kind });
    const d404 = describeDeleteError(err(ERROR_CODE.NOT_FOUND, 404, 'Image not found'));
    check('map/404 => gỡ khỏi lưới', d404.outcome === 'removed');
    const d503 = describeDeleteError(err(ERROR_CODE.UNKNOWN, 503, 'Delete unavailable', 'SERVER_ERROR'));
    check('map/503 => lỗi, retryable, "thử xóa lại", ảnh giữ nguyên', d503.outcome === 'error' && d503.retryable && /thử xóa lại/i.test(d503.message) && /giữ nguyên/.test(d503.message));
    const d401 = describeDeleteError(err(ERROR_CODE.UNAUTHENTICATED, 401, 'Firebase Bearer token không hợp lệ'));
    check('map/401 (detail bất kỳ) => yêu cầu đăng nhập lại', d401.outcome === 'error' && /đăng nhập lại/.test(d401.message));
    check('map/403 => không có quyền', /không có quyền/.test(describeDeleteError(err(ERROR_CODE.FORBIDDEN, 403, 'Forbidden')).message));
    check('map/400 Unsupported provider => thông báo riêng', /Unsupported provider/.test(describeDeleteError(err(ERROR_CODE.VALIDATION, 400, 'Unsupported provider')).message));
    check('map/400 khác => kèm detail', /abc/.test(describeDeleteError(err(ERROR_CODE.VALIDATION, 400, 'abc')).message));
    check('map/mạng => retryable, nói rõ chưa chắc đã xóa', (() => { const x = describeDeleteError(new AppError(ERROR_CODE.NETWORK, 'm', { kind: 'NETWORK' })); return x.retryable && /chưa rõ/.test(x.message); })());
    check('map/429 => retryable', describeDeleteError(err(ERROR_CODE.QUOTA_EXCEEDED, 429)).retryable === true);
    check('map/CANCELLED => bỏ qua', describeDeleteError(new AppError(ERROR_CODE.CANCELLED, 'x')).outcome === 'ignored');
    check('map/token không lấy được => đăng nhập lại', /đăng nhập lại/.test(describeDeleteError(new AppError(ERROR_CODE.UNAUTHENTICATED, 'x', { kind: 'TOKEN_UNAVAILABLE' })).message));
  }

  // ============ 5. imageDeleteController — xác nhận, single-flight, kết quả ============
  const makeCtl = (impl) => {
    const removed = [];
    const calls = [];
    const ctl = createImageDeleteController({ deleteImage: (args) => { calls.push(args); return impl(args, calls.length); }, onRemoved: (id) => removed.push(id) });
    const unsub = ctl.subscribe(() => {});
    return { ctl, removed, calls, unsub };
  };
  {
    const { ctl, calls, removed } = makeCtl(async () => ({}));
    check('ctl/trạng thái đầu rỗng', ctl.getSnapshot() === EMPTY_DELETE_STATE);
    check('ctl/requestDelete mở hộp thoại, CHƯA gọi API', ctl.requestDelete({ imageId: ID1, name: 'a.png' }) && ctl.getSnapshot().confirm?.imageId === ID1 && calls.length === 0);
    check('ctl/cancel đóng hộp thoại, không gọi API', ctl.cancel() && ctl.getSnapshot().confirm === null && calls.length === 0 && removed.length === 0);
    check('ctl/confirmDelete khi không có hộp thoại => bỏ qua', (await ctl.confirmDelete()) === false && calls.length === 0);
    check('ctl/requestDelete imageId rỗng => bỏ qua', ctl.requestDelete({ imageId: '' }) === false);
  }
  {
    let release;
    const { ctl, calls, removed } = makeCtl(() => new Promise((r) => { release = r; }));
    ctl.requestDelete({ imageId: ID1, name: 'a.png' });
    const p1 = ctl.confirmDelete();
    const s = ctl.getSnapshot();
    check('ctl/đang xóa: deletingIds có imageId NGAY (đồng bộ), hộp thoại vẫn mở', s.deletingIds.includes(ID1) && s.confirm?.imageId === ID1);
    const p2 = ctl.confirmDelete();
    const p3 = ctl.confirmDelete();
    check('ctl/bấm xác nhận nhiều lần => chỉ 1 request', calls.length === 1);
    check('ctl/đang xóa: không hủy được hộp thoại', ctl.cancel() === false && ctl.getSnapshot().confirm !== null);
    check('ctl/đang xóa: không mở lại hộp thoại cho ảnh đó/ảnh khác', ctl.requestDelete({ imageId: ID1 }) === false && ctl.requestDelete({ imageId: ID2 }) === false);
    release({});
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    const s2 = ctl.getSnapshot();
    check('ctl/204 => onRemoved đúng 1 lần, hộp thoại đóng, hết loading', r1 === true && r2 === false && r3 === false && removed.join() === ID1 && s2.confirm === null && s2.deletingIds.length === 0);
    check('ctl/204 => thông báo thành công có tên ảnh', s2.notice?.kind === 'success' && /a\.png/.test(s2.notice.message));
    ctl.dismissNotice();
    check('ctl/dismissNotice', ctl.getSnapshot().notice === null);
  }
  {
    const nf = () => Promise.reject(new AppError(ERROR_CODE.NOT_FOUND, 'x', { httpStatus: 404, detail: 'Image not found' }));
    const { ctl, removed } = makeCtl(nf);
    ctl.requestDelete({ imageId: ID1, name: 'a.png' });
    await ctl.confirmDelete();
    check('ctl/404 => vẫn gỡ khỏi lưới + thông báo info, không lỗi trên thẻ', removed.join() === ID1 && ctl.getSnapshot().notice?.kind === 'info' && !(ID1 in ctl.getSnapshot().errors));
  }
  {
    // 503 lần 1 -> lỗi trên thẻ, giữ ảnh; người dùng thử lại -> 204.
    const { ctl, removed, calls } = makeCtl((_, n) => (n === 1 ? Promise.reject(new AppError(ERROR_CODE.UNKNOWN, 'x', { httpStatus: 503, detail: 'Delete unavailable', retryable: true })) : Promise.resolve({})));
    ctl.requestDelete({ imageId: ID1, name: 'a.png' });
    await ctl.confirmDelete();
    const s = ctl.getSnapshot();
    check('ctl/503 => KHÔNG gỡ ảnh, hộp thoại đóng, lỗi retryable trên thẻ', removed.length === 0 && s.confirm === null && s.errors[ID1]?.retryable === true && /thử xóa lại/i.test(s.errors[ID1].message));
    check('ctl/503 => không tự retry', calls.length === 1);
    ctl.requestDelete({ imageId: ID1, name: 'a.png' });
    const p = ctl.confirmDelete();
    check('ctl/thử lại => lỗi cũ được xóa ngay khi bắt đầu', !(ID1 in ctl.getSnapshot().errors));
    await p;
    check('ctl/thử lại thành công => gỡ ảnh', removed.join() === ID1 && calls.length === 2);
  }
  for (const [label, error, re] of [
    ['403', new AppError(ERROR_CODE.FORBIDDEN, 'x', { httpStatus: 403, detail: 'Forbidden' }), /không có quyền/],
    ['401', new AppError(ERROR_CODE.UNAUTHENTICATED, 'x', { httpStatus: 401 }), /đăng nhập lại/],
    ['400 provider', new AppError(ERROR_CODE.VALIDATION, 'x', { httpStatus: 400, detail: 'Unsupported provider' }), /Unsupported provider/],
  ]) {
    const { ctl, removed } = makeCtl(() => Promise.reject(error));
    ctl.requestDelete({ imageId: ID1 });
    await ctl.confirmDelete();
    const e = ctl.getSnapshot().errors[ID1];
    check(`ctl/${label} => giữ ảnh, lỗi đúng thông điệp, không retryable`, removed.length === 0 && re.test(e?.message ?? '') && e.retryable === false, e?.message);
  }
  {
    // Dừng (unmount / đổi user) khi đang xóa: abort, kết quả muộn bị bỏ qua.
    let seenSignal; let release;
    const { ctl, removed, unsub } = makeCtl(({ signal }) => { seenSignal = signal; return new Promise((r) => { release = r; }); });
    ctl.requestDelete({ imageId: ID1 });
    const p = ctl.confirmDelete();
    unsub();
    check('ctl/unmount => abort request', seenSignal?.aborted === true);
    release({});
    check('ctl/unmount => response muộn không gỡ ảnh, không ghi state', (await p) === false && removed.length === 0 && ctl.getSnapshot() === EMPTY_DELETE_STATE);
  }
  {
    const r = await settle((async () => createImageDeleteController({ deleteImage: null, onRemoved: () => {} }))());
    check('ctl/thiếu deleteImage => TypeError', r.error instanceof TypeError);
  }

  // ============ 6. galleryListController.removeItem — cập nhật lưới không reload ============
  {
    const fakeAuth = { mode: 'firebase', useCases: { getIdToken: tokenSource() } };
    const GOOD = { VITE_GALLERY_MODE: 'real', VITE_BACKEND_MODE: 'real', VITE_API_BASE_URL: BASE };
    const f = makeBackend(seed());
    const services = createGalleryServices({ env: GOOD, isDev: true, authServices: fakeAuth, fetchImpl: f });
    const list = createGalleryController({ ownerId: 'uid-A', listPage: services.listPage, pageSize: 20 });
    const unsub = list.subscribe(() => {});
    await until(() => list.getSnapshot().status === 'ready', 'gallery ready');
    const getsBefore = f.gets().length;
    check('e2e/lưới ban đầu có 3 ảnh của uid-A', list.getSnapshot().items.length === 3);
    const del = createImageDeleteController({ deleteImage: services.deleteImage, onRemoved: list.removeItem });
    const unsubDel = del.subscribe(() => {});
    del.requestDelete({ imageId: ID1, name: 'x' });
    await del.confirmDelete();
    const ids = list.getSnapshot().items.map((i) => i.imageId);
    check('e2e/204 => ảnh biến mất khỏi lưới', !ids.includes(ID1) && ids.length === 2, ids.join());
    check('e2e/không reload trang (0 GET thêm), đúng 1 DELETE', f.gets().length === getsBefore && f.deletes().length === 1);
    check('e2e/Backend giả đã xóa doc', !f.store.has(ID1));
    check('e2e/removeItem id không có => false', list.removeItem('khong-co') === false);
    list.reload();
    await until(() => list.getSnapshot().status === 'ready', 'reload ready');
    check('e2e/reload sau xóa vẫn không có ảnh đã xóa', !list.getSnapshot().items.some((i) => i.imageId === ID1));
    unsubDel(); unsub();
  }
  {
    // Response reload đang bay (lấy trước lúc xóa) chứa ảnh đã xóa => bị lọc, ảnh không "sống lại".
    const pages = [];
    const listPage = () => new Promise((r) => pages.push(r));
    const list = createGalleryController({ ownerId: 'uid-A', listPage, pageSize: 20 });
    const unsub = list.subscribe(() => {});
    await until(() => pages.length === 1, 'first page');
    const item = (id) => mapGalleryImage(cdoc(id, 'uid-A', 1));
    pages[0]({ items: [item(ID1), item(ID2)], nextCursor: null, hasMore: false });
    await until(() => list.getSnapshot().status === 'ready', 'ready');
    list.reload();
    await until(() => pages.length === 2, 'reload page');
    list.removeItem(ID1);
    pages[1]({ items: [item(ID1), item(ID2)], nextCursor: null, hasMore: false });
    await until(() => list.getSnapshot().status === 'ready', 'ready 2');
    check('list/response muộn chứa ảnh đã xóa => bị lọc', list.getSnapshot().items.map((i) => i.imageId).join() === ID2);
    unsub();
  }
  {
    // Xóa hết ảnh đã tải mà Backend còn trang sau => tự tải trang tiếp (không hiện nhầm "Chưa có ảnh").
    const calls = [];
    const item = (id) => mapGalleryImage(cdoc(id, 'uid-A', 1));
    const listPage = async ({ cursor }) => { calls.push(cursor); return cursor ? { items: [item(ID2)], nextCursor: null, hasMore: false } : { items: [item(ID1)], nextCursor: 'c1', hasMore: true }; };
    const list = createGalleryController({ ownerId: 'uid-A', listPage, pageSize: 1 });
    const unsub = list.subscribe(() => {});
    await until(() => list.getSnapshot().status === 'ready', 'ready');
    list.removeItem(ID1);
    await until(() => list.getSnapshot().items.length === 1, 'auto load more');
    check('list/xóa ảnh cuối cùng đã tải + còn trang => tự tải tiếp bằng cursor cũ', calls.join('|') === '|c1' && list.getSnapshot().items[0]?.imageId === ID2, calls.join('|'));
    unsub();
  }

  // ============ 7. Giao diện (SSR) ============
  const strip = (html) => html.replace(/<!--.*?-->/g, '').replace(/&quot;/g, '"');
  const items = [mapGalleryImage(cdoc(ID1, 'uid-A', 2)), mapGalleryImage(cdoc(ID2, 'uid-A', 1))];
  const listState = { status: 'ready', items, hasMore: false, loadingMore: false, error: null, loadMoreError: null };
  const deletion = (over = {}) => ({ ...EMPTY_DELETE_STATE, enabled: true, requestDelete() {}, cancel() {}, confirmDelete() {}, dismissNotice() {}, ...over });
  const view = (del) => strip(renderToString(h(Router.MemoryRouter, null, h(RealGalleryView, { list: listState, onReload() {}, onLoadMore() {}, deletion: del }))));
  {
    const html = view(deletion());
    check('UI/mỗi thẻ có nút Xóa', (html.match(/>Xóa<\/button>/g) || []).length === 2, html.slice(0, 200));
    check('UI/nút Xóa có aria-label kèm tên ảnh', html.includes(`aria-label="Xóa ảnh ${ID1}.png"`));
    check('UI/chưa bấm => không có hộp thoại', !html.includes('alertdialog'));
  }
  {
    const html = view(deletion({ confirm: { imageId: ID1, name: `${ID1}.png` } }));
    check('UI/hộp thoại xác nhận: role alertdialog + aria-modal', html.includes('role="alertdialog"') && html.includes('aria-modal="true"'));
    check('UI/hộp thoại nêu tên ảnh + cảnh báo không hoàn tác', html.includes(`${ID1}.png`) && /Không thể hoàn tác/.test(html));
    check('UI/hộp thoại có Hủy + Xóa ảnh, chưa bị vô hiệu hóa', />Hủy<\/button>/.test(html) && />Xóa ảnh<\/button>/.test(html) && !/alertdialog[\s\S]*disabled=""/.test(html));
  }
  {
    const html = view(deletion({ confirm: { imageId: ID1, name: 'a.png' }, deletingIds: [ID1] }));
    const dialog = html.slice(html.indexOf('role="alertdialog"'));
    check('UI/đang xóa: hộp thoại hiện "Đang xóa…" + aria-busy', dialog.includes('Đang xóa…') && dialog.includes('aria-busy="true"'));
    check('UI/đang xóa: cả 2 nút hộp thoại bị vô hiệu hóa', (dialog.match(/disabled=""/g) || []).length === 2);
    const cardHtml = html.slice(0, html.indexOf('confirm-dialog__backdrop'));
    const cardBtn = (cardHtml.match(/<button[^>]*>[^<]*<\/button>/g) || []).find((b) => b.includes(`aria-label="Đang xóa ảnh ${ID1}.png"`)) ?? '';
    check('UI/đang xóa: nút trên thẻ bị vô hiệu hóa + aria-busy + "Đang xóa…"', cardBtn.includes('disabled=""') && cardBtn.includes('aria-busy="true"') && cardBtn.includes('>Đang xóa…</button>'), cardBtn);
    check('UI/đang xóa: thẻ khác vẫn bấm được', (html.match(/>Xóa<\/button>/g) || []).length === 1);
  }
  {
    const html = view(deletion({ errors: { [ID1]: { message: 'Chưa xóa được: dịch vụ xóa tạm thời không khả dụng (HTTP 503). Hãy thử xóa lại.', retryable: true } } }));
    check('UI/lỗi 503 hiện trên thẻ (role alert) + nút "Thử xóa lại"', html.includes('role="alert"') && html.includes('HTTP 503') && />Thử xóa lại<\/button>/.test(html));
    check('UI/lỗi vẫn giữ ảnh trong lưới', html.includes(`${ID1}.png`));
  }
  {
    const html = view(deletion({ notice: { kind: 'success', message: 'Đã xóa ảnh “a.png”.' } }));
    check('UI/thông báo thành công role=status', html.includes('role="status"') && html.includes('Đã xóa ảnh “a.png”.'));
  }
  {
    const none = view(null);
    const disabled = view({ ...deletion(), enabled: false });
    check('UI/không có deletion => không có nút Xóa (giữ nguyên giao diện cũ)', !/>Xóa<\/button>/.test(none) && !/>Xóa<\/button>/.test(disabled));
    const card = strip(renderToString(h(ImageCard, { image: items[0] })));
    check('UI/ImageCard không có onDelete => không có nút Xóa', !/Xóa/.test(card));
    const closed = strip(renderToString(h(ConfirmDialog, { open: false, title: 't', message: 'm' })));
    check('UI/ConfirmDialog đóng => không render gì', closed === '');
    const empty = strip(renderToString(h(Router.MemoryRouter, null, h(RealGalleryView, { list: { ...listState, items: [], hasMore: true }, onReload() {}, onLoadMore() {}, deletion: deletion() }))));
    check('UI/lưới rỗng nhưng còn trang => KHÔNG hiện "Chưa có ảnh nào"', !empty.includes('Chưa có ảnh nào') && empty.includes('Tải thêm'));
  }
  {
    // GalleryPage MOCK (mặc định) không có nút Xóa và không gọi mạng.
    const baseAuth = { user: { uid: 'mock-uid-001', displayName: 'M', email: 'm@x.test' }, initializing: false, isMock: true, mode: 'mock', configError: null, authError: null, login: async () => {}, logout: async () => {}, getIdToken: async () => 'x' };
    const mockServices = createGalleryServices({ env: {}, isDev: true, authServices: { mode: 'mock', useCases: {} } });
    const html = strip(renderToString(h(Router.MemoryRouter, { initialEntries: ['/gallery'] }, h(AuthContext.Provider, { value: baseAuth }, h(GalleryServicesContext.Provider, { value: mockServices }, h(GalleryPage))))));
    check('UI/GalleryPage MOCK => không có nút Xóa', html.includes('Thư viện ảnh') && !/>Xóa<\/button>/.test(html));
  }

  check('mạng thật/0 lần gọi fetch/XHR toàn cục', globalNetCalls === netBefore, String(globalNetCalls));
  check('console không bị ghi token hay header Authorization', logged.every((l) => !/TOKEN-|Bearer/.test(l)), logged.join(' | ').slice(0, 120));
} finally {
  await server.close();
}

out(`PASSED: ${passed}`);
out(`FAILED: ${failures.length}`);
failures.forEach((f) => out('  ✗ ' + f));
process.exit(failures.length ? 1 : 0);
