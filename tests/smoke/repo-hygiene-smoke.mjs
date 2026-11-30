// Smoke test — vệ sinh repo: ngăn credentials bị commit LẠI.
// Kiểm tra (chỉ đọc, không sửa gì, không gọi mạng):
//   1. .gitignore chặn các đường dẫn credentials đã từng bị lộ và các dạng phổ biến (git check-ignore);
//   2. KHÔNG file nào đang được theo dõi (git ls-files) có tên dạng credentials / .env thật;
//   3. KHÔNG file nào đang được theo dõi chứa dấu hiệu private key / refresh token / client secret.
// Dùng (từ thư mục gốc dự án): node tests/smoke/repo-hygiene-smoke.mjs .
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(process.argv[2] ?? '.');
let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? (passed += 1) : failures.push(`${name}${detail ? ` — ${detail}` : ''}`));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// 1. Các đường dẫn PHẢI bị .gitignore chặn (file không cần tồn tại: check-ignore --no-index chỉ so luật).
const MUST_IGNORE = [
  '.env', '.env.local', '.env.production', 'backend/.env',
  'backend/credentials/firebase-adminsdk.json', 'backend/credentials/client_secret.json', 'credentials/anything.json',
  'image-processing-project-firebase-adminsdk-abc12.json', 'my-service-account.json', 'serviceAccountKey.json',
  'client_secret_123.apps.googleusercontent.com.json', 'backend/data/oauth_tokens.json', 'oauth_tokens.json', 'pkce_verifiers.json',
  'server.pem', 'private.key', 'cert.p12',
];
for (const p of MUST_IGNORE) {
  let ignored = false;
  try {
    git('check-ignore', '-q', '--no-index', p);
    ignored = true;
  } catch {
    ignored = false;
  }
  check(`.gitignore chặn ${p}`, ignored);
}
let exampleIgnored = true;
try {
  git('check-ignore', '-q', '--no-index', '.env.example');
} catch {
  exampleIgnored = false;
}
check('.gitignore KHÔNG chặn .env.example (mẫu không có giá trị)', !exampleIgnored);

// 2. Tên file đang được theo dõi.
const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
const BAD_NAME = /(^|\/)(\.env(\.(?!example$)[^/]*)?|[^/]*adminsdk[^/]*\.json|[^/]*service-?account[^/]*\.json|client_secret[^/]*\.json|[^/]*oauth_tokens[^/]*\.json|[^/]*pkce_verifiers[^/]*\.json|[^/]*\.(pem|key|p12|pfx))$|(^|\/)credentials\//i;
const badNames = tracked.filter((f) => BAD_NAME.test(f));
check('không file credentials/.env nào được theo dõi', badNames.length === 0, badNames.join(', '));

// 3. Nội dung file đang được theo dõi (bỏ qua file nhị phân / lớn). Chuỗi dấu hiệu được ghép để chính file test không tự khớp.
const MARKERS = [
  ['private key PEM', new RegExp('-----BEGIN ' + '(RSA |EC |OPENSSH )?PRIVATE KEY-----')],
  ['service account private_key', new RegExp('"private' + '_key"\\s*:\\s*"-----BEGIN')],
  ['OAuth refresh token', new RegExp('"refresh' + '_token"\\s*:\\s*"[^"]{20,}"')],
  ['OAuth client secret', new RegExp('"client' + '_secret"\\s*:\\s*"[^"]{10,}"')],
  ['Cloudinary URL có secret', new RegExp('cloudinary://\\d+:' + '[A-Za-z0-9_-]{10,}@')],
];
const hits = [];
for (const f of tracked) {
  const full = path.join(root, f);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    continue; // đã xóa trong working tree
  }
  if (!stat.isFile() || stat.size > 2_000_000 || /\.(png|jpe?g|webp|gif|ico|zip|woff2?|ttf|lock)$/i.test(f)) continue;
  const text = fs.readFileSync(full, 'utf8');
  for (const [label, re] of MARKERS) if (re.test(text)) hits.push(`${f}: ${label}`);
}
check('không file nào được theo dõi chứa private key / refresh token / client secret', hits.length === 0, hits.join('; '));

console.log(`PASSED: ${passed}`);
console.log(`FAILED: ${failures.length}`);
for (const f of failures) console.log(`  ✗ ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
