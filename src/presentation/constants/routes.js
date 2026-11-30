// Đường dẫn các trang — dùng chung để tránh gõ sai chuỗi ở nhiều nơi.
export const ROUTES = {
  home: '/',
  login: '/login',
  dashboard: '/dashboard',
  upload: '/upload',
  gallery: '/gallery',
  profile: '/profile',
  admin: '/admin',
  editor: '/editor',
};

/** Đường dẫn trang chi tiết một ảnh. imageId được encode để không thoát khỏi đoạn đường dẫn. */
export const imageDetailPath = (imageId) => `${ROUTES.gallery}/${encodeURIComponent(imageId)}`;

/** Trang chỉnh sửa một ảnh đã lưu. */
export const editorPath = (imageId) => `${ROUTES.editor}/${encodeURIComponent(imageId)}`;
