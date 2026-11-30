import { useCallback, useEffect, useState } from 'react';

/**
 * Tải chi tiết một ảnh qua GalleryServices.getImage (REAL: GET /images/{imageId}). Trả về { image, error, loading, reload }.
 *  - Thiếu getImage / imageId / ownerId => không có request (loading=false, image=null).
 *  - Đổi ảnh hoặc user: request cũ bị abort, kết quả muộn bị bỏ qua.
 *  - `loading` suy ra từ khóa yêu cầu (giống useImageList) => không setState đồng bộ trong effect.
 */
export function useImageDetail({ getImage, imageId, ownerId }) {
  const [reloadCount, setReloadCount] = useState(0);
  const [result, setResult] = useState({ key: null, image: null, error: null });
  const enabled = typeof getImage === 'function' && Boolean(imageId) && Boolean(ownerId);
  const requestKey = `${ownerId}|${imageId}|${reloadCount}`;

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    getImage({ imageId, ownerId, signal: controller.signal })
      .then((image) => {
        if (!controller.signal.aborted) setResult({ key: requestKey, image, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ key: requestKey, image: null, error });
      });
    return () => controller.abort();
  }, [enabled, getImage, imageId, ownerId, requestKey]);

  const reload = useCallback(() => setReloadCount((n) => n + 1), []);
  const loading = enabled && result.key !== requestKey;

  return {
    image: loading ? null : result.image,
    error: loading ? null : result.error,
    loading,
    reload,
  };
}
