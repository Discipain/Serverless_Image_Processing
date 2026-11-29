import imageCompression from 'browser-image-compression';

const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || 'zftcbu1g';
const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || 'serverless_image_preset';
const CLOUDINARY_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`;

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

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

// Đo đủ 3 thông số bytes, width, height của từng blob sau khi nén
function getBlobMetrics(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        blob,
        bytes: blob.size,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to read compressed image dimensions'));
    };
    img.src = url;
  });
}

// Hàm lõi: Nén 3 bản WebP + trả về variants.thumbnail/medium/webp đủ 3 số bytes/width/height
export async function processImageClient(file) {
  const startTime = performance.now();
  const dimensions = await validateAndGetDimensions(file);

  const [thumbBlob, mediumBlob, webpBlob] = await Promise.all([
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

  const [thumbnail, medium, webp] = await Promise.all([
    getBlobMetrics(thumbBlob),
    getBlobMetrics(mediumBlob),
    getBlobMetrics(webpBlob),
  ]);

  const processingMs = Math.round(performance.now() - startTime);
  const processedSize = thumbnail.bytes + medium.bytes + webp.bytes;
  const savedPercent = Number((((file.size - webp.bytes) / file.size) * 100).toFixed(1));

  return {
    blobs: {
      thumbnail: thumbnail.blob,
      medium: medium.blob,
      webp: webp.blob,
    },
    variants: {
      thumbnail, // { blob, bytes, width, height } với max(width, height) <= 200
      medium,    // { blob, bytes, width, height } với max(width, height) <= 800
      webp,      // { blob, bytes, width, height } với max(width, height) <= 4096
    },
    original: {
      size: file.size,
      bytes: file.size,
      width: dimensions.width,
      height: dimensions.height,
    },
    processedSize,
    processingMs,
    savedPercent,
  };
}

async function uploadBlobToCloudinary(blob, folder, publicId) {
  const formData = new FormData();
  formData.append('file', blob);
  formData.append('upload_preset', UPLOAD_PRESET);
  if (folder) formData.append('folder', folder);
  if (publicId) formData.append('public_id', publicId);

  const res = await fetch(CLOUDINARY_UPLOAD_URL, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || 'Cloudinary upload failed');
  }

  const data = await res.json();
  return {
    secure_url: data.secure_url,
    public_id: data.public_id,
  };
}

export async function processAndUploadCloudinary(uid, imageId, file) {
  const processed = await processImageClient(file);
  const folder = `processed/${uid}/${imageId}`;

  const [thumbRes, mediumRes, webpRes] = await Promise.all([
    uploadBlobToCloudinary(processed.variants.thumbnail.blob, folder, 'thumb'),
    uploadBlobToCloudinary(processed.variants.medium.blob, folder, 'medium'),
    uploadBlobToCloudinary(processed.variants.webp.blob, folder, 'full'),
  ]);

  return {
    imageId,
    fileName: file.name,
    contentType: file.type,
    thumbnail: thumbRes.secure_url,
    medium: mediumRes.secure_url,
    webp: webpRes.secure_url,
    thumbnailId: thumbRes.public_id,
    mediumId: mediumRes.public_id,
    webpId: webpRes.public_id,
    variants: processed.variants,
    originalSize: processed.original.size,
    processedSize: processed.processedSize,
    processingMs: processed.processingMs,
    width: processed.original.width,
    height: processed.original.height,
    savedPercent: processed.savedPercent,
  };
}

export async function retryClient(uid, imageId, file) {
  if (!file) {
    throw new Error('Vui lòng chọn lại file ảnh gốc để nén và tải lên lại');
  }
  return await processAndUploadCloudinary(uid, imageId, file);
}
