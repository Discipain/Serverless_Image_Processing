// Smoke test DEPLOY — chính sách Backend cho bản build (backendTarget.js), scripts/deploy.mjs (check / verify-dist / hosting từ chối sai),
// cấu hình Firebase Hosting (firebase.json) và Render Blueprint (render.yaml).
// KHÔNG gọi mạng, KHÔNG gọi Firebase CLI (mọi ca `hosting` đều dừng trước bước deploy), KHÔNG đọc credentials. Env/dist dùng thư mục TẠM ngoài repo.
// Dùng (từ thư mục gốc dự án): node tests/smoke/deploy-smoke.mjs .
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? '.');
const { checkRealBackendTarget } = await import(pathToFileURL(path.join(root, 'src/infrastructure/api/backendTarget.js')).href);

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));

// ---------- 1. checkRealBackendTarget ----------
const allowed = [
  ['http://localhost:8000', true],
  ['http://127.0.0.1:8000', true],
  ['http://[::1]:8000', true],
  ['https://localhost:8443', true],
  ['https://serverless-image-api.onrender.com', true],
  ['https://serverless-image-api.onrender.com', false],
  ['https://api.example.com/v1', false],
];
for (const [baseUrl, isDev] of allowed) check(`target/cho phép ${baseUrl} (isDev=${isDev})`, checkRealBackendTarget({ baseUrl, isDev }) === null);
const denied = [
  ['http://localhost:8000', false, /development/],
  ['http://127.0.0.1:8000', 'true', /development/],
  ['https://localhost:8443', null, /development/],
  ['http://api.example.com', true, /https/],
  ['http://api.example.com', false, /https/],
  ['http://localhost.evil.test', true, /https/],
  ['https://192.168.1.5', true, /địa chỉ IP/],
  ['https://8.8.8.8', false, /địa chỉ IP/],
  ['https://[2001:db8::1]', false, /địa chỉ IP/],
  ['https://intranet', false, /tên miền/],
  ['https://api.example.com?x=1', false, /query/],
  ['không phải url', false, /URL/],
];
for (const [baseUrl, isDev, re] of denied) {
  const msg = checkRealBackendTarget({ baseUrl, isDev });
  check(`target/từ chối ${baseUrl} (isDev=${isDev})`, typeof msg === 'string' && re.test(msg), msg ?? 'null');
  if (typeof msg === 'string') check(`target/thông báo không chứa URL (${baseUrl})`, !msg.includes(baseUrl) || baseUrl === 'không phải url');
}

// ---------- 2. scripts/deploy.mjs ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-smoke-'));
const TEAM = JSON.parse(fs.readFileSync(path.join(root, '.firebaserc'), 'utf8')).projects.default;
const GOOD = {
  VITE_FIREBASE_API_KEY: 'AIzaFakeKeyForSmokeTest000000000000000',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo-deploy-smoke.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo-deploy-smoke',
  VITE_FIREBASE_APP_ID: '1:000:web:000',
  VITE_CLOUDINARY_CLOUD_NAME: 'demo-cloud',
  VITE_CLOUDINARY_UPLOAD_PRESET: '',
  VITE_BACKEND_MODE: 'real',
  VITE_API_BASE_URL: 'https://serverless-image-api.onrender.com',
  VITE_UPLOAD_MODE: 'real',
  VITE_GALLERY_MODE: 'real',
};
let caseNo = 0;
function envDir(over = {}) {
  const dir = path.join(tmp, `env-${(caseNo += 1)}`);
  fs.mkdirSync(dir);
  const env = { ...GOOD, ...over };
  const text = Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join('\n');
  fs.writeFileSync(path.join(dir, '.env.production'), `${text}\n`);
  return dir;
}
const GOOD_INFO = {
  schema: 1, commit: 'a'.repeat(40), commitShort: 'aaaaaaa', branch: 'main', dirty: false, builtAt: '2026-12-01T00:00:00.000Z',
  mode: 'production', apiBaseUrl: GOOD.VITE_API_BASE_URL, firebaseProjectId: GOOD.VITE_FIREBASE_PROJECT_ID,
};
function distDir(extraJs = '', { map = false, info = GOOD_INFO } = {}) {
  const dir = path.join(tmp, `dist-${(caseNo += 1)}`);
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), `const a="${GOOD.VITE_API_BASE_URL}";const p="${GOOD.VITE_FIREBASE_PROJECT_ID}";${extraJs}`);
  if (map) fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js.map'), '{}');
  if (info) fs.writeFileSync(path.join(dir, 'build-info.json'), typeof info === 'string' ? info : JSON.stringify(info));
  return dir;
}
// PATH của tiến trình con CHỈ chứa thư mục có `git` (build-info.json cần commit) và KHÔNG BAO GIỜ chứa Firebase CLI:
// không ca kiểm thử nào có thể vô tình deploy thật.
const PATH_KEY = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
const exe = (dir, name) => ['', '.exe', '.cmd', '.bat'].some((ext) => fs.existsSync(path.join(dir, name + ext)));
const gitDir = (process.env[PATH_KEY] ?? '').split(path.delimiter).find((d) => d && exe(d, 'git')) ?? '';
if (gitDir && exe(gitDir, 'firebase')) {
  console.error('Thư mục chứa git cũng chứa Firebase CLI — dừng để tránh deploy ngoài ý muốn.');
  process.exit(2);
}
function run(args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  env[PATH_KEY] = gitDir;
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/deploy.mjs'), ...args], { cwd: root, encoding: 'utf8', env });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const ok = (label, r) => check(`deploy/${label} -> thành công`, r.code === 0, r.out.trim().split('\n').slice(-4).join(' | '));
const bad = (label, r, re) => {
  check(`deploy/${label} -> dừng (exit != 0)`, r.code !== 0, r.out.trim().split('\n').slice(-3).join(' | '));
  if (re) check(`deploy/${label} -> nêu nguyên nhân`, re.test(r.out), r.out.trim().split('\n').slice(-4).join(' | '));
  check(`deploy/${label} -> không in API key`, !r.out.includes(GOOD.VITE_FIREBASE_API_KEY));
};

ok('check cấu hình hợp lệ', run(['check', '--env-dir', envDir()]));
bad('check UPLOAD_MODE=mock', run(['check', '--env-dir', envDir({ VITE_UPLOAD_MODE: 'mock' })]), /VITE_UPLOAD_MODE/);
bad('check GALLERY_MODE trống', run(['check', '--env-dir', envDir({ VITE_GALLERY_MODE: '' })]), /VITE_GALLERY_MODE/);
bad('check BACKEND_MODE=mock', run(['check', '--env-dir', envDir({ VITE_BACKEND_MODE: 'mock' })]), /VITE_BACKEND_MODE/);
bad('check Backend localhost', run(['check', '--env-dir', envDir({ VITE_API_BASE_URL: 'http://localhost:8000' })]), /development/);
bad('check Backend http từ xa', run(['check', '--env-dir', envDir({ VITE_API_BASE_URL: 'http://api.example.com' })]), /https/);
bad('check Backend IP', run(['check', '--env-dir', envDir({ VITE_API_BASE_URL: 'https://10.1.2.3' })]), /địa chỉ IP/);
bad('check thiếu VITE_FIREBASE_API_KEY', run(['check', '--env-dir', envDir({ VITE_FIREBASE_API_KEY: undefined })]), /VITE_FIREBASE_API_KEY/);
bad('check thiếu cloud name', run(['check', '--env-dir', envDir({ VITE_CLOUDINARY_CLOUD_NAME: '' })]), /VITE_CLOUDINARY_CLOUD_NAME/);
bad('check có upload preset (unsigned)', run(['check', '--env-dir', envDir({ VITE_CLOUDINARY_UPLOAD_PRESET: 'p' })]), /UPLOAD_PRESET/);
bad('check có biến VITE_ bí mật', run(['check', '--env-dir', envDir({ VITE_CLOUDINARY_API_SECRET: 'x' })]), /bí mật/);
bad('check project chính thức của nhóm', run(['check', '--env-dir', envDir({ VITE_FIREBASE_PROJECT_ID: TEAM, VITE_FIREBASE_AUTH_DOMAIN: `${TEAM}.firebaseapp.com` })]), /CHÍNH THỨC/);
ok('check project nhóm + --allow-team-project', run(['check', '--allow-team-project', '--env-dir', envDir({ VITE_FIREBASE_PROJECT_ID: TEAM })]));
bad('tham số lạ', run(['check', '--bogus']), /không hợp lệ/);

const env0 = envDir();
ok('verify-dist hợp lệ', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir()]));
bad('verify-dist thiếu index.html', run(['verify-dist', '--env-dir', env0, '--dist-dir', path.join(tmp, 'khong-co')]), /index\.html/);
bad('verify-dist có private key', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('const k="-----BEGIN ' + 'PRIVATE KEY-----";')]), /bí mật/);
bad('verify-dist có "private_key":', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('const k={"private_key": 1};')]), /bí mật/);
bad('verify-dist có Backend localhost', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('const b="http://127.0.0.1:8000";')]), /localhost/);
bad('verify-dist có source map', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { map: true })]), /source map/);
bad('verify-dist build từ .env khác', run(['verify-dist', '--env-dir', envDir({ VITE_API_BASE_URL: 'https://khac.example.com' }), '--dist-dir', distDir()]), /VITE_API_BASE_URL/);
bad('verify-dist thiếu build-info.json (build không qua build:deploy)', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { info: null })]), /build-info\.json/);
bad('verify-dist build-info.json không phải JSON', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { info: '<!doctype html>' })]), /JSON/);
bad('verify-dist build-info có khóa lạ (thông tin cá nhân)', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { info: { ...GOOD_INFO, builtBy: 'someone' } })]), /khóa ngoài danh sách/);
bad('verify-dist build-info commit sai', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { info: { ...GOOD_INFO, commit: 'abc' } })]), /commit/);
bad('verify-dist build-info Backend khác cấu hình', run(['verify-dist', '--env-dir', env0, '--dist-dir', distDir('', { info: { ...GOOD_INFO, apiBaseUrl: 'https://khac.example.com' } })]), /apiBaseUrl/);
bad('hosting từ chối bản build DIRTY', run(['hosting', '--project', 'demo-deploy-smoke', '--env-dir', env0, '--dist-dir', distDir('', { info: { ...GOOD_INFO, dirty: true } })]), /DIRTY/);

// build THẬT (Vite) vào thư mục tạm: bundle production chứa Backend HTTPS, DEV=false, không có URL localhost Backend.
const builtDir = path.join(tmp, 'built');
const gitOut = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
const treeDirty = gitOut(['status', '--porcelain', '--untracked-files=no']).length > 0;
if (treeDirty) {
  // Working tree đang có thay đổi chưa commit: build chính thức phải từ chối (không ghi commit sai lệch vào build-info.json).
  bad('build từ working tree chưa commit (không --allow-dirty)', run(['build', '--env-dir', env0, '--dist-dir', path.join(tmp, 'built-dirty')]), /chưa commit/);
}
const built = run(['build', '--allow-dirty', '--env-dir', env0, '--dist-dir', builtDir]);
ok('build (check -> vite build -> build-info.json -> verify-dist)', built);
if (built.code === 0) {
  const js = fs.readdirSync(path.join(builtDir, 'assets')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(builtDir, 'assets', f), 'utf8')).join('\n');
  check('build/bundle chứa VITE_API_BASE_URL HTTPS và DEV=false', js.includes(GOOD.VITE_API_BASE_URL) && /DEV:!1/.test(js));
  check('build/bundle không chứa http://localhost:8000', !js.includes('http://localhost:8000'));
  const infoText = fs.readFileSync(path.join(builtDir, 'build-info.json'), 'utf8');
  const info = JSON.parse(infoText);
  check('build-info/đúng tập khóa', JSON.stringify(Object.keys(info)) === JSON.stringify(Object.keys(GOOD_INFO)), Object.keys(info).join(','));
  check('build-info/commit = HEAD, commitShort, branch', info.commit === gitOut(['rev-parse', 'HEAD']) && info.commitShort === info.commit.slice(0, 7) && info.branch === (gitOut(['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD'));
  check('build-info/dirty phản ánh working tree', info.dirty === treeDirty);
  check('build-info/Backend + project + mode đúng cấu hình', info.apiBaseUrl === GOOD.VITE_API_BASE_URL && info.firebaseProjectId === GOOD.VITE_FIREBASE_PROJECT_ID && info.mode === 'production');
  check('build-info/builtAt là thời điểm ISO UTC gần đây', /Z$/.test(info.builtAt) && Math.abs(Date.now() - Date.parse(info.builtAt)) < 10 * 60_000);
  const user = os.userInfo().username;
  check('build-info/không chứa thông tin cá nhân (user, máy, đường dẫn, email) hay API key',
    !infoText.includes(os.hostname()) && !(user && infoText.includes(user)) && !infoText.includes(root) && !/@/.test(infoText) && !infoText.includes(GOOD.VITE_FIREBASE_API_KEY));
}
const teamBuildDir = path.join(tmp, 'built-team');
bad('build project nhóm thiếu --allow-team-project (dừng TRƯỚC khi build)', run(['build', '--env-dir', envDir({ VITE_FIREBASE_PROJECT_ID: TEAM }), '--dist-dir', teamBuildDir]), /CHÍNH THỨC/);
check('build/project nhóm bị từ chối: không tạo dist', !fs.existsSync(teamBuildDir));

const dist0 = distDir();
bad('hosting thiếu --project (không gọi Firebase CLI)', run(['hosting', '--env-dir', env0, '--dist-dir', dist0]), /--project/);
bad('hosting --project sai định dạng', run(['hosting', '--project', 'Bad_Project!', '--env-dir', env0, '--dist-dir', dist0]), /--project/);
bad('hosting lên project chính thức của nhóm', run(['hosting', '--project', TEAM, '--env-dir', env0, '--dist-dir', dist0]), /CHÍNH THỨC/);

// ---------- 3. firebase.json ----------
const fb = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
check('hosting/public = dist', fb.hosting?.public === 'dist');
check('hosting/React Router: rewrite ** -> /index.html', fb.hosting?.rewrites?.some((r) => r.source === '**' && r.destination === '/index.html'));
const hdr = (fb.hosting?.headers ?? []).flatMap((h) => h.headers.map((x) => x.key));
check('hosting/có header bảo mật (nosniff, Referrer-Policy, X-Frame-Options)', ['X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options'].every((k) => hdr.includes(k)));
check('hosting/không có Cache-Control trùng lặp', hdr.filter((k) => k === 'Cache-Control').length <= 1);

// ---------- 4. render.yaml (đọc dạng văn bản, không cần thư viện YAML) ----------
const ry = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
const envBlock = (key) => (ry.match(new RegExp(`- key: ${key}\\n((?:\\s{8}.*\\n?)*)`)) ?? [])[1] ?? '';
check('render/plan free', /^\s+plan: free$/m.test(ry));
check('render/rootDir backend', /^\s+rootDir: backend$/m.test(ry));
check('render/start uvicorn trên $PORT, host 0.0.0.0', /startCommand: uvicorn app\.main:app --host 0\.0\.0\.0 --port \$PORT/.test(ry));
check('render/build cài requirements.txt', /buildCommand:.*pip install -r requirements\.txt/.test(ry));
check('render/health check /health', /healthCheckPath: \/health/.test(ry));
check('render/không auto deploy', /autoDeploy: false/.test(ry));
const corsValue = (envBlock('CORS_ALLOWED_ORIGINS').match(/value: (\S+)/) ?? [])[1] ?? '';
check('render/CORS đúng 4 origin: Hosting nhóm (https) + Vite dev localhost', corsValue === 'https://image-processing-project-ea23d.web.app,https://image-processing-project-ea23d.firebaseapp.com,http://localhost:5173,http://127.0.0.1:5173', corsValue);
check('render/FIREBASE_PROJECT_ID trùng project Hosting của nhóm', /value: image-processing-project-ea23d(?: |$)/.test(envBlock('FIREBASE_PROJECT_ID')));
for (const k of ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
  check(`render/${k}: sync false, không có value trong Git`, /sync: false/.test(envBlock(k)) && !/value:/.test(envBlock(k)));
}
check('render/service account qua Secret File /etc/secrets', /FIREBASE_CREDENTIALS_FILE\n\s+value: \/etc\/secrets\/firebase-admin\.json/.test(ry));
check('render/signed upload bật, confirm signed', /CLOUDINARY_CONFIRM_MODE\n\s+value: signed/.test(ry) && /CLOUDINARY_SIGNED_UPLOAD_ENABLED\n\s+value: "true"/.test(ry));
check('render/IMAGE_STORE firestore (không memory)', /IMAGE_STORE\n\s+value: firestore/.test(ry));
check('render/không có wildcard CORS hay bí mật dạng chuỗi', !/\*/.test(ry.replace(/^\s*#.*$/gm, '')) && !/BEGIN PRIVATE KEY|api_secret\s*[:=]/i.test(ry));

// ---------- 5. package.json + .gitignore ----------
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
check('package/dev:fullstack giữ nguyên', pkg.scripts['dev:fullstack'] === 'node scripts/dev-fullstack.mjs');
check('package/build:deploy = deploy.mjs build (check -> vite build -> verify-dist, cờ áp dụng cho mọi bước)', pkg.scripts['build:deploy'] === 'node scripts/deploy.mjs build');
const gi = spawnSync('git', ['check-ignore', '-q', '.env.production.local'], { cwd: root });
check('gitignore/.env.production.local bị chặn', gi.status === 0);
const gi2 = spawnSync('git', ['check-ignore', '-q', 'env.production.example'], { cwd: root });
check('gitignore/env.production.example được theo dõi', gi2.status === 1);

fs.rmSync(tmp, { recursive: true, force: true });
for (const f of failures) console.log(`  ✗ ${f}`);
console.log(`PASSED: ${passed}`);
console.log(`FAILED: ${failures.length}`);
process.exit(failures.length ? 1 : 0);
