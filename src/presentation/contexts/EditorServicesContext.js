import { createContext } from 'react';

/**
 * Dịch vụ Image Editor do composition root (src/app/createEditorServices.js, gọi ở src/main.jsx) truyền vào:
 * { mode: 'mock'|'real'|'invalid', isMock, configError, loadImage({imageId, ownerId, variant, signal}) => Promise<{blob, name}>, canOpen(image) }
 * Thiếu Provider => null; useEditorServices() khi đó suy ra từ GalleryServices (cùng chế độ), không tự chuyển sang MOCK.
 */
export const EditorServicesContext = createContext(null);
