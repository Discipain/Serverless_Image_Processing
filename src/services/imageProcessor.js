import imageCompression from 'browser-image-compression';
import { auth } from '../firebase.js';

// Luồng upload CÓ CHỮ KÝ theo CONTRACT.md mục 1, 3, 4:
//   nén 3 bản WebP → POST /images/cloudinary/authorize → upload 3 bản bằng `fields`
//   → POST /images/cloudinary/confirm → DONE.
// KHÔNG dùng upload_preset, folder, public_id hay uid ở client: Backend tự tạo public_id
// và lấy uid từ Firebase ID token.

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const VARIANT_LIMITS = { thumbnail: 200, medium: 800 }; // cạnh dài tối đa (CONTRACT 3.1)
const VARIANTS = ['thumbnail', 'medium', 'webp'];

export class UploadError extends Error {
  constructor(message, { step, status, detail } = {}) {
    super(message);
    this.name = 'UploadError';
    this.step = step; // 'process' | 'authorize' | 'upload' | 'confirm'
    this.status = status; // mã HTTP nếu có
    this.detail = detail; // `detail` Backend trả về nếu có
  }
}

export function newImageId() {
  return crypto.randomUUID(); // UUID v4
}

export function validateAndGetDimensions(file) {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      return reject(new Error('Invalid file type'));
    }
    if (file.size > MAX_SIZE_BYTES) {
      return reject(new Error('File too large'));
    }

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image file'));
    };
    img.src = url;
  });
}

async function getBlobDimensions(blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close?.();
    return dims;
  }
  return validateAndGetDimensions(new File([blob], 'variant.webp', { type: blob.type }));
}

export async function processImageClient(file) {
  const startTime = performance.now();
  const dimensions = await validateAndGetDimensions(file);

  const [thumbnail, medium, webp] = await Promise.all([
    imageCompression(file, {
      maxWidthOrHeight: 200,
      fileType: 'image/webp',
      initialQuality: 0.75,
      useWebWorker: true,
    }),
    imageCompression(file, {
      maxWidthOrHeight: 800,
      fileType: 'image/webp',
      initialQuality: 0.8,
      useWebWorker: true,
    }),
    imageCompression(file, {
      maxWidthOrHeight: 4096,
      fileType: 'image/webp',
      initialQuality: 0.85,
      useWebWorker: true,
    }),
  ]);
  const blobs = { thumbnail, medium, webp };

  // Chữ ký khóa allowed_formats=webp: trình duyệt không mã hóa được WebP thì dừng ngay,
  // không để Cloudinary từ chối sau khi đã tốn lượt authorize.
  for (const name of VARIANTS) {
    if (blobs[name].type !== 'image/webp') {
      throw new UploadError('Trình duyệt không tạo được ảnh WebP', { step: 'process' });
    }
  }

  const dims = await Promise.all(VARIANTS.map((name) => getBlobDimensions(blobs[name])));
  const variants = {};
  VARIANTS.forEach((name, i) => {
    variants[name] = { bytes: blobs[name].size, width: dims[i].width, height: dims[i].height };
  });
  for (const [name, limit] of Object.entries(VARIANT_LIMITS)) {
    if (Math.max(variants[name].width, variants[name].height) > limit) {
      throw new UploadError(`Bản ${name} vượt ${limit}px`, { step: 'process' });
    }
  }

  const processingMs = Math.round(performance.now() - startTime);
  const processedSize = thumbnail.size + medium.size + webp.size; // chỉ để hiển thị, KHÔNG gửi confirm
  const savedPercent = Number((((file.size - webp.size) / file.size) * 100).toFixed(1));

  return {
    blobs,
    variants,
    original: { size: file.size, width: dimensions.width, height: dimensions.height },
    processedSize,
    processingMs,
    savedPercent,
  };
}

// fileName: ≤ 255 ký tự, không ký tự điều khiển, không dấu gạch chéo xuôi/ngược (CONTRACT 3.1).
// Không hợp lệ thì bỏ hẳn (field tùy chọn) để authorize và confirm luôn khớp nhau.
const CHAR_SLASH = 47; // '/'
const CHAR_BACKSLASH = 92; // dấu gạch ngược
const CHAR_DEL = 127;

function safeFileName(name) {
  if (typeof name !== 'string' || !name || name.length > 255) return undefined;
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code < 32 || code === CHAR_DEL || code === CHAR_SLASH || code === CHAR_BACKSLASH) {
      return undefined;
    }
  }
  return name;
}

async function callBackend(step, path, body) {
  const user = auth.currentUser;
  if (!user) {
    throw new UploadError('Bạn cần đăng nhập trước khi tải ảnh', { step, status: 401 });
  }
  const idToken = await user.getIdToken(); // Firebase tự refresh khi token sắp hết hạn

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new UploadError('Không kết nối được Backend', { step, detail: err.message });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail ?? data);
    throw new UploadError(detail || `HTTP ${res.status}`, { step, status: res.status, detail });
  }
  return data;
}

// Gửi `file` + NGUYÊN các cặp trong `fields`: không thêm, không sửa, không gửi thêm api_key.
async function uploadVariant(uploadUrl, fields, blob, variantName) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    formData.append(key, value);
  }
  formData.append('file', blob, `${variantName}.webp`);

  let res;
  try {
    res = await fetch(uploadUrl, { method: 'POST', body: formData });
  } catch (err) {
    throw new UploadError(`Upload ${variantName} lỗi mạng`, { step: 'upload', detail: err.message });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.secure_url) {
    const detail = data.error?.message || `HTTP ${res.status}`;
    throw new UploadError(`Upload ${variantName} thất bại: ${detail}`, { step: 'upload', status: res.status, detail });
  }
  return data.secure_url;
}

/**
 * Nén + authorize + upload 3 bản + confirm.
 * @param {string} imageId UUID v4 (dùng newImageId()). Gọi lại với CÙNG imageId và CÙNG file
 *   khi lỗi trước confirm → Backend trả lại grant cũ.
 * @param {File} file ảnh gốc
 * @returns kết quả confirm (status DONE, variants có thumbnailId/mediumId/webpId)
 *   kèm processedSize, savedPercent, original để hiển thị.
 */
export async function processAndUploadCloudinary(imageId, file) {
  const processed = await processImageClient(file);
  const fileName = safeFileName(file.name);
  const { width, height } = processed.original;

  // Bước 3: authorize. Không gửi public_id, folder, URL, chữ ký (field lạ → 400).
  const authorizeBody = {
    imageId,
    originalSize: file.size,
    width,
    height,
    variants: processed.variants,
  };
  if (fileName) authorizeBody.fileName = fileName;
  const grant = await callBackend('authorize', '/images/cloudinary/authorize', authorizeBody);

  // Bước 4: upload 3 bản thẳng lên Cloudinary.
  const [thumbnail, medium, webp] = await Promise.all(
    VARIANTS.map((name) => uploadVariant(grant.uploadUrl, grant.uploads[name].fields, processed.blobs[name], name)),
  );

  // Bước 5: confirm. originalSize/fileName/width/height phải BẰNG lúc authorize.
  // Không gửi processedSize: Backend so với bytes thật của bản webp, gửi tổng 3 bản sẽ bị 409.
  const confirmBody = {
    imageId,
    thumbnail,
    medium,
    webp,
    originalSize: file.size,
    processingMs: processed.processingMs,
    width,
    height,
  };
  if (fileName) confirmBody.fileName = fileName;
  const confirmed = await callBackend('confirm', '/images/cloudinary/confirm', confirmBody);

  return {
    ...confirmed,
    processedSize: processed.processedSize,
    original: processed.original,
    savedPercent: confirmed.savedPercent ?? processed.savedPercent,
  };
}

/**
 * Thử lại. Mặc định tạo imageId mới (an toàn khi grant hết hạn hoặc lần nén mới ra bytes khác).
 * Truyền imageId cũ khi muốn dùng lại grant còn hạn (chỉ khớp nếu nén ra đúng bytes như lần trước).
 */
export async function retryClient(file, imageId = newImageId()) {
  if (!file) {
    throw new Error('Vui lòng chọn lại file ảnh gốc để nén và tải lên lại');
  }
  return await processAndUploadCloudinary(imageId, file);
}
