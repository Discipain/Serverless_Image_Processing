// COMPOSITION — cờ công cụ dành cho nhà phát triển. Vite thay `import.meta.env.DEV` bằng hằng số lúc build,
// nên ở bản production (npm run build) nhánh dùng cờ này bị loại bỏ khỏi bundle.
// Công cụ "Sao chép Firebase ID token" (để thử API bằng Postman) CHỈ tồn tại khi chạy `npm run dev`.
export const DEV_TOKEN_TOOL = import.meta.env.DEV === true;
