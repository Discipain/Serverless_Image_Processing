// Smoke test Image Editor — xử lý pixel thật, Undo/Redo, mở ảnh đã lưu, lưu bản chỉnh sửa qua pipeline signed, tải xuống.
// KHÔNG gọi mạng thật: fetch/XHR toàn cục bị CHẶN và đếm; Backend/Cloudinary là bản GIẢ (h4b4-harness) mô phỏng CONTRACT signed.
// Canvas không có trong Node: thao tác pixel kiểm trên các hàm thuần (Domain/Application) mà trình duyệt cũng dùng;
// giao diện kiểm bằng SSR (renderToString) với lớp Canvas giả.
// Dùng (từ thư mục gốc dự án): EMPTY_ENV_DIR=<thư mục rỗng> node tests/smoke/editor-smoke.mjs .
import fs from 'node:fs';
import path from 'node:path';
import { resolveObjectURL } from 'node:buffer';
import { pathToFileURL } from 'node:url';
import { CLOUD, UUID, counterIds, createFakeAuth, createFakeBackend, createFakeCloud, fakeProcessor, settle } from './h4b4-harness.mjs';

const root = path.resolve(process.argv[2]);
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const out = (s) => process.stdout.write(s + '\n');
const watchdog = setTimeout(() => { out(`PASSED: ${passed}`); out(`FAILED: ${failures.length + 1}`); out('  ✗ watchdog: test bị treo quá 120 giây'); process.exit(1); }, 120_000);
watchdog.unref();

// ---------- bẫy mạng toàn cục + ghi console ----------
let globalNetCalls = 0;
globalThis.fetch = async () => { globalNetCalls += 1; throw new Error('editor smoke: bị chặn gọi mạng thật'); };
globalThis.XMLHttpRequest = class { constructor() { globalNetCalls += 1; throw new Error('editor smoke: bị chặn XHR'); } };
const logged = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) console[m] = (...a) => { logged.push(a.map(String).join(' ')); };

// ---------- raster tiện ích ----------
const makeRaster = (w, h, fn) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set(fn(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
};
const px = (r, x, y) => Array.from(r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const uniq = (x, y) => [x * 10 + 1, y * 10 + 2, 200, 255]; // mỗi pixel khác nhau => kiểm tra vị trí chính xác
const mean = (r, c) => { let s = 0; for (let i = c; i < r.data.length; i += 4) s += r.data[i]; return s / (r.data.length / 4); };

const server = await createServer({
  root, envDir: process.env.EMPTY_ENV_DIR, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const load = (p) => server.ssrLoadModule(p);
  const R = await load('/src/domain/editor/raster.js');
  const P = await load('/src/domain/editor/pixelOps.js');
  const { createEditHistory } = await load('/src/domain/editor/editHistory.js');
  const Rules = await load('/src/domain/editor/editorRules.js');
  const { createEditorSession } = await load('/src/application/editor/createEditorSession.js');
  const { buildEditedFile } = await load('/src/application/editor/buildEditedFile.js');
  const { createLoadEditableImage } = await load('/src/application/usecases/loadEditableImage.js');
  const { createEditorServices, isOpenableImage } = await load('/src/app/createEditorServices.js');
  const { createGalleryServices } = await load('/src/app/createGalleryServices.js');
  const { createSignedUploadServices } = await load('/src/app/createSignedUploadServices.js');
  const { createUploadServices } = await load('/src/app/createUploadServices.js');
  const { createUploadFlowController } = await load('/src/presentation/hooks/uploadFlowController.js');
  const { createMockImageStore } = await load('/src/infrastructure/mock/mockImageStore.js');
  const mockService = await load('/src/services/mock/mockImageService.js');
  const { ERROR_CODE } = await load('/src/application/errors.js');
  const { MAX_SIZE_BYTES } = await load('/src/domain/constants/imageRules.js');

  // =================================================================================================
  // 1. Hình học: crop / xoay / lật / resize trên pixel thật
  // =================================================================================================
  {
    const img = makeRaster(6, 4, uniq);
    const c = R.cropRaster(img, { x: 1, y: 2, width: 3, height: 2 });
    check('crop/kích thước đúng 3×2', c.width === 3 && c.height === 2 && c.data.length === 3 * 2 * 4);
    check('crop/pixel góc trên-trái = pixel (1,2) của ảnh gốc', same(px(c, 0, 0), px(img, 1, 2)));
    check('crop/pixel góc dưới-phải = pixel (3,3) của ảnh gốc', same(px(c, 2, 1), px(img, 3, 3)));
    check('crop/không sửa ảnh gốc', img.width === 6 && same(px(img, 0, 0), uniq(0, 0)));
    const cc = R.cropRaster(img, { x: 5, y: 3, width: 99, height: 99 });
    check('crop/vùng vượt biên bị kẹp vào trong ảnh (1×1)', cc.width === 1 && cc.height === 1 && same(px(cc, 0, 0), px(img, 5, 3)));

    const rr = R.rotateRaster(img, 'right');
    check('xoay phải/đổi kích thước 6×4 -> 4×6', rr.width === 4 && rr.height === 6);
    check('xoay phải/(0,0) gốc -> (3,0) đích (góc trên-phải)', same(px(rr, 3, 0), px(img, 0, 0)));
    check('xoay phải/(5,3) gốc -> (0,5) đích', same(px(rr, 0, 5), px(img, 5, 3)));
    const rl = R.rotateRaster(img, 'left');
    check('xoay trái/(0,0) gốc -> (0,5) đích (góc dưới-trái)', rl.width === 4 && rl.height === 6 && same(px(rl, 0, 5), px(img, 0, 0)));
    check('xoay trái rồi phải = ảnh gốc', same(Array.from(R.rotateRaster(rl, 'right').data), Array.from(img.data)));
    let four = img;
    for (let i = 0; i < 4; i += 1) four = R.rotateRaster(four, 'right');
    check('xoay phải 4 lần = ảnh gốc', same(Array.from(four.data), Array.from(img.data)));

    const fh = R.flipRaster(img, 'horizontal');
    check('lật ngang/(0,1) <-> (5,1)', same(px(fh, 5, 1), px(img, 0, 1)) && same(px(fh, 0, 1), px(img, 5, 1)));
    const fv = R.flipRaster(img, 'vertical');
    check('lật dọc/(2,0) <-> (2,3)', same(px(fv, 2, 3), px(img, 2, 0)));
    check('lật 2 lần = ảnh gốc', same(Array.from(R.flipRaster(fh, 'horizontal').data), Array.from(img.data)));
    let threw = false;
    try { R.rotateRaster(img, 'up'); } catch { threw = true; }
    check('xoay/hướng lạ bị từ chối', threw);

    const big = makeRaster(40, 30, (x, y) => [x * 6, y * 8, 100, 255]);
    const rs = R.resizeRasterBilinear(big, 20, 15);
    check('resize/kích thước đúng 20×15', rs.width === 20 && rs.height === 15 && rs.data.length === 20 * 15 * 4);
    check('resize/giữ dải màu (góc trái tối hơn góc phải)', px(rs, 0, 0)[0] < px(rs, 19, 0)[0]);
    check('computeResize/khóa tỷ lệ 4000×3000, rộng 800 -> 800×600', same(Object.values(R.computeResize({ width: 4000, height: 3000 }, { width: 800, lockRatio: true, changed: 'width' })), [800, 600]));
    check('computeResize/khóa tỷ lệ, sửa cao 300 -> 400×300', same(Object.values(R.computeResize({ width: 4000, height: 3000 }, { height: 300, lockRatio: true, changed: 'height' })), [400, 300]));
    check('computeResize/không khóa: giữ nguyên số người dùng nhập', same(Object.values(R.computeResize({ width: 4000, height: 3000 }, { width: 500, height: 500, lockRatio: false })), [500, 500]));
    check('computeResize/kẹp trong [1, 16383]', same(Object.values(R.computeResize({ width: 10, height: 10 }, { width: 99999, height: 0, lockRatio: false })), [16383, 1]));

    for (const [key, ratio] of [['1:1', 1], ['4:3', 4 / 3], ['16:9', 16 / 9], ['9:16', 9 / 16]]) {
      const r = R.initialCropRect(1600, 1200, ratio);
      check(`crop tỷ lệ ${key}/đúng tỷ lệ và nằm trong ảnh`, Math.abs(r.width / r.height - ratio) < 0.01 && r.x >= 0 && r.y >= 0 && r.x + r.width <= 1600 && r.y + r.height <= 1200);
    }
    check('crop tự do/toàn ảnh', same(Object.values(R.initialCropRect(1600, 1200, null)), [0, 0, 1600, 1200]));
    const k = R.constrainCropRect({ x: 100, y: 100, width: 2000, height: 50 }, 1600, 1200, { ratio: 16 / 9, handle: 'se' });
    check('kéo góc crop/giữ tỷ lệ 16:9 và không vượt biên', Math.abs(k.width / k.height - 16 / 9) < 0.05 && k.x + k.width <= 1600 && k.y + k.height <= 1200 && k.x === 100 && k.y === 100);
    const mv = R.constrainCropRect({ x: 1500, y: -40, width: 400, height: 300 }, 1600, 1200);
    check('kéo cả khung crop/bị chặn trong ảnh', mv.x === 1200 && mv.y === 0 && mv.width === 400);
  }

  // =================================================================================================
  // 2. Điều chỉnh và bộ lọc xử lý PIXEL (không phải CSS filter)
  // =================================================================================================
  {
    const flat = (rgb) => makeRaster(4, 4, () => [...rgb, 255]);
    const run = (img, adj = {}, filter = 'original', scale = 1) => P.renderEdits(img, { adjustments: adj, filter }, { scale });
    const mid = flat([100, 120, 140]);
    const ref = Array.from(mid.data);
    check('độ sáng +50 làm sáng ảnh', px(run(mid, { brightness: 50 }), 0, 0)[0] > 100);
    check('độ sáng -50 làm tối ảnh', px(run(mid, { brightness: -50 }), 0, 0)[0] < 100);
    const grad = makeRaster(8, 1, (x) => [x * 30, x * 30, x * 30, 255]);
    const spread = (r) => px(r, 7, 0)[0] - px(r, 0, 0)[0];
    check('tương phản +50 tăng chênh lệch sáng-tối', spread(run(grad, { contrast: 50 })) > spread(grad));
    check('tương phản -50 giảm chênh lệch sáng-tối', spread(run(grad, { contrast: -50 })) < spread(grad));
    const sat = px(run(mid, { saturation: -100 }), 0, 0);
    check('bão hòa -100 => xám (R=G=B)', sat[0] === sat[1] && sat[1] === sat[2]);
    const more = px(run(mid, { saturation: 100 }), 0, 0);
    check('bão hòa +100 tăng độ chênh giữa kênh', more[2] - more[0] > 40);
    const ex = px(run(flat([60, 60, 60]), { exposure: 50 }), 0, 0)[0];
    check('phơi sáng +50 (≈ +1 stop) nhân đôi độ sáng', ex >= 118 && ex <= 122, String(ex));
    const warm = px(run(mid, { temperature: 100 }), 0, 0);
    check('nhiệt độ màu + => đỏ tăng, xanh dương giảm', warm[0] > 100 && warm[2] < 140);
    check('alpha giữ nguyên', px(run(makeRaster(2, 2, () => [10, 20, 30, 77]), { brightness: 40 }), 0, 0)[3] === 77);
    check('renderEdits không sửa raster đầu vào', same(Array.from(mid.data), ref));
    check('thông số trung tính => bản sao giống hệt', same(Array.from(run(mid).data), ref) && run(mid).data !== mid.data);

    const g = px(run(mid, {}, 'grayscale'), 0, 0);
    check('bộ lọc Đen trắng => R=G=B', g[0] === g[1] && g[1] === g[2]);
    const s = px(run(flat([100, 100, 100]), {}, 'sepia'), 0, 0);
    check('bộ lọc Sepia => R > G > B (tông nâu)', s[0] > s[1] && s[1] > s[2]);
    const results = {};
    for (const f of P.FILTERS) results[f.key] = Array.from(px(run(mid, {}, f.key), 0, 0)).join();
    check('7 bộ lọc đều cho kết quả khác nhau', new Set(Object.values(results)).size === 7, JSON.stringify(results));
    check('bộ lọc Ấm => đỏ hơn Lạnh', Number(results.warm.split(',')[0]) > Number(results.cool.split(',')[0]));
    const hc = run(grad, {}, 'highContrast');
    check('bộ lọc Tương phản cao tăng chênh lệch', spread(hc) > spread(grad));

    const checker = makeRaster(16, 16, (x, y) => ((x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const nb = (r) => Math.abs(px(r, 8, 8)[0] - px(r, 9, 8)[0]);
    check('làm mờ 3px làm mịn ô cờ (giảm chênh lệch láng giềng)', nb(run(checker, { blur: 3 })) < 60, String(nb(run(checker, { blur: 3 }))));
    check('làm mờ: ảnh xem trước thu nhỏ (scale 0.2) dùng bán kính tương ứng (0 => không đổi)', nb(run(checker, { blur: 2 }, 'original', 0.2)) === 255);
    // Hồi quy review #3: làm mờ dùng bộ đệm theo hàng/cột — vẫn đúng trên ảnh chữ nhật và giữ màu phẳng
    const rect = makeRaster(37, 19, (x, y) => ((x * 7 + y * 3) % 2 ? [240, 10, 90, 255] : [20, 200, 60, 128]));
    const blurred = run(rect, { blur: 4 });
    check('làm mờ/ảnh chữ nhật 37×19: kích thước giữ nguyên, alpha cũng được làm mịn', blurred.width === 37 && blurred.height === 19 && px(blurred, 18, 9)[3] > 128 && px(blurred, 18, 9)[3] < 255);
    const flatBlur = run(flat([50, 150, 250]), { blur: 5 });
    check('làm mờ/ảnh một màu không đổi màu', same(px(flatBlur, 2, 2), [50, 150, 250, 255]));
    const pixelOpsSrc = fs.readFileSync(path.join(root, 'src/domain/editor/pixelOps.js'), 'utf8');
    check('làm mờ/không cấp Float32Array cỡ cả ảnh', !/new Float32Array\(data\.length\)/.test(pixelOpsSrc));
    const edge = makeRaster(10, 1, (x) => (x < 5 ? [100, 100, 100, 255] : [160, 160, 160, 255]));
    const sh = run(edge, { sharpness: 100 });
    check('độ sắc nét tăng tương phản ở cạnh', px(sh, 4, 0)[0] < 100 && px(sh, 5, 0)[0] > 160);
    const n = P.normalizeParams({ adjustments: { brightness: 999, blur: -5, bogus: 1 }, filter: 'lạ' });
    check('normalizeParams kẹp miền giá trị, bỏ khóa lạ, filter lạ => original', n.adjustments.brightness === 100 && n.adjustments.blur === 0 && !('bogus' in n.adjustments) && n.filter === 'original');
    check('đủ 7 điều chỉnh theo yêu cầu', ['brightness', 'contrast', 'saturation', 'exposure', 'sharpness', 'temperature', 'blur'].every((k2) => P.ADJUSTMENTS.some((a) => a.key === k2)));
    check('đủ 7 bộ lọc theo yêu cầu', ['original', 'grayscale', 'sepia', 'vintage', 'warm', 'cool', 'highContrast'].every((k2) => P.FILTERS.some((f) => f.key === k2)));
  }

  // =================================================================================================
  // 3. Lịch sử Undo/Redo có giới hạn
  // =================================================================================================
  {
    const released = [];
    const b = (id, size = 10) => ({ id, size });
    const hist = createEditHistory({ initial: { base: b('A'), params: 1 }, limit: 3, sizeOf: (x) => x.size, onRelease: (x) => released.push(x.id) });
    hist.push({ base: b('B'), params: 1 });
    hist.push({ base: b('C'), params: 1 });
    check('history/undo về mục trước, redo đi tiếp', hist.undo().base.id === 'B' && hist.redo().base.id === 'C');
    hist.push({ base: b('D'), params: 1 });
    check('history/giới hạn 3 mục: mục cũ nhất bị bỏ và giải phóng', hist.size() === 3 && released.join() === 'A');
    hist.undo();
    hist.undo();
    hist.push({ base: b('E'), params: 1 });
    check('history/thêm mới sau Undo => bỏ nhánh Redo và giải phóng base của nó', !hist.canRedo() && released.includes('C') && released.includes('D'));
    const shared = b('S');
    const rel2 = [];
    const h2 = createEditHistory({ initial: { base: shared, params: 0 }, limit: 2, sizeOf: () => 1, onRelease: (x) => rel2.push(x.id) });
    h2.push({ base: shared, params: 1 });
    h2.push({ base: shared, params: 2 });
    check('history/base dùng chung giữa các mục không bị giải phóng sớm', rel2.length === 0);
    const rel3 = [];
    const h3 = createEditHistory({ initial: { base: b('X', 100), params: 0 }, limit: 50, maxBytes: 250, sizeOf: (x) => x.size, onRelease: (x) => rel3.push(x.id) });
    h3.push({ base: b('Y', 100), params: 0 });
    h3.push({ base: b('Z', 100), params: 0 });
    check('history/vượt ngân sách bộ nhớ => bỏ mục cũ', rel3.join() === 'X' && h3.size() === 2);
    h3.dispose();
    check('history/dispose giải phóng toàn bộ', rel3.join() === 'X,Y,Z');
  }

  // =================================================================================================
  // 4. Phiên chỉnh sửa: thao tác + Undo/Redo + trạng thái chưa lưu
  // =================================================================================================
  {
    const src = makeRaster(8, 6, uniq);
    const s = createEditorSession({ raster: src });
    let notified = 0;
    s.subscribe(() => { notified += 1; });
    check('session/ban đầu không có Undo/Redo, chưa sửa', !s.getSnapshot().canUndo && !s.getSnapshot().canRedo && !s.getSnapshot().dirty);
    s.rotate('right');
    check('session/xoay => 6×8, dirty, có Undo', s.getSnapshot().width === 6 && s.getSnapshot().height === 8 && s.getSnapshot().dirty && s.getSnapshot().canUndo && notified === 1);
    s.flip('horizontal');
    s.crop({ x: 1, y: 1, width: 4, height: 4 });
    check('session/crop sau xoay+lật => 4×4', s.getSnapshot().width === 4 && s.getSnapshot().height === 4);
    s.setParams({ adjustments: { brightness: 20 }, filter: 'sepia' });
    check('session/thông số màu không đổi raster nền', s.getSnapshot().width === 4 && s.getSnapshot().params.filter === 'sepia' && s.getSnapshot().params.adjustments.brightness === 20);
    const before = s.getSnapshot();
    s.setParams({ adjustments: { brightness: 20 }, filter: 'sepia' });
    check('session/đặt lại cùng thông số không tạo bước Undo mới', s.getSnapshot() === before);
    s.undo();
    check('session/Undo bỏ thông số màu', s.getSnapshot().params.filter === 'original' && s.getSnapshot().canRedo);
    s.redo();
    check('session/Redo khôi phục thông số màu', s.getSnapshot().params.filter === 'sepia');
    s.resize(2, 2);
    check('session/resize 2×2', s.getSnapshot().width === 2 && s.getSnapshot().height === 2);
    let err = null;
    try { s.resize(20000, 10); } catch (e) { err = e; }
    check('session/resize vượt 16383px bị từ chối', err instanceof RangeError);
    err = null;
    try { s.resize(5000, 5000); } catch (e) { err = e; }
    check('session/resize vượt 16 MP bị từ chối (giới hạn bộ nhớ)', err instanceof RangeError);
    s.markSaved();
    check('session/markSaved => không còn dirty', !s.getSnapshot().dirty);
    s.undo();
    check('session/Undo sau khi lưu => lại dirty', s.getSnapshot().dirty);
    s.redo();
    check('session/Redo về đúng trạng thái đã lưu => hết dirty', !s.getSnapshot().dirty);
    s.reset();
    check('session/Đặt lại tất cả => ảnh gốc 8×6, không bộ lọc, vẫn Undo được', s.getSnapshot().base === s.original && s.getSnapshot().params.filter === 'original' && s.getSnapshot().canUndo);
    check('session/ảnh gốc không bị sửa sau mọi thao tác', same(px(src, 0, 0), uniq(0, 0)) && src.width === 8);
    // Hồi quy review #2: chỉ phiên bản ĐÃ GỬI ĐI được coi là đã lưu
    const s3 = createEditorSession({ raster: src });
    s3.rotate('right');
    const sentEntry = s3.getSnapshot().entry;
    s3.flip('vertical'); // người dùng sửa tiếp khi đang lưu / sau khi lưu lỗi
    s3.markSaved(sentEntry); // Backend xác nhận DONE cho bản đã gửi
    check('session/lưu bản cũ xong nhưng ảnh đã đổi => vẫn "Chưa lưu"', s3.getSnapshot().dirty === true);
    s3.undo();
    check('session/Undo về đúng bản đã lưu => hết "Chưa lưu"', s3.getSnapshot().dirty === false && s3.getSnapshot().entry === sentEntry);
    const resizeCalls = [];
    const s2 = createEditorSession({ raster: src, resize: (r, w, h) => { resizeCalls.push([w, h]); return R.resizeRasterBilinear(r, w, h); } });
    s2.resize(4, 3);
    check('session/dùng hàm resize được tiêm (Canvas chất lượng cao ở trình duyệt)', resizeCalls.length === 1 && resizeCalls[0].join() === '4,3');
    s2.dispose();
    s2.rotate('left');
    check('session/sau dispose bỏ qua thao tác', s2.getSnapshot().width === 4);
  }

  // =================================================================================================
  // 5. Quy tắc: tên file, URL Cloudinary hợp lệ
  // =================================================================================================
  {
    check('tên/anh-bien.jpg -> anh-bien-edited.webp', Rules.editedFileName('anh-bien.jpg') === 'anh-bien-edited.webp');
    check('tên/không lặp -edited', Rules.editedFileName('anh-bien-edited.webp') === 'anh-bien-edited.webp');
    check('tên/ký tự cấm bị thay', !/[\\/:*?"<>|]/.test(Rules.editedFileName('a/b:c*?.png')));
    check('tên/rỗng -> "anh"', Rules.editedFileName('') === 'anh-edited.webp' && Rules.baseName(null) === 'anh');
    check('tên tải xuống theo định dạng', Rules.downloadFileName('Ảnh biển', 'jpeg') === 'Ảnh biển.jpg' && Rules.downloadFileName('x.png', 'png') === 'x.png' && Rules.downloadFileName('x', 'webp') === 'x.webp');
    const ok = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/hybrid/e2e/id/full.webp`;
    check('URL/đúng cloud được phép', Rules.isCloudinaryDeliveryUrl(ok, CLOUD));
    for (const [label, url] of [
      ['cloud khác', 'https://res.cloudinary.com/other/image/upload/x.webp'],
      ['tiền tố cloud dài hơn', `https://res.cloudinary.com/${CLOUD}x/image/upload/x.webp`],
      ['http', ok.replace('https', 'http')],
      ['host giả mạo', `https://res.cloudinary.com.evil.test/${CLOUD}/x.webp`],
      ['có user:pass', `https://u:p@res.cloudinary.com/${CLOUD}/x.webp`],
      ['có port', `https://res.cloudinary.com:8443/${CLOUD}/x.webp`],
      ['đường dẫn tương đối', '/images/preview/abc'],
      ['blob:', 'blob:http://localhost:5173/abc'],
    ]) check(`URL/từ chối ${label}`, !Rules.isCloudinaryDeliveryUrl(url, CLOUD));
    check('URL/blob: chỉ dành cho MOCK', Rules.isLocalBlobUrl('blob:http://localhost/x') && !Rules.isLocalBlobUrl(ok));
  }

  // =================================================================================================
  // 6. Mở ảnh đã lưu: DONE, đúng URL, không gửi token sang Cloudinary, xử lý lỗi (CORS/404/403/...)
  // =================================================================================================
  const cloudUrl = (id, v = 'full') => `https://res.cloudinary.com/${CLOUD}/image/upload/v1/hybrid/e2e/${id}/${v}.webp`;
  const imgBlob = (n = 2048, type = 'image/webp') => new Blob([new Uint8Array(n)], { type });
  const fetchSpy = (responder) => {
    const calls = [];
    const f = async (url, init) => { calls.push({ url: String(url), init }); return responder(url, init); };
    f.calls = calls;
    return f;
  };
  const ok200 = (blob = imgBlob()) => ({ ok: true, status: 200, blob: async () => blob });
  {
    const src = { imageId: 'img-1', status: 'DONE', name: 'anh-bien.jpg', urls: { thumbnail: cloudUrl('img-1', 'thumb'), medium: cloudUrl('img-1', 'medium'), webp: cloudUrl('img-1') } };
    const allowed = (u) => Rules.isCloudinaryDeliveryUrl(u, CLOUD);
    const f = fetchSpy(() => ok200());
    const load = createLoadEditableImage({ getSource: async () => src, isAllowedUrl: allowed, fetchImpl: f });
    const r = await load({ imageId: 'img-1', ownerId: 'uid-A' });
    check('mở ảnh/thành công trả Blob + tên', r.blob.size === 2048 && r.name === 'anh-bien.jpg');
    check('mở ảnh/dùng bản webp đầy đủ, KHÔNG dùng thumbnail', f.calls[0].url === src.urls.webp);
    check('mở ảnh/fetch không cookie, không header Authorization (token không sang Cloudinary)', f.calls[0].init.credentials === 'omit' && !f.calls[0].init.headers && f.calls[0].init.mode === 'cors');
    const variantLoad = await load({ imageId: 'img-1', ownerId: 'uid-A', variant: 'medium' });
    check('tải xuống phiên bản được chọn (medium)', variantLoad.variant === 'medium' && f.calls[1].url === src.urls.medium);

    const err = async (label, deps, args, code) => {
      const r2 = await settle(createLoadEditableImage({ getSource: async () => src, isAllowedUrl: allowed, fetchImpl: f, ...deps })({ imageId: 'img-1', ownerId: 'uid-A', ...args }));
      check(`mở ảnh/${label} -> ${code}`, r2.error?.code === code, `${r2.error?.code}: ${r2.error?.message}`);
      return r2.error;
    };
    const n0 = f.calls.length;
    await err('ảnh chưa DONE', { getSource: async () => ({ ...src, status: 'PENDING' }) }, {}, ERROR_CODE.INVALID_STATE);
    await err('URL không thuộc cloud đã cấu hình', { getSource: async () => ({ ...src, urls: { webp: 'https://evil.test/x.webp' } }) }, {}, ERROR_CODE.VALIDATION);
    await err('không có bản webp', { getSource: async () => ({ ...src, urls: { thumbnail: src.urls.thumbnail } }) }, {}, ERROR_CODE.VALIDATION);
    check('mở ảnh/các lỗi trên KHÔNG gửi request nào tới kho ảnh', f.calls.length === n0);
    const cors = await err('trình duyệt chặn CORS (TypeError)', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }, {}, ERROR_CODE.NETWORK);
    check('mở ảnh/thông báo CORS rõ ràng', /CORS/.test(cors?.message ?? ''));
    await err('kho trả 404', { fetchImpl: async () => ({ ok: false, status: 404 }) }, {}, ERROR_CODE.NOT_FOUND);
    await err('kho trả 403', { fetchImpl: async () => ({ ok: false, status: 403 }) }, {}, ERROR_CODE.FORBIDDEN);
    await err('ảnh rỗng', { fetchImpl: async () => ok200(imgBlob(0)) }, {}, ERROR_CODE.VALIDATION);
    await err('không phải ảnh', { fetchImpl: async () => ok200(new Blob(['<html>'], { type: 'text/html' })) }, {}, ERROR_CODE.VALIDATION);
    await err('vượt dung lượng tối đa', { maxBytes: 100 }, {}, ERROR_CODE.VALIDATION);
    let blobRead = false;
    await err('Content-Length vượt giới hạn => từ chối TRƯỚC khi tải nội dung', { maxBytes: 100, fetchImpl: async () => ({ ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === 'content-length' ? '999999' : null) }, blob: async () => { blobRead = true; return imgBlob(); } }) }, {}, ERROR_CODE.VALIDATION);
    check('mở ảnh/không đọc nội dung khi Content-Length đã vượt giới hạn', blobRead === false);
    await err('Backend báo 403 (ảnh của người khác)', { getSource: async () => { throw Object.assign(new Error('Forbidden'), { code: ERROR_CODE.FORBIDDEN }); } }, {}, ERROR_CODE.FORBIDDEN);
    await err('chưa đăng nhập', {}, { ownerId: null }, ERROR_CODE.UNAUTHENTICATED);
    const ac = new AbortController();
    ac.abort();
    await err('đã hủy', { fetchImpl: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } }, { signal: ac.signal }, ERROR_CODE.CANCELLED);
  }

  // ---- REAL đầy đủ: GalleryServices (Backend client thật + fetch giả) + EditorServices; người khác KHÔNG đọc được ----
  {
    const TOKENS = { 'TOKEN-A': 'uid-A', 'TOKEN-B': 'uid-B' };
    const doc = { imageId: 'img-A1', ownerId: 'uid-A', createdAt: '2026-11-30T10:00:00.000000+00:00', updatedAt: '2026-11-30T10:00:00.000000+00:00', status: 'DONE', provider: 'cloudinary', fileName: 'anh-bien.jpg', original: { size: 2457600, width: 4000, height: 3000 }, variants: { thumbnail: cloudUrl('img-A1', 'thumb'), medium: cloudUrl('img-A1', 'medium'), webp: cloudUrl('img-A1') } };
    const reply = (status, body) => ({ status, text: async () => JSON.stringify(body), headers: { get: () => null } });
    const backendFetch = fetchSpy(async (url, init) => {
      const uid = TOKENS[(init.headers?.Authorization ?? '').replace('Bearer ', '')];
      if (!uid) return reply(401, { detail: 'Missing token' });
      if (new URL(url).pathname === '/images/img-A1') return uid === doc.ownerId ? reply(200, doc) : reply(403, { detail: 'Forbidden' });
      return reply(404, { detail: 'Not found' });
    });
    const cloudFetch = fetchSpy(() => ok200());
    const env = { VITE_GALLERY_MODE: 'real', VITE_BACKEND_MODE: 'real', VITE_API_BASE_URL: 'http://localhost:8000', VITE_CLOUDINARY_CLOUD_NAME: CLOUD };
    const servicesFor = (token) => {
      const gallery = createGalleryServices({ env, isDev: true, authServices: { mode: 'firebase', useCases: { getIdToken: async () => token } }, fetchImpl: backendFetch });
      return createEditorServices({ galleryServices: gallery, env, fetchImpl: cloudFetch, imaging: {} });
    };
    const a = servicesFor('TOKEN-A');
    check('REAL/editor services mode real', a.mode === 'real' && a.isMock === false && a.configError === null);
    const r = await a.loadImage({ imageId: 'img-A1', ownerId: 'uid-A' });
    check('REAL/A mở được ảnh của mình qua GET /images/{id} + Cloudinary', r.blob.size > 0 && backendFetch.calls[0].url.endsWith('/images/img-A1') && cloudFetch.calls[0].url === doc.variants.webp);
    check('REAL/token CHỈ gửi tới Backend, KHÔNG gửi tới Cloudinary', backendFetch.calls[0].init.headers.Authorization === 'Bearer TOKEN-A' && cloudFetch.calls.every((c) => !c.init.headers && c.init.credentials === 'omit'));
    const before = cloudFetch.calls.length;
    const b = await settle(servicesFor('TOKEN-B').loadImage({ imageId: 'img-A1', ownerId: 'uid-B' }));
    check('REAL/B KHÔNG đọc được ảnh của A (403), không tải gì từ Cloudinary', b.error?.code === ERROR_CODE.FORBIDDEN && cloudFetch.calls.length === before, b.error?.code);
    const wrongCloud = createEditorServices({ galleryServices: createGalleryServices({ env, isDev: true, authServices: { mode: 'firebase', useCases: { getIdToken: async () => 'TOKEN-A' } }, fetchImpl: backendFetch }), env: { ...env, VITE_CLOUDINARY_CLOUD_NAME: 'another-cloud' }, fetchImpl: cloudFetch, imaging: {} });
    const wc = await settle(wrongCloud.loadImage({ imageId: 'img-A1', ownerId: 'uid-A' }));
    check('REAL/URL thuộc cloud khác cấu hình => từ chối, không tải', wc.error?.code === ERROR_CODE.VALIDATION && cloudFetch.calls.length === before);
    const bad = createEditorServices({ galleryServices: { mode: 'invalid', configError: { message: 'cấu hình sai' }, getImage: null }, imaging: {} });
    const bc = await settle(bad.loadImage({ imageId: 'x', ownerId: 'u' }));
    check('invalid/không tự chuyển sang MOCK: báo lỗi cấu hình', bad.mode === 'invalid' && bc.error?.code === ERROR_CODE.CONFIG);
    check('isOpenableImage/REAL Cloudinary DONE => mở được', isOpenableImage({ status: 'DONE', provider: 'cloudinary', variants: { webp: doc.variants.webp } }, 'real'));
    check('isOpenableImage/Google Drive hoặc chưa DONE => không', !isOpenableImage({ status: 'DONE', provider: 'google_drive', variants: {} }, 'real') && !isOpenableImage({ status: 'PENDING', provider: 'cloudinary', variants: { webp: 'x' } }, 'real'));

    // ---------- HOTFIX: phân biệt nguyên nhân không mở được ảnh đã lưu (ảnh cũ cloud khác / thiếu variant / URL lạ / Google Drive) ----------
    const src = { imageId: 'img-1', status: 'DONE', provider: 'cloudinary', name: 'anh-bien.jpg', urls: { thumbnail: cloudUrl('img-1', 'thumb'), medium: cloudUrl('img-1', 'medium'), webp: cloudUrl('img-1') } };
    const allowed = (u) => Rules.isCloudinaryDeliveryUrl(u, CLOUD);
    const D = Rules.describeDeliveryUrl;
    check('describe/đúng cloud => ok', D(cloudUrl('x'), CLOUD).ok === true);
    check('describe/thiếu URL => MISSING_VARIANT', D(null, CLOUD).reason === 'MISSING_VARIANT' && D('', CLOUD).reason === 'MISSING_VARIANT' && D(undefined, CLOUD).reason === 'MISSING_VARIANT');
    const other = D('https://res.cloudinary.com/old-cloud/image/upload/v1/hybrid/dev/id/full.webp', CLOUD);
    check('describe/cloud khác => OTHER_CLOUD + tên cloud', other.ok === false && other.reason === 'OTHER_CLOUD' && other.cloud === 'old-cloud');
    check('describe/tiền tố cloud dài hơn vẫn là cloud KHÁC (không mở)', D(`https://res.cloudinary.com/${CLOUD}x/image/upload/x.webp`, CLOUD).reason === 'OTHER_CLOUD');
    for (const [label, url] of [
      ['http', cloudUrl('x').replace('https', 'http')],
      ['host giả mạo', `https://res.cloudinary.com.evil.test/${CLOUD}/x.webp`],
      ['host khác', 'https://evil.test/x.webp'],
      ['có port', `https://res.cloudinary.com:8443/${CLOUD}/x.webp`],
      ['có user:pass', `https://u:p@res.cloudinary.com/${CLOUD}/x.webp`],
      ['đường dẫn tương đối (Drive)', '/images/preview/abc'],
      ['segment cloud chứa ký tự lạ', 'https://res.cloudinary.com/%3Cscript%3E/image/upload/x.webp'],
      ['chỉ có tên cloud, không có asset', 'https://res.cloudinary.com/old-cloud/'],
    ]) check(`describe/${label} => UNTRUSTED_URL (không nêu lại nội dung URL)`, D(url, CLOUD).reason === 'UNTRUSTED_URL' && D(url, CLOUD).cloud === undefined);
    check('describe/isCloudinaryDeliveryUrl vẫn CHỈ cho đúng cloud (chính sách không nới)', !Rules.isCloudinaryDeliveryUrl('https://res.cloudinary.com/old-cloud/image/upload/v1/x.webp', CLOUD) && Rules.isCloudinaryDeliveryUrl(cloudUrl('x'), CLOUD));

    const describe = (u) => ({ ...Rules.describeDeliveryUrl(u, CLOUD), expectedCloud: CLOUD });
    const reasonOf = async (label, sourceOver, expectReason, expectText) => {
      const g = fetchSpy(() => ok200());
      const r3 = await settle(createLoadEditableImage({ getSource: async () => ({ ...src, ...sourceOver }), isAllowedUrl: allowed, describeUrl: describe, fetchImpl: g })({ imageId: 'img-1', ownerId: 'uid-A' }));
      check(`nguyên nhân/${label} -> ${expectReason}`, r3.error?.code === ERROR_CODE.VALIDATION && r3.error?.details?.reason === expectReason, `${r3.error?.details?.reason}: ${r3.error?.message}`);
      check(`nguyên nhân/${label} -> thông báo rõ`, expectText.test(r3.error?.message ?? ''), r3.error?.message);
      check(`nguyên nhân/${label} -> KHÔNG gửi request tới kho ảnh`, g.calls.length === 0);
      check(`nguyên nhân/${label} -> không còn thông báo chung chung cũ`, !/không thuộc kho ảnh đã cấu hình/.test(r3.error?.message ?? ''));
      return r3.error;
    };
    await reasonOf('ảnh thiếu variant webp', { urls: { thumbnail: src.urls.thumbnail } }, 'MISSING_VARIANT', /không có bản WebP/);
    const oc = await reasonOf('ảnh cũ thuộc cloud khác', { urls: { webp: 'https://res.cloudinary.com/old-cloud/image/upload/v1/hybrid/dev/id/full.webp' } }, 'OTHER_CLOUD', /cloud "old-cloud", khác cloud đang dùng/);
    check('nguyên nhân/cloud khác: nêu cloud đang dùng', oc?.message.includes(`"${CLOUD}"`) && oc?.details?.cloud === 'old-cloud');
    await reasonOf('URL không phải Cloudinary', { urls: { webp: 'https://evil.test/x.webp' } }, 'UNTRUSTED_URL', /không phải kho Cloudinary an toàn/);
    await reasonOf('ảnh Google Drive', { provider: 'google_drive', urls: { webp: null } }, 'UNSUPPORTED_PROVIDER', /Google Drive/);

    // Ảnh mới upload (signed: secure_url có version, thư mục hybrid/<env>/<imageId>/) và ảnh lưu từ Editor (-edited) => mở được.
    for (const [label, url] of [
      ['ảnh mới upload (signed secure_url)', `https://res.cloudinary.com/${CLOUD}/image/upload/v1764556800/hybrid/prod/0f8f1c2e-1111-4222-8333-944455556666/full.webp`],
      ['ảnh lưu từ Editor', `https://res.cloudinary.com/${CLOUD}/image/upload/v1764556900/hybrid/prod/aa11bb22-3333-4444-8555-666677778888/full.webp`],
    ]) {
      const g = fetchSpy(() => ok200());
      const r4 = await settle(createLoadEditableImage({ getSource: async () => ({ ...src, urls: { ...src.urls, webp: url } }), isAllowedUrl: allowed, describeUrl: describe, fetchImpl: g })({ imageId: 'img-1', ownerId: 'uid-A' }));
      check(`hồi quy/${label} mở được và tải đúng URL`, r4.value?.blob?.size > 0 && g.calls[0]?.url === url, r4.error?.message);
    }

    // Composition REAL: lỗi cloud khác nêu đúng 2 tên cloud; nút Chỉnh sửa/Tải xuống KHÔNG hiện cho ảnh không mở được.
    const wcErr = wc.error;
    check('REAL/cloud khác: reason OTHER_CLOUD, nêu cloud ảnh và cloud cấu hình', wcErr?.details?.reason === 'OTHER_CLOUD' && wcErr.message.includes(`"${CLOUD}"`) && wcErr.message.includes('"another-cloud"'), wcErr?.message);
    const realSvc = servicesFor('TOKEN-A');
    const okImg = { status: 'DONE', provider: 'cloudinary', variants: { webp: doc.variants.webp } };
    check('canOpen/REAL ảnh đúng cloud => hiện nút', realSvc.canOpen(okImg) === true);
    check('canOpen/REAL ảnh cloud khác => KHÔNG hiện nút', realSvc.canOpen({ ...okImg, variants: { webp: 'https://res.cloudinary.com/old-cloud/image/upload/v1/x.webp' } }) === false);
    check('canOpen/REAL URL lạ hoặc thiếu webp => KHÔNG hiện nút', realSvc.canOpen({ ...okImg, variants: { webp: 'https://evil.test/x.webp' } }) === false && realSvc.canOpen({ ...okImg, variants: {} }) === false);
    check('canOpen/cấu hình invalid => không hiện nút', bad.canOpen(okImg) === false);
  }

  // =================================================================================================
  // 7. Lưu: tạo File đã chỉnh sửa (≤ 10 MB, WebP)
  // =================================================================================================
  {
    const raster = makeRaster(4, 3, uniq);
    const qualities = [];
    const file = await buildEditedFile({ raster, sourceName: 'anh-bien.jpg', encode: async (r, o) => { qualities.push(o.quality); return new Blob([new Uint8Array(500)], { type: o.mime }); } });
    check('lưu/File WebP tên "<gốc>-edited.webp"', file instanceof File && file.type === 'image/webp' && file.name === 'anh-bien-edited.webp');
    check('lưu/chất lượng đầu tiên 0.92', qualities.join() === '0.92');
    const steps = [];
    const big = await buildEditedFile({ raster, sourceName: 'x.png', encode: async (r, o) => { steps.push(o.quality); return new Blob([new Uint8Array(o.quality > 0.8 ? MAX_SIZE_BYTES + 1 : 1000)], { type: o.mime }); } });
    check('lưu/vượt 10 MB => tự giảm chất lượng tới khi vừa', big.size === 1000 && steps.join() === '0.92,0.85,0.75');
    const tooBig = await settle(buildEditedFile({ raster, sourceName: 'x', encode: async (r, o) => new Blob([new Uint8Array(MAX_SIZE_BYTES + 1)], { type: o.mime }) }));
    check('lưu/luôn vượt 10 MB => lỗi rõ ràng, gợi ý giảm kích thước', tooBig.error?.code === ERROR_CODE.VALIDATION && /Kích thước/.test(tooBig.error.message));
    const noWebp = await settle(buildEditedFile({ raster, sourceName: 'x', encode: async () => new Blob([new Uint8Array(10)], { type: 'image/png' }) }));
    check('lưu/trình duyệt không xuất được WebP => lỗi cấu hình', noWebp.error?.code === ERROR_CODE.CONFIG);
  }

  // =================================================================================================
  // 8. Lưu REAL qua pipeline signed HIỆN CÓ (Backend/Cloudinary giả đúng CONTRACT): ảnh MỚI, giữ nguyên ảnh nguồn
  // =================================================================================================
  {
    const clock = { now: Date.UTC(2026, 10, 30, 10, 0, 0) };
    const cloud = createFakeCloud({ clock });
    const backend = createFakeBackend({ clock, cloud });
    const auth = createFakeAuth('alice');
    const ids = counterIds();
    const services = createSignedUploadServices({
      backendConfig: { mode: 'real', baseUrl: 'https://api.example.test', configError: null }, cloudName: CLOUD,
      getIdToken: async () => `token-${auth.uid}`, observeAuthState: auth.observe, imageProcessor: fakeProcessor(), generateId: ids,
      fetchImpl: backend.fetch, uploaderOptions: { createXhr: cloud.newXhr, timeoutMs: 5000 }, now: () => clock.now,
    });
    // Ảnh nguồn đã có sẵn trong "Firestore"
    const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
    backend.images.set(SOURCE_ID, { ownerId: 'alice', status: 'DONE' });
    const sourceBefore = JSON.stringify(backend.images.get(SOURCE_ID));
    const edited = await buildEditedFile({ raster: makeRaster(4, 3, uniq), sourceName: 'anh-bien.jpg', encode: async (r, o) => new Blob([new Uint8Array(4000)], { type: o.mime }) });
    const r = await settle(services.uploadImage({ file: edited }));
    check('lưu REAL/DONE qua authorize -> upload có chữ ký -> confirm', r.value?.status === 'DONE', r.error?.message);
    check('lưu REAL/imageId MỚI (UUID v4), khác ảnh nguồn', r.value?.imageId === UUID(1) && r.value.imageId !== SOURCE_ID);
    const authz = backend.log.find((l) => l.path === '/images/cloudinary/authorize');
    check('lưu REAL/authorize chỉ gửi field có trong CONTRACT', Object.keys(authz.body).every((k) => ['imageId', 'originalSize', 'variants', 'fileName', 'width', 'height'].includes(k)));
    check('lưu REAL/fileName = "anh-bien-edited.webp", originalSize = dung lượng file chỉnh sửa', authz.body.fileName === 'anh-bien-edited.webp' && authz.body.originalSize === edited.size);
    check('lưu REAL/3 biến thể được upload có chữ ký lên Cloudinary', cloud.sent.length === 3);
    check('lưu REAL/ảnh nguồn KHÔNG bị ghi đè hay xóa', JSON.stringify(backend.images.get(SOURCE_ID)) === sourceBefore && backend.images.size === 2);
    check('lưu REAL/không có request DELETE nào', !backend.log.some((l) => l.method === 'DELETE'));

    // confirm thất bại => KHÔNG báo lưu thành công, không có ảnh mới
    const sizeBefore = backend.images.size;
    backend.faults.confirm.push({ status: 503, detail: 'Storage unavailable' });
    const failed = await settle(services.uploadImage({ file: edited }));
    check('lưu REAL/confirm lỗi => không DONE, không có ảnh mới', !failed.value && failed.error && backend.images.size === sizeBefore);
    check('lưu REAL/confirm lỗi giữ session để Thử lại đúng bước', failed.error?.details?.retryable === true && Boolean(failed.error.details.session));
    const retried = await settle(services.uploadImage({ file: null, session: failed.error.details.session }));
    check('lưu REAL/Thử lại chỉ confirm lại (không upload lại) => DONE', retried.value?.status === 'DONE' && cloud.sent.length === 6 && backend.images.size === sizeBefore + 1, `${cloud.sent.length}`);
    // authorize thất bại => không upload gì
    const sentBefore = cloud.sent.length;
    backend.faults.authorize.push({ status: 503, detail: 'Signed upload disabled' });
    const af = await settle(services.uploadImage({ file: edited }));
    check('lưu REAL/authorize lỗi => không upload, không DONE', af.error && cloud.sent.length === sentBefore);

    // Controller (dùng trong Editor): single-flight chặn bấm Lưu nhiều lần
    let calls = 0;
    let release;
    const ctrl = createUploadFlowController({ services: { uploadImage: () => { calls += 1; return new Promise((res) => { release = res; }); } } });
    ctrl.setOwner('alice', {});
    ctrl.selectFile(edited);
    ctrl.selectFile(edited);
    ctrl.selectFile(edited);
    check('lưu/bấm Lưu nhiều lần => chỉ MỘT lần upload (single-flight)', calls === 1 && ctrl.getSnapshot().phase === 'running');
    release({ imageId: UUID(9), status: 'DONE' });
    await new Promise((res) => setTimeout(res, 0));
    check('lưu/chỉ báo thành công khi luồng trả DONE', ctrl.getSnapshot().phase === 'done' && ctrl.getSnapshot().result.imageId === UUID(9));
    const ctrl2 = createUploadFlowController({ services: { uploadImage: async () => { throw Object.assign(new Error('Cloudinary từ chối'), { code: 'UPLOAD_FAILED', details: { stage: 'UPLOADING' } }); } } });
    ctrl2.setOwner('alice', {});
    await ctrl2.selectFile(edited);
    check('lưu/upload lỗi => trạng thái error, không có kết quả', ctrl2.getSnapshot().phase === 'error' && ctrl2.getSnapshot().result === null);
  }

  // =================================================================================================
  // 9. MOCK: lưu bản chỉnh sửa => Gallery có ảnh mới (ảnh nguồn còn nguyên) => mở lại bản đã lưu để sửa tiếp
  // =================================================================================================
  {
    const store = createMockImageStore();
    const upload = createUploadServices({ imageProcessor: fakeProcessor(), generateId: counterIds(), mockImageStore: store, getOwnerId: () => 'mock-uid', latencyMs: 0 });
    const first = await upload.uploadImage({ file: new File([new Uint8Array(3000)], 'anh-bien.jpg', { type: 'image/jpeg' }) });
    const edited = await buildEditedFile({ raster: makeRaster(4, 3, uniq), sourceName: 'anh-bien.jpg', encode: async (r, o) => new Blob([new Uint8Array(4000)], { type: o.mime }) });
    const saved = await upload.uploadImage({ file: edited });
    const { items: list } = await mockService.listImages({ ownerId: 'mock-uid', store, delayMs: 0 });
    check('MOCK/lưu bản chỉnh sửa => Gallery có 2 ảnh (nguồn + bản mới)', list.length === 2 && list.some((d) => d.imageId === first.imageId) && list.some((d) => d.imageId === saved.imageId), JSON.stringify({ n: list.length, ids: list.map((d) => d.imageId), first: first?.imageId, saved: saved?.imageId, keys: Object.keys(saved ?? {}) }));
    check('MOCK/bản mới tên "anh-bien-edited.webp"', store.get('mock-uid', saved.imageId).originalPath.endsWith('/anh-bien-edited.webp'));
    const blobFetch = fetchSpy(async (url) => ({ ok: true, status: 200, blob: async () => resolveObjectURL(url) }));
    const editor = createEditorServices({ galleryServices: { mode: 'mock', configError: null }, fetchImpl: blobFetch, getMockImage: (args) => mockService.getImage({ ...args, store }), imaging: {} });
    const reopened = await editor.loadImage({ imageId: saved.imageId, ownerId: 'mock-uid' });
    check('MOCK/mở lại bản đã lưu để chỉnh sửa tiếp (Blob thật từ kho phiên)', reopened.blob.size > 0 && reopened.name === 'anh-bien-edited.webp' && blobFetch.calls[0].url.startsWith('blob:'));
    const other = await settle(editor.loadImage({ imageId: saved.imageId, ownerId: 'someone-else' }));
    check('MOCK/người khác không mở được ảnh', other.error?.code === ERROR_CODE.NOT_FOUND);
    store.add({ imageId: 'seed-1', ownerId: 'mock-uid', status: 'DONE', originalPath: 'uploads/mock-uid/seed-1/a.jpg', createdAt: new Date() });
    const seed = await settle(editor.loadImage({ imageId: 'seed-1', ownerId: 'mock-uid' }));
    check('MOCK/ảnh mẫu không có file => báo không mở được (không giả lập)', seed.error?.code === ERROR_CODE.VALIDATION);
    check('isOpenableImage/MOCK chỉ ảnh có blob:', isOpenableImage(store.get('mock-uid', saved.imageId), 'mock') && !isOpenableImage(store.get('mock-uid', 'seed-1'), 'mock'));
  }

  // =================================================================================================
  // 10. Giao diện (SSR): route, Sidebar, Editor, nút trên Gallery/Chi tiết/Upload
  // =================================================================================================
  {
    const nativeImport = (spec) => import(pathToFileURL(path.join(root, 'node_modules', spec)).href);
    const reactMod = await nativeImport('react/index.js');
    const React = reactMod.default ?? reactMod;
    const domServer = await nativeImport('react-dom/server.node.js');
    const renderToString = (domServer.default ?? domServer).renderToString ?? domServer.renderToString;
    const Router = await nativeImport('react-router/dist/production/index.js');
    const h = React.createElement;
    const strip = (html) => html.replace(/<!--.*?-->/g, '').replace(/&quot;/g, '"');
    const { AuthContext } = await load('/src/presentation/contexts/AuthContext.js');
    const { EditorServicesContext } = await load('/src/presentation/contexts/EditorServicesContext.js');
    const { UploadServicesContext } = await load('/src/presentation/contexts/UploadServicesContext.js');
    const { GalleryServicesContext } = await load('/src/presentation/contexts/GalleryServicesContext.js');
    const { EditorPage } = await load('/src/presentation/pages/EditorPage.jsx');
    const { EditorWorkspace } = await load('/src/presentation/components/editor/EditorWorkspace.jsx');
    const { ImageCard } = await load('/src/presentation/components/gallery/ImageCard.jsx');
    const { Header } = await load('/src/presentation/components/layout/Header.jsx');
    const { UploadPage } = await load('/src/presentation/pages/UploadPage.jsx');

    const auth = { user: { uid: 'uid-A', displayName: 'A', email: 'a@x.test' }, initializing: false, isMock: false, mode: 'firebase', configError: null, authError: null, adminStatus: 'none', login: async () => {}, logout: async () => {}, recheckAdmin: async () => {} };
    const fakeImaging = { decode: async () => ({}), resize: R.resizeRasterBilinear, preview: (r) => ({ raster: r, scale: 1 }), paint: () => {}, encode: async () => new Blob() };
    const editorReal = { mode: 'real', isMock: false, configError: null, loadImage: async () => { throw new Error('không gọi'); }, canOpen: (img) => isOpenableImage(img, 'real'), imaging: fakeImaging };
    const uploadMock = { mode: 'mock', isMock: true, configError: null, notice: null, uploadImage: async () => ({}), scenarios: [], scenario: { get: () => 'normal', set() {} } };
    const uploadReal = { ...uploadMock, mode: 'real', isMock: false };
    const wrap = (el, { path: url = '/editor', upload = uploadReal, editor = editorReal } = {}) =>
      strip(renderToString(h(Router.MemoryRouter, { initialEntries: [url] }, h(AuthContext.Provider, { value: auth }, h(UploadServicesContext.Provider, { value: upload }, h(GalleryServicesContext.Provider, { value: { mode: 'real', isMock: false, configError: null, listPage: null, getImage: null, deleteImage: null } }, h(EditorServicesContext.Provider, { value: editor }, el)))))));

    const start = wrap(h(EditorPage));
    check('UI/ /editor: trang chọn ảnh mới từ máy', start.includes('Chỉnh sửa ảnh') && start.includes('type="file"') && start.includes('Chọn ảnh từ máy') && start.includes('Chọn từ thư viện'));
    check('UI/ /editor REAL: không có nhãn MOCK', !start.includes('mock-badge'));
    check('UI/ /editor MOCK: có nhãn MOCK (chế độ demo)', wrap(h(EditorPage), { upload: uploadMock }).includes('mock-badge'));
    const loading = wrap(h(Router.Routes, null, h(Router.Route, { path: '/editor/:imageId', element: h(EditorPage) })), { path: '/editor/img-1' });
    check('UI/ /editor/:imageId: đang tải ảnh đã lưu', loading.includes('Đang tải ảnh để chỉnh sửa'));
    const invalid = wrap(h(Router.Routes, null, h(Router.Route, { path: '/editor/:imageId', element: h(EditorPage) })), { path: '/editor/img-1', editor: { ...editorReal, mode: 'invalid', configError: { message: 'Thiếu cấu hình X' } } });
    check('UI/ cấu hình sai: báo lỗi, không chuyển MOCK', invalid.includes('Thiếu cấu hình X') && !invalid.includes('mock-badge'));

    const source = { raster: makeRaster(40, 30, uniq), name: 'anh-bien.jpg', sourceImageId: 'img-1' };
    const ws = wrap(h(EditorWorkspace, { source }));
    for (const label of ['Cắt', 'Xoay / Lật', 'Kích thước', 'Điều chỉnh', 'Bộ lọc']) check(`UI/thanh công cụ trái có "${label}"`, ws.includes(`<span>${label}</span>`));
    for (const label of ['Lưu ảnh', 'Tải xuống', 'Hoàn tác (Ctrl+Z)', 'Làm lại (Ctrl+Y)', 'Phóng to', 'Thu nhỏ', 'Vừa màn hình', 'Trước / Sau', 'Đặt lại tất cả', 'Quay lại']) check(`UI/có điều khiển "${label}"`, ws.includes(label));
    check('UI/thanh trên: tên ảnh + kích thước', ws.includes('anh-bien.jpg') && ws.includes('40 × 30 px'));
    check('UI/mặc định panel Điều chỉnh đủ 7 thanh trượt', (ws.match(/type="range"/g) || []).length === 7);
    check('UI/Undo/Redo bị khóa khi chưa có thao tác', /aria-label="Hoàn tác \(Ctrl\+Z\)"[^>]*disabled|disabled=""[^>]*aria-label="Hoàn tác/.test(ws));
    check('UI/canvas xem trước có nhãn truy cập', ws.includes('aria-label="Ảnh đang chỉnh sửa"'));
    const wsInvalidUpload = wrap(h(EditorWorkspace, { source }), { upload: { ...uploadReal, mode: 'invalid', configError: { message: 'Upload sai cấu hình' } } });
    check('UI/upload sai cấu hình: khóa nút Lưu, vẫn cho Tải xuống', wsInvalidUpload.includes('Upload sai cấu hình') && /disabled=""[^>]*aria-busy|<button type="button" class="btn btn--primary" disabled=""/.test(wsInvalidUpload));

    // Hồi quy review #2: lưu lỗi rồi ảnh đã đổi => ẩn "Thử lại" (sẽ gửi bản cũ)
    const { SaveStatus } = await load('/src/presentation/components/editor/SaveStatus.jsx');
    const errState = { phase: 'error', error: { message: 'Mạng lỗi', retryable: true, restartable: false } };
    const ss = (stale) => strip(renderToString(h(Router.MemoryRouter, null, h(SaveStatus, { preparing: false, state: errState, stale, onRetry() {}, onRestart() {}, onDismiss() {} }))));
    check('lưu lỗi/ảnh chưa đổi => có nút "Thử lại"', ss(false).includes('Thử lại'));
    check('lưu lỗi/ảnh ĐÃ đổi => ẩn "Thử lại", hướng dẫn lưu bản mới nhất', !ss(true).includes('Thử lại') && ss(true).includes('Lưu ảnh'));
    check('lưu thành công/chỉ hiện khi có imageId từ DONE', !strip(renderToString(h(Router.MemoryRouter, null, h(SaveStatus, { state: { phase: 'done', result: null } })))).includes('Đã lưu'));
    // Hồi quy review #1: hộp thoại tải xuống chỉ mount khi mở (không giữ kết quả mã hóa của bản cũ)
    check('tải xuống/hộp thoại đóng thì không render (không giữ file cũ)', !ws.includes('export-dialog'));
    check('tải xuống/hộp thoại chỉ mount khi mở', /\{exportOpen && \(/.test(fs.readFileSync(path.join(root, 'src/presentation/components/editor/EditorWorkspace.jsx'), 'utf8')));

    const nav = wrap(h(Header));
    check('UI/Sidebar có mục "Chỉnh sửa ảnh" tới /editor', nav.includes('href="/editor"') && nav.includes('Chỉnh sửa ảnh'));
    const cloudDoc = { imageId: 'img-9', status: 'DONE', provider: 'cloudinary', name: 'a.png', previewUrl: cloudUrl('img-9', 'thumb'), variants: { thumbnail: cloudUrl('img-9', 'thumb'), medium: cloudUrl('img-9', 'medium'), webp: cloudUrl('img-9') }, originalSize: 10, savedPercent: null, createdAt: new Date() };
    const tools = { canOpen: (img) => isOpenableImage(img, 'real'), onDownload() {}, busyId: null, error: null };
    const card = wrap(h(ImageCard, { image: cloudDoc, tools }));
    check('UI/thẻ Gallery: nút Chỉnh sửa tới /editor/img-9 + Tải xuống', card.includes('href="/editor/img-9"') && card.includes('Tải xuống'));
    check('UI/thẻ Gallery không có tools => không có nút (giữ nguyên hành vi cũ)', !wrap(h(ImageCard, { image: cloudDoc })).includes('/editor/'));
    check('UI/thẻ Google Drive => không có nút Chỉnh sửa', !wrap(h(ImageCard, { image: { ...cloudDoc, provider: 'google_drive' }, tools })).includes('/editor/'));
    const up = wrap(h(UploadPage), { path: '/upload' });
    check('UI/trang Upload có nút "Chỉnh sửa ảnh" tới /editor', up.includes('href="/editor"'));

    const appSrc = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
    const protectedBlock = appSrc.slice(appSrc.indexOf('<ProtectedRoute'), appSrc.indexOf('path="*"'));
    check('route/ /editor và /editor/:imageId nằm trong ProtectedRoute', protectedBlock.includes('path={ROUTES.editor}') && protectedBlock.includes('`${ROUTES.editor}/:imageId`'));
    check('route/Editor tải lazy', /lazy\(\(\) => import\('\.\/presentation\/pages\/EditorPage'\)/.test(appSrc));
  }

  // =================================================================================================
  // 11. An toàn: không CSS filter giả, không token/secret, không log credentials
  // =================================================================================================
  {
    const files = ['src/domain/editor/pixelOps.js', 'src/presentation/components/editor/EditorWorkspace.jsx', 'src/presentation/components/editor/EditorCanvas.jsx', 'src/presentation/components/editor/EditorPanels.jsx', 'src/styles/editor.css'];
    const text = files.map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
    check('pixel thật/không dùng CSS filter hay ctx.filter để "giả" chỉnh sửa', !/(^|[\s{;])filter\s*:\s*(brightness|contrast|saturate|grayscale|sepia|blur)\(/m.test(text) && !/ctx\.filter\s*=/.test(text));
    const net = ['src/application/usecases/loadEditableImage.js', 'src/app/createEditorServices.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
    check('mạng/Editor không tự gắn header Authorization hay đọc secret Cloudinary', !/headers\s*:|['"]Authorization['"]/.test(net.replace(/\/\/.*$/gm, '')) && !/api_secret|API_SECRET/.test(net));
    check('log/không ghi token, chữ ký hay secret ra console', !logged.some((l) => /token-|TOKEN-|Bearer|signature|api_secret/i.test(l)), logged.slice(0, 3).join(' | '));
    check('mạng/không gọi mạng thật (fetch/XHR toàn cục bị chặn)', globalNetCalls === 0, String(globalNetCalls));
  }
} catch (error) {
  failures.push(`lỗi không mong đợi: ${error?.stack || error}`);
} finally {
  await server.close();
}

out(`PASSED: ${passed}`);
out(`FAILED: ${failures.length}`);
for (const f of failures) out(`  ✗ ${f}`);
process.exit(failures.length ? 1 : 0);
