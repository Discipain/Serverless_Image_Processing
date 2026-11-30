// Regression test — luồng MOCK Upload -> Gallery -> Chi tiết -> Dashboard -> Xóa dùng CHUNG một kho dữ liệu.
// Lỗi gốc (có từ baseline 4803e41): Upload MOCK ghi kết quả confirm vào Map riêng của mockBackendApi, còn Gallery/Dashboard MOCK
// đọc mảng tĩnh MOCK_IMAGES => ảnh vừa tải lên không bao giờ xuất hiện.
// KHÔNG gọi mạng (fetch/XHR bị bẫy). Dùng (từ thư mục gốc dự án): EMPTY_ENV_DIR=<thư mục rỗng> node tests/smoke/upload-gallery-sync-smoke.mjs .
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveObjectURL } from 'node:buffer';

// Object URL còn sống <=> resolveObjectURL trả về Blob (Node). Đã revoke => undefined.
const alive = (url) => typeof url === 'string' && resolveObjectURL(url) !== undefined;

const root = path.resolve(process.argv[2]);
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const settle = async (p) => { try { return { value: await p }; } catch (error) { return { error }; } };

let netCalls = 0;
globalThis.fetch = () => { netCalls += 1; throw new Error('KHÔNG được gọi fetch'); };
globalThis.XMLHttpRequest = class { constructor() { netCalls += 1; throw new Error('KHÔNG được dùng XMLHttpRequest'); } };

const webp = (n) => new Blob([new Uint8Array(n)], { type: 'image/webp' });
const file = (name = 'anh-bien.jpg') => ({ name, type: 'image/jpeg', size: 2_000_000 });
const processor = {
  async process() {
    return { blobs: { thumbnail: webp(1000), medium: webp(20000), webp: webp(300000) }, width: 4000, height: 3000, processingMs: 321 };
  },
};
const ids = () => { let n = 0; return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '9')}`; };

const server = await createServer({
  root, envDir: process.env.EMPTY_ENV_DIR, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const load = (p) => server.ssrLoadModule(p);
  const { createUploadServices, UPLOAD_MOCK_SCENARIOS: SC } = await load('/src/app/createUploadServices.js');
  const { createMockImageStore } = await load('/src/infrastructure/mock/mockImageStore.js');
  const { MOCK_IMAGES, MOCK_USER } = await load('/src/infrastructure/mock/mockImages.js');
  const svc = await load('/src/services/mock/mockImageService.js');
  const { computeDashboardMetrics } = await load('/src/presentation/utils/dashboardMetrics.js');
  const { toCardModel } = await load('/src/presentation/components/gallery/galleryCardModel.js');
  const { ERROR_CODE } = await load('/src/application/errors.js');

  // ---------- 1. Upload thành công => ảnh có trong Gallery của ĐÚNG chủ sở hữu ----------
  {
    const store = createMockImageStore({ seed: MOCK_IMAGES });
    let owner = 'uid-A';
    const services = createUploadServices({ imageProcessor: processor, generateId: ids(), latencyMs: 0, mockImageStore: store, getOwnerId: () => owner });
    const before = await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 });
    check('trước upload: uid-A chưa có ảnh nào', before.items.length === 0);

    const outcome = await services.uploadImage({ file: file('anh-bien.jpg') });
    const { imageId } = outcome;
    check('upload MOCK hoàn tất (DONE)', outcome.confirm?.status === 'DONE');

    const after = await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 });
    check('Gallery: ảnh vừa upload xuất hiện, đứng đầu (mới nhất trước)', after.items.length === 1 && after.items[0].imageId === imageId, JSON.stringify(after.items.map((i) => i.imageId)));
    const doc = after.items[0];
    check('Gallery: dữ liệu lấy từ kết quả upload thật (tên, dung lượng gốc, dung lượng full WebP, kích thước, thời gian nén)',
      doc.originalPath.endsWith('/anh-bien.jpg') && doc.originalSize === 2_000_000 && doc.processedSize === 300000 && doc.width === 4000 && doc.height === 3000 && doc.processingMs === 321);
    check('Gallery: ảnh là DONE, đánh dấu tải lên trong phiên', doc.status === 'DONE' && doc.uploadedInSession === true);
    const card = toCardModel(doc);
    check('Gallery card: là MOCK, tên đúng, có % tiết kiệm', card.isMock === true && card.name === 'anh-bien.jpg' && card.savedText === '85%', JSON.stringify(card));
    const urls = doc.localUrls ?? {};
    check('ảnh thật: kho tạo object URL (blob:) cho 3 biến thể đã nén, đang sống', ['thumbnail', 'medium', 'webp'].every((k) => urls[k]?.startsWith('blob:') && alive(urls[k])), JSON.stringify(urls));
    check('ảnh thật: object URL trỏ đúng blob đã nén (đúng dung lượng)', resolveObjectURL(urls.thumbnail)?.size === 1000 && resolveObjectURL(urls.webp)?.size === 300000);
    check('ảnh thật: card dùng thumbnail cục bộ (blob:), không dùng URL Cloudinary giả', card.previewUrl === urls.thumbnail);
    check('doc không giữ Blob thô (chỉ object URL)', !('previewBlobs' in doc));
    const seedCard = toCardModel(MOCK_IMAGES.find((i) => i.ownerId === MOCK_USER.uid));
    check('ảnh mẫu MOCK vẫn không có ảnh xem trước (ô MOCK như cũ)', seedCard.previewUrl === null);

    check('cách ly chủ sở hữu: uid-B không thấy ảnh của uid-A', (await svc.listImages({ ownerId: 'uid-B', store, delayMs: 0 })).items.length === 0);
    check('kho seed MOCK vẫn còn cho tài khoản MOCK', (await svc.listImages({ ownerId: MOCK_USER.uid, store, delayMs: 0 })).items.length > 0);

    // ---------- 2. Chi tiết ảnh ----------
    const detail = await svc.getImage({ ownerId: 'uid-A', imageId, store, delayMs: 0 });
    check('Chi tiết: tìm thấy đúng ảnh vừa upload', detail.imageId === imageId);
    const foreign = await settle(svc.getImage({ ownerId: 'uid-B', imageId, store, delayMs: 0 }));
    check('Chi tiết: chủ khác => NOT_FOUND (không lộ ảnh)', foreign.error?.code === ERROR_CODE.NOT_FOUND);

    // ---------- 3. Dashboard tính từ CÙNG nguồn ----------
    const m = computeDashboardMetrics(after.items, false);
    check('Dashboard: đếm 1 ảnh, dung lượng gốc/sau nén từ ảnh vừa upload', m.count === 1 && m.originalTotal === 2_000_000 && m.processedTotal === 300000 && m.savedPercent === 85);

    // ---------- 4. Xóa => Gallery + Dashboard cập nhật ----------
    const seeded = MOCK_IMAGES.find((i) => i.ownerId === MOCK_USER.uid);
    const seedDel = await settle(svc.deleteImage({ ownerId: MOCK_USER.uid, imageId: seeded.imageId, store, delayMs: 0 }));
    check('Xóa: ảnh seed MOCK KHÔNG xóa được (giữ hành vi cũ)', seedDel.error?.code === ERROR_CODE.FORBIDDEN);
    const foreignDel = await settle(svc.deleteImage({ ownerId: 'uid-B', imageId, store, delayMs: 0 }));
    check('Xóa: chủ khác => NOT_FOUND, ảnh vẫn còn', foreignDel.error?.code === ERROR_CODE.NOT_FOUND && (await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 })).items.length === 1);
    await svc.deleteImage({ ownerId: 'uid-A', imageId, store, delayMs: 0 });
    const gone = await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 });
    check('Xóa: ảnh biến mất khỏi Gallery', gone.items.length === 0);
    check('Xóa: Dashboard về 0 ảnh', computeDashboardMetrics(gone.items).count === 0);
    check('Xóa: object URL của cả 3 biến thể đã được giải phóng', ['thumbnail', 'medium', 'webp'].every((k) => !alive(urls[k])));
    const again = await settle(svc.deleteImage({ ownerId: 'uid-A', imageId, store, delayMs: 0 }));
    check('Xóa lại => NOT_FOUND', again.error?.code === ERROR_CODE.NOT_FOUND);

    // ---------- 5. Đổi tài khoản giữa chừng: ảnh thuộc người đang đăng nhập lúc confirm ----------
    owner = 'uid-B';
    const o2 = await services.uploadImage({ file: file('b.png') });
    check('upload của uid-B chỉ vào Gallery uid-B', (await svc.listImages({ ownerId: 'uid-B', store, delayMs: 0 })).items[0]?.imageId === o2.imageId && (await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 })).items.length === 0);

    // ---------- 5b. Dọn kho (đăng xuất): xóa ảnh tải lên + giải phóng object URL, giữ ảnh mẫu ----------
    const bUrls = store.get('uid-B', o2.imageId).localUrls;
    const seedCount = (await svc.listImages({ ownerId: MOCK_USER.uid, store, delayMs: 0 })).items.length;
    store.clearUploads();
    check('clearUploads: ảnh tải lên biến mất', (await svc.listImages({ ownerId: 'uid-B', store, delayMs: 0 })).items.length === 0);
    check('clearUploads: object URL đã giải phóng', Object.values(bUrls).every((u) => !alive(u)));
    check('clearUploads: ảnh mẫu MOCK giữ nguyên', (await svc.listImages({ ownerId: MOCK_USER.uid, store, delayMs: 0 })).items.length === seedCount && seedCount > 0);
  }

  // ---------- 6. Upload lỗi => KHÔNG ghi gì vào kho ----------
  {
    const store = createMockImageStore();
    const services = createUploadServices({ imageProcessor: processor, generateId: ids(), latencyMs: 0, mockImageStore: store, getOwnerId: () => 'uid-A' });
    services.scenario.set(SC.CONFIRM_SERVER_ERROR);
    const r = await settle(services.uploadImage({ file: file() }));
    check('confirm lỗi => upload thất bại', Boolean(r.error));
    check('confirm lỗi => Gallery không có ảnh nào (không ghi khi chưa DONE)', (await svc.listImages({ ownerId: 'uid-A', store, delayMs: 0 })).items.length === 0);
  }

  // ---------- 7. Chưa đăng nhập (không có owner) => không ghi ----------
  {
    const store = createMockImageStore();
    const services = createUploadServices({ imageProcessor: processor, generateId: ids(), latencyMs: 0, mockImageStore: store, getOwnerId: () => null });
    await services.uploadImage({ file: file() });
    check('không có owner => không ghi vào kho', store.size() === 0);
  }

  // ---------- 8. Kịch bản MOCK của Gallery giữ nguyên ----------
  {
    const store = createMockImageStore({ seed: MOCK_IMAGES });
    check('?mock=empty => rỗng', (await svc.listImages({ ownerId: MOCK_USER.uid, scenario: 'empty', store, delayMs: 0 })).items.length === 0);
    check('?mock=error => lỗi', Boolean((await settle(svc.listImages({ ownerId: MOCK_USER.uid, scenario: 'error', store, delayMs: 0 }))).error));
  }

  // ---------- 9. Nối dây trong ứng dụng: MỘT kho dùng chung cho Upload, Gallery, Dashboard, Chi tiết ----------
  {
    const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
    const main = read('src/main.jsx');
    check('main.jsx: Upload MOCK dùng sessionMockImageStore + getOwnerId từ phiên đăng nhập', /createMockUploadServices\(\{[^}]*mockImageStore:\s*sessionMockImageStore[^}]*getOwnerId/.test(main) && /observeAuthState\(/.test(main));
    check('main.jsx: đăng xuất => dọn kho (clearUploads)', /sessionMockImageStore\.clearUploads\(\)/.test(main));
    for (const f of ['src/presentation/hooks/useImageList.js', 'src/presentation/pages/ImageDetailPage.jsx']) {
      check(`${f}: đọc qua mockImageService (không đọc thẳng MOCK_IMAGES)`, /services\/mock\/mockImageService/.test(read(f)) && !/MOCK_IMAGES/.test(read(f)));
    }
    for (const f of ['src/presentation/pages/GalleryPage.jsx', 'src/presentation/pages/DashboardPage.jsx', 'src/presentation/pages/ImageDetailPage.jsx']) {
      check(`${f}: MOCK dùng useImageList (cùng nguồn)`, /useImageList/.test(read(f)));
    }
    check('mockImageService: không còn đọc thẳng mảng tĩnh MOCK_IMAGES', !/MOCK_IMAGES\.filter/.test(read('src/services/mock/mockImageService.js')));
  }

  // ---------- 10. Giao diện (SSR): thẻ ảnh MOCK tải lên hiện ảnh THẬT (blob:), REAL không bao giờ nhận blob: ----------
  {
    const nativeImport = (spec) => import(pathToFileURL(path.join(root, 'node_modules', spec)).href);
    const reactMod = await nativeImport('react/index.js'); const React = reactMod.default ?? reactMod;
    const domServer = await nativeImport('react-dom/server.node.js');
    const renderToString = (domServer.default ?? domServer).renderToString ?? domServer.renderToString;
    const Router = await nativeImport('react-router/dist/production/index.js');
    const { ImageCard } = await load('/src/presentation/components/gallery/ImageCard.jsx');
    const { mapGalleryImage } = await load('/src/infrastructure/api/galleryMapper.js');
    const card = (image) => renderToString(React.createElement(Router.MemoryRouter, null, React.createElement(ImageCard, { image }))).replace(/<!--.*?-->/g, '');

    const store = createMockImageStore();
    const services = createUploadServices({ imageProcessor: processor, generateId: ids(), latencyMs: 0, mockImageStore: store, getOwnerId: () => 'uid-A' });
    const { imageId } = await services.uploadImage({ file: file('that.jpg') });
    const doc = store.get('uid-A', imageId);
    const html = card(doc);
    check('UI/Gallery card MOCK tải lên: <img src="blob:…"> của thumbnail đã nén', html.includes(`src="${doc.localUrls.thumbnail}"`), html.slice(0, 300));
    check('UI/Gallery card MOCK tải lên: srcset có medium cục bộ, không có bản full', html.includes(`${doc.localUrls.medium} 800w`) && !html.includes(doc.localUrls.webp));
    check('UI/Gallery card MOCK tải lên: vẫn có nhãn MOCK nhỏ', html.includes('image-card__mock-tag') && html.includes('>MOCK<'));
    const seedHtml = card(MOCK_IMAGES[0]);
    check('UI/ảnh mẫu MOCK (không có blob): giữ ô MOCK, không <img>', !seedHtml.includes('<img') && seedHtml.includes('image-card__thumb-label'));

    const hostile = { imageId: 'img-x', status: 'DONE', fileName: 'x.jpg', previewUrl: doc.localUrls.thumbnail, variants: { thumbnail: doc.localUrls.thumbnail }, localUrls: { thumbnail: doc.localUrls.thumbnail } };
    const real = mapGalleryImage(hostile);
    check('REAL/mapper loại bỏ blob: và không chuyển tiếp localUrls (validation REAL không nới lỏng)', real.previewUrl === null && real.variants.thumbnail === null && !('localUrls' in real));
    check('REAL/card dữ liệu REAL không render blob:', !card(real).includes('blob:'));

    // ---------- 12. Chi tiết MOCK: render THẬT MockImageDetailBody (đi qua toDetailModel — nơi từng ném ReferenceError) ----------
    const { MockImageDetailBody, ImageDetailPage } = await load('/src/presentation/pages/ImageDetailPage.jsx');
    const { AuthContext } = await load('/src/presentation/contexts/AuthContext.js');
    const auth = { user: { uid: 'uid-A', displayName: 'A', email: 'a@x.test' }, initializing: false, isMock: false, mode: 'firebase', configError: null, authError: null, login: async () => {}, logout: async () => {}, getIdToken: async () => 'x' };
    const detail = (image, url = '/gallery/x') => renderToString(
      React.createElement(Router.MemoryRouter, { initialEntries: [url] },
        React.createElement(AuthContext.Provider, { value: auth }, React.createElement(MockImageDetailBody, { image }))),
    ).replace(/<!--.*?-->/g, '');
    const r1 = await settle((async () => detail(doc))());
    check('Detail MOCK/render không ném lỗi (không còn ReferenceError)', !r1.error, String(r1.error?.stack || '').slice(0, 200));
    const dh = r1.value ?? '';
    check('Detail MOCK/xem trước mặc định = medium từ blob đã nén', dh.includes(`src="${doc.localUrls.medium}"`), dh.slice(0, 200));
    check('Detail MOCK/đủ 3 phiên bản để chọn (thumbnail, medium, full WebP)', ['Thumbnail', 'Medium', 'Full WebP'].every((l) => dh.includes(`>${l} <`)) && (dh.match(/segmented__btn/g) || []).length === 3);
    check('Detail MOCK/"Mở ảnh" trỏ tới object URL của phiên bản đang chọn', dh.includes(`href="${doc.localUrls.medium}"`));
    check('Detail MOCK/nhãn MOCK + nút xóa cho ảnh tải lên trong phiên', dh.includes('mock-badge') && dh.includes('Xóa ảnh'));
    const seedDetail = detail(MOCK_IMAGES[0]);
    check('Detail MOCK/ảnh mẫu không có preview: thông báo rõ, không <img>, không nút xóa', seedDetail.includes('không có phiên bản xem trước nào dùng được') && !seedDetail.includes('<img') && !seedDetail.includes('Xóa ảnh'));
    const page = await settle((async () => renderToString(
      React.createElement(Router.MemoryRouter, { initialEntries: [`/gallery/${imageId}`] },
        React.createElement(AuthContext.Provider, { value: auth },
          React.createElement(Router.Routes, null, React.createElement(Router.Route, { path: '/gallery/:imageId', element: React.createElement(ImageDetailPage) })))),
    ))());
    check('Detail page MOCK (deep link / F5)/render được, đang tải từ kho (không trắng trang)', !page.error && page.value.includes('Đang tải chi tiết ảnh'), String(page.error || ''));

    // ---------- 13. Error Boundary: lỗi một trang không làm sập ứng dụng ----------
    const { ErrorBoundary } = await load('/src/presentation/components/common/ErrorBoundary.jsx');
    const boom = new ReferenceError('localPreviewUrl is not defined');
    check('ErrorBoundary/bắt lỗi render (getDerivedStateFromError)', ErrorBoundary.getDerivedStateFromError(boom).error === boom);
    const eb = new ErrorBoundary({ children: null });
    eb.state = { error: boom };
    const fallback = renderToString(eb.render()).replace(/<!--.*?-->/g, '');
    check('ErrorBoundary/hiện thông báo lỗi + nút thử lại thay vì trang trắng', fallback.includes('role="alert"') && fallback.includes('localPreviewUrl is not defined') && fallback.includes('Thử hiển thị lại'));
    const layout = fs.readFileSync(path.join(root, 'src/presentation/components/layout/AppLayout.jsx'), 'utf8');
    check('AppLayout/bọc <Outlet /> trong ErrorBoundary reset theo đường dẫn', /<ErrorBoundary key=\{pathname\}>\s*<Outlet \/>\s*<\/ErrorBoundary>/.test(layout));
    store.clearUploads();
  }

  // ---------- 14. Cổng ESLint: no-undef thực sự bắt đúng mẫu lỗi đã gặp ----------
  {
    const { spawnSync } = await import('node:child_process');
    const probe = "import { a } from './x';\nexport function f(i) { return a(i) ?? localPreviewUrl(i, 'thumbnail'); }\n";
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/eslint/bin/eslint.js'), '--stdin', '--stdin-filename', 'src/presentation/pages/__probe.jsx'], { cwd: root, input: probe, encoding: 'utf8' });
    check('ESLint/no-undef báo "localPreviewUrl is not defined"', r.status === 1 && /localPreviewUrl' is not defined\s+no-undef/.test(r.stdout), r.stdout.slice(0, 200));
  }

  // ---------- 11. Light mode: không có nguồn dark trong CSS/HTML của ứng dụng ----------
  {
    const css = fs.readFileSync(path.join(root, 'src/styles/index.css'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    check('Light/CSS không có prefers-color-scheme: dark', !/prefers-color-scheme:\s*dark/.test(css));
    check('Light/:root color-scheme: light + token nền/thẻ/chữ/viền/primary đúng', /color-scheme:\s*light;/.test(css) && /--color-bg:\s*#f8fafc/i.test(css) && /--color-surface:\s*#ffffff/i.test(css) && /--color-text:\s*#0f172a/i.test(css) && /--color-border:\s*#e2e8f0/i.test(css) && /--color-primary:\s*#2563eb/i.test(css));
    check('Light/index.html khai báo <meta name="color-scheme" content="light">', /<meta\s+name="color-scheme"\s+content="light"\s*\/?>/.test(html));
  }

  check('mạng thật: 0 lần gọi fetch/XHR', netCalls === 0, String(netCalls));
} catch (error) {
  failures.push(`LỖI KHÔNG BẮT ĐƯỢC: ${error?.stack || error}`);
} finally {
  await server.close();
}

for (const f of failures) process.stdout.write(`  ✗ ${f}\n`);
process.stdout.write(`PASSED: ${passed}\nFAILED: ${failures.length}\n`);
process.exit(failures.length ? 1 : 0);
