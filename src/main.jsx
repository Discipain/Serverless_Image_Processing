import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createAuthServices } from './app/createAuthServices';
import { createUploadServices as createMockUploadServices } from './app/createUploadServices';
import { sessionMockImageStore } from './infrastructure/mock/mockImageStore';
import { createUploadModeServices } from './app/createUploadModeServices';
import { createGalleryServices } from './app/createGalleryServices';
import { createAdminServices } from './app/createAdminServices';
import { AuthProvider } from './presentation/contexts/AuthProvider';
import { UploadServicesContext } from './presentation/contexts/UploadServicesContext';
import { GalleryServicesContext } from './presentation/contexts/GalleryServicesContext';
import { AdminServicesContext } from './presentation/contexts/AdminServicesContext';
import App from './App';
import './styles/index.css';

// Composition root: Authentication (H1) và luồng upload.
// Upload (H4B-5): MẶC ĐỊNH MOCK (createUploadServices ghép adapter MOCK, không có đường nào tới Cloudinary/Backend thật). Chỉ REAL (Signed Upload)
// khi VITE_UPLOAD_MODE=real VÀ Backend localhost + development + Firebase Auth thật + cloud name hợp lệ (xem createUploadModeServices.js).
// Cấu hình REAL sai => hiện lỗi cấu hình, không fallback MOCK/unsigned. Không gọi mạng khi khởi tạo.
const authServices = createAuthServices();
// MOCK: Upload, Gallery, Dashboard và Chi tiết dùng CHUNG một kho trong bộ nhớ (sessionMockImageStore). Ảnh upload MOCK confirm DONE
// được ghi vào kho với uid của người đang đăng nhập (theo dõi qua observeAuthState) => xuất hiện ngay trong Gallery của chính họ.
let currentUid = null;
authServices.useCases.observeAuthState((user) => {
  const nextUid = user?.uid ?? null;
  // Đăng xuất: dọn ảnh tải lên trong phiên + giải phóng object URL của chúng (ảnh mẫu MOCK giữ nguyên).
  if (currentUid && !nextUid) sessionMockImageStore.clearUploads();
  currentUid = nextUid;
});
const createUploadServices = () =>
  createMockUploadServices({ mockImageStore: sessionMockImageStore, getOwnerId: () => currentUid });
const uploadServices = createUploadModeServices({ authServices, createMockServices: createUploadServices });
// Gallery (INT-3B): MẶC ĐỊNH MOCK. Chỉ REAL khi VITE_GALLERY_MODE=real VÀ Backend localhost + development + Firebase Auth thật
// (xem createGalleryServices.js). Cấu hình REAL sai => hiện lỗi cấu hình, không fallback MOCK. Không gọi mạng khi khởi tạo.
const galleryServices = createGalleryServices({ authServices });
// Quản trị (CONTRACT mục 8): cùng chế độ với Gallery. MOCK tính từ kho MOCK dùng chung; REAL gọi GET /admin/stats (Backend trả 403 nếu không phải admin).
const adminServices = createAdminServices({ authServices, mockStore: sessionMockImageStore });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider services={authServices}>
        <UploadServicesContext.Provider value={uploadServices}>
          <GalleryServicesContext.Provider value={galleryServices}>
            <AdminServicesContext.Provider value={adminServices}>
              <App />
            </AdminServicesContext.Provider>
          </GalleryServicesContext.Provider>
        </UploadServicesContext.Provider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
