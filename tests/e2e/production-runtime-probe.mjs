#!/usr/bin/env node
// Kiểm tra RUNTIME bản deploy bằng Chrome headless: đọc giá trị thật mà các Context Provider (Auth, Upload, Gallery, Admin, Editor) nhận khi trang chạy,
// không chỉ kiểm tra HTTP 200. Tùy chọn đối chiếu sha256 của bundle mà website phục vụ với dist/ đã build.
//
//   node tests/e2e/production-runtime-probe.mjs <url> [<url> ...] [--dist dist] [--wait-ms 6000]
//   npm run verify:production -- --dist dist          (mặc định: https://image-processing-project-ea23d.web.app và .firebaseapp.com)
//
// Cách đọc: cài một hook __REACT_DEVTOOLS_GLOBAL_HOOK__ tối thiểu TRƯỚC khi trang tải (React production vẫn báo commit cho hook này), rồi duyệt
// cây Fiber lấy các `value` của Provider có trường `mode`. Không đăng nhập, không gửi request tới Backend, không đọc token, cookie hay storage;
// chỉ in mode / isMock / configError (thông báo đã được ứng dụng thiết kế để không chứa giá trị cấu hình).
//
// Đạt khi, với MỌI URL: Auth = firebase; Upload, Gallery, Admin, Editor = real; không module nào isMock hay có configError; trang không hiện
// "Lỗi cấu hình"; website có /build-info.json hợp lệ (commit, nhánh, thời điểm build, Backend — do npm run build:deploy ghi), không DIRTY;
// và (nếu có --dist) mọi script /assets/*.js của trang trùng sha256 với dist/ VÀ build-info.json trùng commit + thời điểm build của dist/.
// Cần Chrome hoặc Edge: đặt CHROME_PATH, hoặc để script tự tìm ở vị trí cài đặt chuẩn. Exit code 0 = đạt, 1 = không đạt, 2 = lỗi môi trường.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_URLS = ['https://image-processing-project-ea23d.web.app/', 'https://image-processing-project-ea23d.firebaseapp.com/'];
// Nhận diện module theo hàm nó cung cấp (ổn định hơn tên Context, vốn bị minify).
const MODULES = [
  ['Auth', 'login', 'firebase'],
  ['Upload', 'uploadImage', 'real'],
  ['Gallery', 'listPage', 'real'],
  ['Admin', 'getStats', 'real'],
  ['Editor', 'loadImage', 'real'],
];
const CONFIG_ERROR_TEXT = /Lỗi cấu hình|chưa dùng được|INT-3B|chỉ chạy trong môi trường development|chỉ hỗ trợ Backend localhost/;

function parseArgs(argv) {
  const opts = { urls: [], dist: null, waitMs: 6000 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dist') opts.dist = path.resolve(argv[++i] ?? '');
    else if (a === '--wait-ms') opts.waitMs = Number(argv[++i]);
    else if (/^https?:\/\//.test(a)) opts.urls.push(a);
    else throw new Error(`Tham số không hợp lệ: ${a}`);
  }
  if (opts.urls.length === 0) opts.urls = DEFAULT_URLS;
  if (!Number.isFinite(opts.waitMs) || opts.waitMs < 500) throw new Error('--wait-ms phải >= 500');
  return opts;
}

function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env) return fs.existsSync(env) ? env : null;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    ...pf.map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...pf.map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(chromePath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-probe-'));
  const proc = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--disable-gpu', '--no-first-run',
    '--no-default-browser-check', '--disk-cache-size=1', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = null;
  for (let i = 0; i < 100 && !port; i += 1) {
    await sleep(100);
    if (fs.existsSync(portFile)) port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]) || null;
  }
  if (!port) throw new Error('Chrome không mở cổng DevTools.');
  let target = null;
  for (let i = 0; i < 50 && !target; i += 1) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await sleep(100); }
  }
  if (!target) throw new Error('Không tìm thấy tab Chrome.');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((resolve) => { const id = (seq += 1); pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const close = async () => {
    try { ws.close(); } catch { /* đã đóng */ }
    proc.kill();
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome còn giữ file tạm */ }
  };
  return { send, close };
}

const HOOK = `window.__runtimeProbeRoots = new Set();
window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, isDisabled: false,
  inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
  onCommitFiberRoot(id, root) { window.__runtimeProbeRoots.add(root); }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {} };`;

const READ = `(() => {
  const providers = []; const seen = new Set();
  for (const root of window.__runtimeProbeRoots) {
    const stack = [root.current];
    while (stack.length) {
      const f = stack.pop(); if (!f) continue;
      const v = f.memoizedProps && f.memoizedProps.value;
      if (v && typeof v === 'object' && 'mode' in v && !seen.has(v)) {
        seen.add(v);
        providers.push({ fns: Object.keys(v).filter((k) => typeof v[k] === 'function'), mode: String(v.mode),
          isMock: v.isMock === true, configError: v.configError && typeof v.configError.message === 'string' ? v.configError.message : null });
      }
      if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child);
    }
  }
  return JSON.stringify({ roots: window.__runtimeProbeRoots.size, providers, text: document.body ? document.body.innerText.slice(0, 5000) : '',
    scripts: [...document.scripts].map((s) => s.src).filter(Boolean), path: location.pathname });
})()`;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Đọc /build-info.json do npm run build:deploy ghi. Firebase rewrite trả index.html cho file không tồn tại => không phải JSON => null. */
async function fetchBuildInfo(pageUrl) {
  try {
    const res = await fetch(new URL('/build-info.json', pageUrl), { cache: 'no-store' });
    if (!res.ok) return null;
    const info = JSON.parse(await res.text());
    return info && /^[0-9a-f]{40}$/.test(String(info.commit)) ? info : null;
  } catch {
    return null;
  }
}

async function compareWithDist(scripts, distDir) {
  const problems = [];
  const lines = [];
  for (const src of scripts) {
    const u = new URL(src);
    if (!u.pathname.startsWith('/assets/')) continue;
    const name = path.basename(u.pathname);
    const local = path.join(distDir, 'assets', name);
    const remote = sha256(Buffer.from(await (await fetch(src, { cache: 'no-store' })).arrayBuffer()));
    if (!fs.existsSync(local)) {
      problems.push(`${name}: website phục vụ bundle KHÔNG có trong dist/ (bản khác đang chạy)`);
      continue;
    }
    const mine = sha256(fs.readFileSync(local));
    lines.push(`${name} sha256 ${remote.slice(0, 16)}… ${remote === mine ? '= dist' : '≠ dist ' + mine.slice(0, 16) + '…'}`);
    if (remote !== mine) problems.push(`${name}: sha256 khác dist/`);
  }
  if (lines.length === 0) problems.push('Không thấy script /assets/*.js nào để đối chiếu.');
  return { problems, lines };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const chromePath = findChrome();
  if (!chromePath) {
    console.error('Không tìm thấy Chrome/Edge. Đặt biến CHROME_PATH trỏ tới file chạy của trình duyệt.');
    process.exit(2);
  }
  const browser = await launch(chromePath);
  let failed = 0;
  try {
    await browser.send('Network.enable');
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true });
    await browser.send('Page.enable');
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
    for (const url of opts.urls) {
      await browser.send('Page.navigate', { url });
      await sleep(opts.waitMs);
      const r = await browser.send('Runtime.evaluate', { expression: READ, returnByValue: true });
      const data = JSON.parse(r.result?.result?.value ?? '{}');
      const problems = [];
      console.log(`\n=== ${url}  (trang: ${data.path ?? '?'})`);
      console.log(`  script: ${(data.scripts ?? []).map((s) => new URL(s).pathname).join(', ') || '(không có)'}`);
      if (!data.roots) problems.push('React chưa render (không có fiber root).');
      for (const [label, fn, expected] of MODULES) {
        const found = (data.providers ?? []).filter((p) => p.fns.includes(fn));
        if (found.length === 0) {
          problems.push(`${label}: không tìm thấy Provider.`);
          console.log(`  ✗ ${label.padEnd(8)} không tìm thấy`);
          continue;
        }
        for (const p of found) {
          const ok = p.mode === expected && !p.isMock && !p.configError;
          console.log(`  ${ok ? '✓' : '✗'} ${label.padEnd(8)} mode=${p.mode} isMock=${p.isMock}${p.configError ? ` configError="${p.configError}"` : ''}`);
          if (!ok) problems.push(`${label}: cần mode=${expected}, không MOCK, không lỗi cấu hình.`);
        }
      }
      // Gallery "thiếu hàm" (mode invalid) vẫn có trường mode: bắt thêm Provider invalid không có hàm nào.
      for (const p of data.providers ?? []) {
        if (p.fns.length === 0 && (p.mode !== 'real' || p.configError)) {
          console.log(`  ✗ (module) mode=${p.mode}${p.configError ? ` configError="${p.configError}"` : ''}`);
          problems.push(`Một Provider đang mode=${p.mode}.`);
        }
      }
      if (CONFIG_ERROR_TEXT.test(data.text ?? '')) problems.push('Trang đang hiển thị thông báo lỗi cấu hình.');
      const info = await fetchBuildInfo(url);
      if (info) {
        console.log(`  build-info: commit ${info.commitShort} (${info.branch}${info.dirty ? ', DIRTY' : ''}) build ${info.builtAt} Backend ${info.apiBaseUrl}`);
        if (info.dirty) problems.push('build-info.json: bản đang chạy được build từ working tree chưa commit.');
      } else {
        problems.push('Website không có build-info.json hợp lệ: bản đang chạy KHÔNG được build bằng npm run build:deploy.');
      }
      if (opts.dist) {
        const cmp = await compareWithDist(data.scripts ?? [], opts.dist);
        for (const line of cmp.lines) console.log(`  ${line}`);
        problems.push(...cmp.problems);
        const localInfoPath = path.join(opts.dist, 'build-info.json');
        const localInfo = fs.existsSync(localInfoPath) ? JSON.parse(fs.readFileSync(localInfoPath, 'utf8')) : null;
        if (!localInfo) problems.push('dist/ không có build-info.json để đối chiếu.');
        else if (info && (info.commit !== localInfo.commit || info.builtAt !== localInfo.builtAt)) {
          problems.push(`build-info.json khác dist/: website commit ${info.commitShort} build ${info.builtAt}, dist/ commit ${localInfo.commitShort} build ${localInfo.builtAt}.`);
        }
      }
      if (problems.length) {
        failed += 1;
        for (const p of problems) console.log(`  ! ${p}`);
      } else {
        console.log('  => ĐẠT: Auth firebase; Upload, Gallery, Admin, Editor REAL' + (opts.dist ? '; bundle trùng dist/' : ''));
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`\nKẾT QUẢ: ${opts.urls.length - failed}/${opts.urls.length} URL đạt.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`Lỗi: ${e?.message ?? e}`);
  process.exit(2);
});
