import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { useEditorServices } from './useEditorServices';
import { saveBlob } from '../utils/saveBlob';
import { baseName } from '../../domain/editor/editorRules';

/**
 * Tải ảnh ĐÃ LƯU về máy dưới dạng file (fetch Blob rồi lưu), không chỉ mở URL trong tab mới.
 * Trả về { download({imageId, name, variant}), busyId, error, clearError, canOpen(image) }. Mỗi lúc chỉ một lượt tải.
 */
export function useSavedImageDownload() {
  const services = useEditorServices();
  const { user, isMock: authIsMock } = useAuth();
  const ownerId = services.mode === 'real' && authIsMock ? null : (user?.uid ?? null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const download = useCallback(
    async ({ imageId, name, variant = 'webp' }) => {
      if (abortRef.current || !ownerId) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setBusyId(imageId);
      setError(null);
      try {
        const { blob } = await services.loadImage({ imageId, ownerId, variant, signal: controller.signal });
        const suffix = variant === 'webp' ? '' : `-${variant}`;
        saveBlob(blob, `${baseName(name)}${suffix}.webp`);
      } catch (e) {
        if (!controller.signal.aborted) setError({ imageId, message: e?.message ?? 'Không tải được ảnh.' });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (!controller.signal.aborted) setBusyId(null);
      }
    },
    [services, ownerId],
  );

  return {
    download,
    busyId,
    error,
    clearError: useCallback(() => setError(null), []),
    canOpen: services.canOpen,
    enabled: Boolean(ownerId) && services.mode !== 'invalid',
  };
}

/** Tên hiển thị của ảnh (REAL: name; MOCK: tên file trong originalPath). */
export const imageDisplayName = (image) => image?.name ?? (typeof image?.originalPath === 'string' ? image.originalPath.split('/').pop() : image?.imageId);

/** Bộ công cụ cho thẻ Gallery: { canOpen, onDownload, busyId, error } hoặc null khi không dùng được (chưa đăng nhập / cấu hình sai). */
export function useGalleryImageTools() {
  const { download, busyId, error, canOpen, enabled } = useSavedImageDownload();
  return useMemo(
    () => (enabled ? { canOpen, busyId, error, onDownload: (image) => download({ imageId: image.imageId, name: imageDisplayName(image) }) } : null),
    [enabled, canOpen, busyId, error, download],
  );
}
