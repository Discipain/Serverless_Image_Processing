#!/usr/bin/env node
// Khởi động Fullstack REAL bằng một lệnh: Backend FastAPI (cổng 8000) + Frontend Vite (cổng 5173).
//
//   npm run dev:fullstack                    # đọc .env.local (Vite mode "development") + backend/.env
//   npm run dev:fullstack -- --mode e2e      # đọc .env.e2e.local thay cho .env.local
//   npm run dev:fullstack -- --check         # chỉ kiểm tra dependencies và cấu hình, không khởi động
//   npm run dev:fullstack -- --self-test     # khởi động, kiểm tra hai server phản hồi, rồi tự dừng
//
// Nguyên tắc:
//   - Chỉ chạy REAL. Cấu hình thiếu/sai => báo lỗi và thoát, KHÔNG tự chuyển sang MOCK.
//   - Không in giá trị bí mật (API secret, private key); chỉ in có/không.
//   - Ctrl+C dừng cả hai server (Windows: taskkill /T cho cả cây tiến trình).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = path.join(ROOT, 'backend');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const BE_PORT = 8000;
const FE_PORT = 5173;
const FE_ORIGIN = `http://localhost:${FE_PORT}`;
const IS_WIN = process.platform === 'win32';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// ---------- tham số ----------
function parseArgs(argv) {
  const opts = { mode: 'development', check: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode') opts.mode = argv[++i] ?? '';
    else if (a.startsWith('--mode=')) opts.mode = a.slice(7);
    else if (a === '--check') opts.check = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Tham số không hợp lệ: ${a}`);
  }
  if (!/^[a-z0-9-]+$/i.test(opts.mode)) throw new Error('--mode chỉ gồm chữ, số, dấu gạch ngang (ví dụ: e2e).');
  return opts;
}

const say = (msg = '') => console.log(msg);
const sayErr = (msg) => console.error(msg);

// ---------- 1. dependencies ----------
function checkDependencies(errors) {
  const [maj, min] = process.versions.node.split('.').map(Number);
  if (!((maj === 20 && min >= 19) || (maj === 22 && min >= 12) || maj > 22)) {
    errors.push(`Node.js ${process.versions.node} không được Vite hỗ trợ. Cần ^20.19 hoặc >=22.12.`);
  }
  if (!fs.existsSync(VITE_BIN)) errors.push('Chưa cài dependencies Frontend. Chạy: npm ci');
  if (!fs.existsSync(path.join(BACKEND_DIR, 'app', 'main.py'))) {
    errors.push('Không thấy thư mục backend/ (app/main.py). Hãy dùng nhánh release/rc1-clean (đã ghép Frontend + Backend).');
    return null;
  }
  const candidates = [
    process.env.BACKEND_PYTHON,
    path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe'),
    path.join(BACKEND_DIR, '.venv', 'bin', 'python'),
  ].filter(Boolean);
  const python = candidates.find((p) => fs.existsSync(p));
  if (!python) {
    errors.push(
      'Chưa có môi trường Python cho Backend (backend/.venv). Tạo bằng Python 3.12:\n' +
        '      cd backend && python -m venv .venv && .venv\\Scripts\\pip install -r requirements.txt\n' +
        '    (hoặc đặt biến BACKEND_PYTHON trỏ tới python.exe của venv đã có).',
    );
  }
  return python ?? null;
}

// ---------- 2. cấu hình Backend (đọc bằng chính app.config: .env + biến môi trường, đúng thứ tự ưu tiên) ----------
const BACKEND_PROBE = String.raw`
import json, os, sys
try:
    import uvicorn, fastapi, firebase_admin, cloudinary  # noqa: F401
except Exception as e:
    print(json.dumps({"depError": type(e).__name__ + ": " + str(e)[:200]})); sys.exit(0)
try:
    from app.config import settings as s
except Exception as e:
    print(json.dumps({"configError": type(e).__name__ + ": " + str(e)[:400]})); sys.exit(0)
cred = s.FIREBASE_CREDENTIALS_FILE or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "")
info = {
    "python": sys.version.split()[0], "projectId": s.FIREBASE_PROJECT_ID, "store": s.IMAGE_STORE,
    "confirmMode": s.CLOUDINARY_CONFIRM_MODE, "signedEnabled": s.CLOUDINARY_SIGNED_UPLOAD_ENABLED,
    "cloudName": s.CLOUDINARY_CLOUD_NAME, "uploadEnv": s.UPLOAD_ENVIRONMENT, "cors": s.CORS_ALLOWED_ORIGINS,
    "hasApiKey": bool(s.CLOUDINARY_API_KEY), "hasApiSecret": bool(s.CLOUDINARY_API_SECRET),
    "credFile": cred, "credVar": "FIREBASE_CREDENTIALS_FILE" if s.FIREBASE_CREDENTIALS_FILE else "GOOGLE_APPLICATION_CREDENTIALS",
}
if cred:
    info["credExists"] = os.path.isfile(cred)
    if info["credExists"]:
        try:
            d = json.load(open(cred, encoding="utf-8"))
            info["credProjectId"] = d.get("project_id"); info["credType"] = d.get("type")
            info["credHasKey"] = bool(d.get("private_key"))
        except Exception:
            info["credUnreadable"] = True
print(json.dumps(info))
`;

function probeBackend(python, errors) {
  const r = spawnSync(python, ['-c', BACKEND_PROBE], { cwd: BACKEND_DIR, env: process.env, encoding: 'utf8', windowsHide: true });
  const line = (r.stdout || '').trim().split(/\r?\n/).pop() || '';
  let info;
  try {
    info = JSON.parse(line);
  } catch {
    errors.push(`Không đọc được cấu hình Backend (python thoát mã ${r.status}). ${(r.stderr || '').trim().split(/\r?\n/).pop() ?? ''}`);
    return null;
  }
  if (info.depError) {
    errors.push(`Backend thiếu thư viện (${info.depError}). Chạy: backend/.venv/Scripts/pip install -r backend/requirements.txt`);
    return null;
  }
  if (info.configError) {
    errors.push(`Cấu hình Backend không hợp lệ: ${info.configError}`);
    return null;
  }
  const where = 'backend/.env (hoặc biến môi trường)';
  if (info.store !== 'firestore') errors.push(`IMAGE_STORE=${info.store}: REAL cần IMAGE_STORE=firestore trong ${where}.`);
  if (!info.projectId) errors.push(`FIREBASE_PROJECT_ID đang trống trong ${where}. Xóa dòng trống hoặc điền project id.`);
  if (!info.credFile) {
    errors.push(
      'Thiếu credentials Firebase Admin: đặt FIREBASE_CREDENTIALS_FILE trong backend/.env (hoặc biến GOOGLE_APPLICATION_CREDENTIALS) ' +
        'trỏ tới file service-account JSON nằm NGOÀI repo. Xem docs/SETUP_GUIDE.md mục 2.',
    );
  } else if (!info.credExists) {
    errors.push(`${info.credVar} trỏ tới file không tồn tại: ${info.credFile}`);
  } else if (info.credUnreadable || info.credType !== 'service_account' || !info.credHasKey) {
    errors.push(`${info.credVar} không phải file service-account JSON hợp lệ: ${info.credFile}`);
  } else if (info.credProjectId !== info.projectId) {
    errors.push(`Credentials thuộc project "${info.credProjectId}" nhưng FIREBASE_PROJECT_ID="${info.projectId}". Hai giá trị phải trùng nhau.`);
  }
  if (info.credFile && path.resolve(BACKEND_DIR, info.credFile).toLowerCase().startsWith(ROOT.toLowerCase() + path.sep)) {
    errors.push('File credentials đang nằm TRONG repo. Hãy chuyển ra ngoài thư mục dự án để tránh commit nhầm.');
  }
  if (info.confirmMode !== 'signed' || info.signedEnabled !== true) {
    errors.push(`Upload có chữ ký chưa bật: cần CLOUDINARY_CONFIRM_MODE=signed và CLOUDINARY_SIGNED_UPLOAD_ENABLED=true trong ${where}.`);
  }
  if (!info.hasApiKey || !info.hasApiSecret) {
    errors.push(`Thiếu CLOUDINARY_API_KEY hoặc CLOUDINARY_API_SECRET trong ${where} (chỉ đặt ở Backend, không bao giờ ở VITE_*).`);
  }
  const origins = String(info.cors).split(',').map((s) => s.trim());
  if (!origins.includes(FE_ORIGIN)) errors.push(`CORS_ALLOWED_ORIGINS chưa có ${FE_ORIGIN}; trình duyệt sẽ bị chặn khi gọi Backend.`);
  return info;
}

// ---------- 3. cấu hình Frontend (đọc bằng loadEnv của Vite, đúng thứ tự .env → .env.local → .env.<mode> → .env.<mode>.local) ----------
async function probeFrontend(mode, backend, errors, warnings) {
  if (!fs.existsSync(VITE_BIN)) return null;
  const { loadEnv } = await import('vite');
  const env = loadEnv(mode, ROOT, 'VITE_');
  const files = ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`].filter((f) => fs.existsSync(path.join(ROOT, f)));
  const hint = `(file đang đọc: ${files.length ? files.join(', ') : 'không có file .env nào'})`;
  for (const key of ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID']) {
    if (!env[key]?.trim()) errors.push(`Thiếu ${key} ${hint}. Lấy từ Firebase Console → Project settings → Web App.`);
  }
  for (const key of ['VITE_BACKEND_MODE', 'VITE_UPLOAD_MODE', 'VITE_GALLERY_MODE']) {
    const v = (env[key] ?? '').trim().toLowerCase();
    if (v !== 'real') errors.push(`${key}=${v || '(trống)'}: lệnh này chỉ chạy REAL, cần ${key}=real ${hint}. Muốn MOCK hãy dùng "npm run dev".`);
  }
  const raw = (env.VITE_API_BASE_URL ?? '').trim();
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' || !LOCAL_HOSTS.has(u.hostname) || Number(u.port) !== BE_PORT) throw new Error();
  } catch {
    errors.push(`VITE_API_BASE_URL="${raw}" phải là http://localhost:${BE_PORT} ${hint}.`);
  }
  if (backend) {
    if (env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_PROJECT_ID !== backend.projectId) {
      errors.push(`Frontend dùng Firebase project "${env.VITE_FIREBASE_PROJECT_ID}" nhưng Backend dùng "${backend.projectId}". Hai bên phải cùng project.`);
    }
    if ((env.VITE_CLOUDINARY_CLOUD_NAME ?? '') !== backend.cloudName) {
      errors.push(`VITE_CLOUDINARY_CLOUD_NAME="${env.VITE_CLOUDINARY_CLOUD_NAME ?? ''}" phải trùng CLOUDINARY_CLOUD_NAME của Backend ("${backend.cloudName}").`);
    }
  }
  if (env.VITE_CLOUDINARY_UPLOAD_PRESET?.trim()) warnings.push('VITE_CLOUDINARY_UPLOAD_PRESET có giá trị nhưng REAL không dùng (chỉ signed upload). Nên để trống.');
  return { files, projectId: env.VITE_FIREBASE_PROJECT_ID };
}

// ---------- 4. cổng ----------
function portInUse(port, host) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
    s.setTimeout(700, () => done(false));
  });
}
async function checkPorts(errors) {
  for (const port of [BE_PORT, FE_PORT]) {
    const busy = (await portInUse(port, '127.0.0.1')) || (await portInUse(port, '::1'));
    if (busy) {
      errors.push(
        `Cổng ${port} đang bị tiến trình khác dùng. Hãy tắt nó trước (Windows: Get-NetTCPConnection -LocalPort ${port} để xem PID). ` +
          'Không đổi cổng vì CORS và cấu hình Frontend cố định 8000/5173.',
      );
    }
  }
}

// ---------- 5. chạy và dừng server ----------
const children = [];
let stopping = false;

function pipeWithPrefix(stream, prefix, target) {
  readline.createInterface({ input: stream }).on('line', (line) => target.write(`${prefix} ${line}\n`));
}

function startChild(name, cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.label = name;
  child.exited = false;
  pipeWithPrefix(child.stdout, `[${name}]`, process.stdout);
  pipeWithPrefix(child.stderr, `[${name}]`, process.stderr);
  child.on('exit', (code, signal) => {
    child.exited = true;
    if (!stopping) {
      sayErr(`\n✖ ${name} đã dừng bất ngờ (mã ${code ?? signal}). Đang dừng server còn lại…`);
      stop(1);
    }
  });
  child.on('error', (err) => {
    child.exited = true;
    if (!stopping) {
      sayErr(`\n✖ Không khởi động được ${name}: ${err.message}`);
      stop(1);
    }
  });
  children.push(child);
  return child;
}

function killTree(child) {
  if (child.exited || !child.pid) return;
  if (IS_WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGTERM');
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  say('\nĐang dừng Backend và Frontend…');
  for (const c of children) killTree(c);
  const started = Date.now();
  const timer = setInterval(() => {
    if (children.every((c) => c.exited) || Date.now() - started > 5000) {
      clearInterval(timer);
      for (const c of children) if (!c.exited && !IS_WIN) c.kill('SIGKILL');
      say(code === 0 ? 'Đã dừng cả hai server.' : 'Đã dừng.');
      process.exit(code);
    }
  }, 100);
}

async function waitForHttp(url, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exited || stopping) return false;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch {
      /* chưa sẵn sàng */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function selfTest() {
  const results = [];
  const check = (name, ok) => results.push([name, ok]);
  const api = await (await fetch(`http://127.0.0.1:${BE_PORT}/openapi.json`)).json();
  check('Backend có POST /images/cloudinary/authorize', Boolean(api.paths?.['/images/cloudinary/authorize']?.post));
  check('Backend có DELETE /images/{image_id}', Boolean(api.paths?.['/images/{image_id}']?.delete));
  check('Backend có GET /admin/stats', Boolean(api.paths?.['/admin/stats']?.get));
  const unauth = await fetch(`http://127.0.0.1:${BE_PORT}/images/cloudinary/authorize`, { method: 'POST' });
  check('authorize không token -> 401', unauth.status === 401);
  const pre = await fetch(`http://127.0.0.1:${BE_PORT}/images/cloudinary/authorize`, {
    method: 'OPTIONS',
    headers: { Origin: FE_ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  check(`CORS cho phép ${FE_ORIGIN}`, pre.headers.get('access-control-allow-origin') === FE_ORIGIN);
  const fe = await fetch(`${FE_ORIGIN}/`);
  check('Frontend trả 200', fe.ok);
  for (const [name, ok] of results) say(`${ok ? '  ✔' : '  ✖'} ${name}`);
  return results.every(([, ok]) => ok);
}

// ---------- main ----------
async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    sayErr(`✖ ${e.message}`);
    process.exit(2);
  }
  if (opts.help) {
    say(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 7).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return;
  }

  say(`Kiểm tra môi trường Fullstack REAL (Vite mode: ${opts.mode})…`);
  const errors = [];
  const warnings = [];
  const python = checkDependencies(errors);
  const backend = python ? probeBackend(python, errors) : null;
  const frontend = await probeFrontend(opts.mode, backend, errors, warnings);
  await checkPorts(errors);

  for (const w of warnings) say(`  ⚠ ${w}`);
  if (errors.length) {
    sayErr(`\n✖ Không thể khởi động Fullstack REAL — ${errors.length} lỗi cấu hình:`);
    for (const e of errors) sayErr(`  - ${e}`);
    sayErr('\nKhông có server nào được khởi động và ứng dụng KHÔNG tự chuyển sang MOCK. Xem docs/SETUP_GUIDE.md.');
    process.exit(1);
  }
  say(`  ✔ Backend : Python ${backend.python} · Firebase ${backend.projectId} · Cloudinary ${backend.cloudName} · UPLOAD_ENVIRONMENT=${backend.uploadEnv}`);
  say(`  ✔ Credentials: ${backend.credVar} (file tồn tại, đúng project) · Cloudinary API key/secret: có`);
  say(`  ✔ Frontend: REAL · ${frontend.files.join(', ')} · API http://localhost:${BE_PORT}`);
  say(`  ✔ Cổng ${BE_PORT} và ${FE_PORT} đang trống`);
  if (opts.check) {
    say('\nCấu hình hợp lệ (--check: không khởi động server).');
    return;
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => stop(0));

  say(`\nKhởi động Backend: http://127.0.0.1:${BE_PORT} …`);
  const be = startChild('BE', python, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(BE_PORT)], BACKEND_DIR);
  if (!(await waitForHttp(`http://127.0.0.1:${BE_PORT}/openapi.json`, be, 60000))) {
    if (!stopping) {
      sayErr('✖ Backend không phản hồi sau 60 giây.');
      stop(1);
    }
    return;
  }
  say(`Khởi động Frontend: ${FE_ORIGIN} …`);
  const fe = startChild('FE', process.execPath, [VITE_BIN, '--mode', opts.mode, '--port', String(FE_PORT), '--strictPort', '--force'], ROOT);
  if (!(await waitForHttp(`${FE_ORIGIN}/`, fe, 60000))) {
    if (!stopping) {
      sayErr('✖ Frontend không phản hồi sau 60 giây.');
      stop(1);
    }
    return;
  }

  if (opts.selfTest) {
    say('\nSelf-test:');
    let ok = false;
    try {
      ok = await selfTest();
    } catch (e) {
      sayErr(`  ✖ ${e.message}`);
    }
    stop(ok ? 0 : 1);
    return;
  }
  say(`\n✔ Fullstack REAL đã sẵn sàng. Mở ${FE_ORIGIN} — nhấn Ctrl+C để dừng cả hai server.\n`);
}

main().catch((e) => {
  sayErr(`✖ ${e.stack || e.message}`);
  stop(1);
});
