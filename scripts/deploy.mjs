#!/usr/bin/env node
// Công cụ deploy Frontend (Firebase Hosting) — chỉ làm những bước tự động hóa được; đăng nhập/nhập credentials do người dùng làm.
// Hướng dẫn đầy đủ: docs/DEPLOYMENT.md
//
//   node scripts/deploy.mjs check                       # kiểm tra .env.production.local (hoặc --mode <m>) trước khi build
//   node scripts/deploy.mjs build                       # check -> vite build (mode production) -> ghi dist/build-info.json -> verify-dist
//                                                       # (npm run build:deploy). Từ chối khi working tree có thay đổi chưa commit, trừ --allow-dirty.
//   node scripts/deploy.mjs verify-dist                 # kiểm tra dist/ sau khi build: đúng Backend HTTPS, không lộ bí mật
//   node scripts/deploy.mjs hosting --project <id>      # verify-dist rồi `firebase deploy --only hosting --project <id>`
//
// Nguyên tắc:
//   - Bản deploy chỉ chạy REAL. Thiếu/sai cấu hình => dừng, KHÔNG tự chuyển sang MOCK.
//   - Không in giá trị cấu hình (chỉ tên biến), không đọc/ghi credentials.
//   - KHÔNG BAO GIỜ deploy lên project mặc định của nhóm (.firebaserc "default") nếu không có --allow-team-project
//     (chỉ dùng khi nhóm trưởng đã đồng ý). `hosting` luôn bắt buộc --project tường minh.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const CLOUD_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/; // = CLOUD_NAME_PATTERN (src/domain/models/uploadAuthorization.js)
const REQUIRED_FIREBASE = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID'];
// Tên biến VITE_* gợi ý bí mật: bị nhúng vào bundle công khai nên cấm tuyệt đối.
const SECRET_NAME_RE = /SECRET|PRIVATE|PASSWORD|SERVICE_ACCOUNT|CREDENTIAL|TOKEN|API_SECRET|CLOUDINARY_API_KEY/i;
// Dấu hiệu bí mật trong bundle đã build.
const SECRET_CONTENT_RES = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /"private_key"\s*:/, /"client_secret"\s*:/, /CLOUDINARY_API_SECRET/, /api_secret\s*[:=]\s*["'][^"']+/i];

const { readBackendConfig } = await import(pathToFileURL(path.join(ROOT, 'src/infrastructure/api/backendConfig.js')).href);
const { checkRealBackendTarget } = await import(pathToFileURL(path.join(ROOT, 'src/infrastructure/api/backendTarget.js')).href);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, mode: 'production', project: null, allowTeamProject: false, allowDirty: false, envDir: ROOT, distDir: path.join(ROOT, 'dist') };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--mode') opts.mode = rest[++i] ?? '';
    else if (a === '--project') opts.project = rest[++i] ?? '';
    else if (a === '--allow-team-project') opts.allowTeamProject = true;
    else if (a === '--allow-dirty') opts.allowDirty = true; // build thử từ working tree có thay đổi chưa commit (ghi dirty: true)
    else if (a === '--env-dir') opts.envDir = path.resolve(rest[++i] ?? ''); // chỉ để kiểm thử (tests/smoke/deploy-smoke.mjs)
    else if (a === '--dist-dir') opts.distDir = path.resolve(rest[++i] ?? ''); // chỉ để kiểm thử
    else throw new Error(`Tham số không hợp lệ: ${a}`);
  }
  if (!['check', 'build', 'verify-dist', 'hosting'].includes(command)) {
    throw new Error('Lệnh phải là: check | build | verify-dist | hosting (xem đầu file scripts/deploy.mjs).');
  }
  if (!/^[a-z0-9-]+$/i.test(opts.mode)) throw new Error('--mode chỉ gồm chữ, số, dấu gạch ngang.');
  return opts;
}

function teamProjectId() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, '.firebaserc'), 'utf8'))?.projects?.default ?? null;
  } catch {
    return null;
  }
}

async function loadModeEnv(mode, envDir) {
  const { loadEnv } = await import('vite');
  return loadEnv(mode, envDir, 'VITE_');
}

/** Kiểm tra cấu hình build deploy. Trả về { errors, env, baseUrl }. Không in giá trị. */
async function checkEnv({ mode, allowTeamProject, envDir }) {
  const env = await loadModeEnv(mode, envDir);
  const errors = [];
  const v = (k) => (typeof env[k] === 'string' ? env[k].trim() : '');

  for (const k of REQUIRED_FIREBASE) if (!v(k)) errors.push(`Thiếu ${k} (Firebase Web App config).`);
  if (v('VITE_FIREBASE_PROJECT_ID') && !PROJECT_ID_RE.test(v('VITE_FIREBASE_PROJECT_ID'))) errors.push('VITE_FIREBASE_PROJECT_ID không đúng định dạng project ID.');
  const team = teamProjectId();
  if (team && v('VITE_FIREBASE_PROJECT_ID') === team && !allowTeamProject) {
    errors.push('VITE_FIREBASE_PROJECT_ID đang là project CHÍNH THỨC của nhóm (.firebaserc default). Chỉ dùng khi nhóm trưởng đã đồng ý, kèm --allow-team-project.');
  }

  for (const k of ['VITE_UPLOAD_MODE', 'VITE_GALLERY_MODE', 'VITE_BACKEND_MODE']) {
    if (v(k).toLowerCase() !== 'real') errors.push(`${k} phải là "real" cho bản deploy (không deploy MOCK).`);
  }
  const backend = readBackendConfig(env);
  let baseUrl = null;
  if (backend.mode === 'real') {
    const problem = checkRealBackendTarget({ baseUrl: backend.baseUrl, isDev: false });
    if (problem) errors.push(problem);
    else baseUrl = backend.baseUrl;
  } else if (backend.mode === 'invalid') {
    errors.push(backend.configError.message);
  }

  if (!CLOUD_NAME_RE.test(v('VITE_CLOUDINARY_CLOUD_NAME'))) errors.push('Thiếu hoặc sai VITE_CLOUDINARY_CLOUD_NAME.');
  if (v('VITE_CLOUDINARY_UPLOAD_PRESET')) errors.push('VITE_CLOUDINARY_UPLOAD_PRESET phải để TRỐNG (bản deploy chỉ dùng signed upload).');

  for (const k of Object.keys(env)) {
    if (SECRET_NAME_RE.test(k) && v(k)) errors.push(`${k} trông như bí mật — biến VITE_* bị nhúng vào bundle công khai, hãy xóa.`);
  }
  return { errors, env, baseUrl };
}

// ---------- build-info.json: bản deploy tự khai báo nó được build từ đâu ----------
// CHỈ thông tin kỹ thuật công khai: commit, nhánh, trạng thái working tree, thời điểm (UTC), mode, Backend URL, Firebase project ID.
// KHÔNG có tên/email người build, tên máy, đường dẫn, biến môi trường khác hay secret.
const BUILD_INFO_FILE = 'build-info.json';
const BUILD_INFO_KEYS = ['schema', 'commit', 'commitShort', 'branch', 'dirty', 'builtAt', 'mode', 'apiBaseUrl', 'firebaseProjectId'];

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

function readGitState() {
  const commit = git(['rev-parse', 'HEAD']);
  if (!commit || !/^[0-9a-f]{40}$/.test(commit)) return null;
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  const status = git(['status', '--porcelain', '--untracked-files=no']);
  return { commit, branch, dirty: status === null ? true : status.length > 0 };
}

function makeBuildInfo({ gitState, mode, baseUrl, env }) {
  return {
    schema: 1,
    commit: gitState.commit,
    commitShort: gitState.commit.slice(0, 7),
    branch: gitState.branch,
    dirty: gitState.dirty,
    builtAt: new Date().toISOString(),
    mode,
    apiBaseUrl: baseUrl,
    firebaseProjectId: env.VITE_FIREBASE_PROJECT_ID?.trim() ?? null,
  };
}

/** Kiểm tra build-info.json: đủ khóa, KHÔNG có khóa lạ, commit hợp lệ, Backend trùng cấu hình deploy. */
function validateBuildInfo(info, { baseUrl, projectId } = {}) {
  const errors = [];
  if (!info || typeof info !== 'object' || Array.isArray(info)) return ['build-info.json không phải object JSON.'];
  const keys = Object.keys(info);
  const extra = keys.filter((k) => !BUILD_INFO_KEYS.includes(k));
  const missing = BUILD_INFO_KEYS.filter((k) => !keys.includes(k));
  if (extra.length) errors.push(`build-info.json có khóa ngoài danh sách cho phép: ${extra.join(', ')}.`);
  if (missing.length) errors.push(`build-info.json thiếu: ${missing.join(', ')}.`);
  if (!/^[0-9a-f]{40}$/.test(String(info.commit))) errors.push('build-info.json: commit không phải SHA-1 40 ký tự.');
  if (typeof info.dirty !== 'boolean') errors.push('build-info.json: dirty phải là boolean.');
  if (Number.isNaN(Date.parse(info.builtAt))) errors.push('build-info.json: builtAt không phải thời điểm ISO.');
  if (baseUrl && info.apiBaseUrl !== baseUrl) errors.push('build-info.json: apiBaseUrl khác VITE_API_BASE_URL của cấu hình deploy.');
  if (projectId && info.firebaseProjectId !== projectId) errors.push('build-info.json: firebaseProjectId khác VITE_FIREBASE_PROJECT_ID.');
  return errors;
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

/** Kiểm tra dist/ đã build bằng đúng cấu hình deploy và không chứa bí mật. */
function verifyDist({ env, baseUrl }, distDir) {
  const errors = [];
  if (!fs.existsSync(path.join(distDir, 'index.html'))) return ['Chưa có dist/index.html. Chạy: npm run build:deploy'];
  const files = listFiles(distDir).filter((f) => /\.(js|html|css|json|map|txt)$/i.test(f));
  const text = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  if (files.some((f) => f.endsWith('.map'))) errors.push('dist/ chứa source map (.map) — không deploy source map.');
  for (const re of SECRET_CONTENT_RES) if (re.test(text)) errors.push(`dist/ chứa nội dung giống bí mật (mẫu ${re.source.slice(0, 30)}…). Dừng deploy.`);
  if (baseUrl && !text.includes(baseUrl)) errors.push('dist/ không chứa VITE_API_BASE_URL của cấu hình deploy — có thể dist/ được build từ .env khác. Chạy lại: npm run build:deploy');
  const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (projectId && !text.includes(projectId)) errors.push('dist/ không chứa VITE_FIREBASE_PROJECT_ID của cấu hình deploy. Chạy lại: npm run build:deploy');
  if (/https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+/.test(text.replace(/http:\/\/localhost:<cổng>/g, ''))) {
    errors.push('dist/ chứa URL Backend localhost — bản deploy không được trỏ về localhost.');
  }
  const infoPath = path.join(distDir, BUILD_INFO_FILE);
  if (!fs.existsSync(infoPath)) {
    errors.push(`dist/ thiếu ${BUILD_INFO_FILE} — chỉ deploy bản build bằng: npm run build:deploy`);
  } else {
    let info = null;
    try { info = JSON.parse(fs.readFileSync(infoPath, 'utf8')); } catch { errors.push(`${BUILD_INFO_FILE} không phải JSON hợp lệ.`); }
    if (info) errors.push(...validateBuildInfo(info, { baseUrl, projectId }));
  }
  return errors;
}

function fail(title, errors) {
  console.error(`\n✗ ${title}`);
  for (const e of errors) console.error(`  - ${e}`);
  console.error('\nXem docs/DEPLOYMENT.md. Không có bước nào được tự chuyển sang MOCK.\n');
  process.exit(1);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const checked = await checkEnv(opts);
  if (checked.errors.length) fail(`Cấu hình deploy (mode "${opts.mode}": .env.${opts.mode}.local / .env.${opts.mode} / .env.local) chưa hợp lệ:`, checked.errors);
  if (opts.command === 'check') {
    console.log(`✓ Cấu hình deploy hợp lệ (mode "${opts.mode}"): REAL toàn bộ, Backend HTTPS, Firebase Auth thật, signed upload.`);
    return;
  }
  if (opts.command === 'build') {
    const gitState = readGitState();
    if (!gitState) fail('Không đọc được commit Git.', ['build:deploy phải chạy trong repo Git để ghi commit vào build-info.json.']);
    if (gitState.dirty && !opts.allowDirty) {
      fail('Working tree có thay đổi chưa commit.', ['Bản deploy phải build từ commit đã push (để build-info.json chỉ đúng mã nguồn). Commit/stash rồi chạy lại, hoặc --allow-dirty để build thử.']);
    }
    console.log(`✓ Cấu hình deploy hợp lệ (mode "${opts.mode}"). Build commit ${gitState.commit.slice(0, 7)} (${gitState.branch}${gitState.dirty ? ', DIRTY' : ''}) vào ${path.relative(ROOT, opts.distDir) || '.'}/ ...`);
    const { build } = await import('vite');
    await build({ root: ROOT, mode: opts.mode, envDir: opts.envDir, build: { outDir: opts.distDir, emptyOutDir: true, sourcemap: false } });
    const info = makeBuildInfo({ gitState, mode: opts.mode, baseUrl: checked.baseUrl, env: checked.env });
    fs.writeFileSync(path.join(opts.distDir, BUILD_INFO_FILE), `${JSON.stringify(info, null, 2)}\n`);
  }

  const distErrors = verifyDist(checked, opts.distDir);
  if (distErrors.length) fail('dist/ chưa sẵn sàng để deploy:', distErrors);
  if (opts.command === 'verify-dist' || opts.command === 'build') {
    console.log('✓ dist/ đúng cấu hình deploy và không chứa bí mật.');
    return;
  }

  // hosting
  if (!opts.project) fail('Thiếu --project.', ['Luôn chỉ định project tường minh: npm run deploy:hosting -- --project <project-id-đã-được-cấp-quyền>']);
  if (!PROJECT_ID_RE.test(opts.project)) fail('--project không hợp lệ.', ['Project ID chỉ gồm chữ thường, số, dấu gạch ngang (6-30 ký tự).']);
  const team = teamProjectId();
  if (team && opts.project === team && !opts.allowTeamProject) {
    fail('Từ chối deploy lên project CHÍNH THỨC của nhóm.', ['Cần nhóm trưởng đồng ý, sau đó chạy lại kèm --allow-team-project.']);
  }
  if (opts.project !== checked.env.VITE_FIREBASE_PROJECT_ID?.trim()) {
    console.warn('! Hosting project khác VITE_FIREBASE_PROJECT_ID: nhớ thêm tên miền Hosting vào Firebase Auth > Settings > Authorized domains của project xác thực.');
  }
  const info = JSON.parse(fs.readFileSync(path.join(opts.distDir, BUILD_INFO_FILE), 'utf8'));
  if (info.dirty) fail('Từ chối deploy bản build DIRTY.', ['dist/ được build từ working tree chưa commit. Commit rồi chạy lại npm run build:deploy.']);
  console.log(`→ Deploy commit ${info.commitShort} (${info.branch}), build lúc ${info.builtAt}, Backend ${info.apiBaseUrl}`);
  console.log(`→ firebase deploy --only hosting --project ${opts.project}`);
  const r = spawnSync('firebase', ['deploy', '--only', 'hosting', '--project', opts.project], { cwd: ROOT, stdio: 'inherit', shell: IS_WIN });
  if (r.error) fail('Không chạy được Firebase CLI.', [`${r.error.message}. Cài: npm install -g firebase-tools, rồi firebase login.`]);
  process.exit(r.status ?? 1);
}

main().catch((e) => fail('Lỗi không mong đợi.', [e?.message ?? String(e)]));
