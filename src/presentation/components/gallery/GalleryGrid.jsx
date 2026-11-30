import { ImageCard } from './ImageCard';

const NO_IDS = [];
const NO_ERRORS = {};
const ALWAYS = () => true;

/**
 * `onDelete` (tùy chọn): chỉ Gallery REAL truyền để hiện nút Xóa trên từng thẻ. `deletingIds`: imageId đang xóa;
 * `deleteErrors`: imageId -> { message, retryable }. Không truyền => giống hệt trước (Gallery MOCK không có nút Xóa).
 */
export function GalleryGrid({ images, onDelete = null, deletingIds = NO_IDS, deleteErrors = NO_ERRORS, canDelete = ALWAYS }) {
  return (
    <ul className="gallery-grid">
      {images.map((image) => (
        <li key={image.imageId}>
          <ImageCard
            image={image}
            onDelete={onDelete && canDelete(image) ? onDelete : null}
            deleting={deletingIds.includes(image.imageId)}
            deleteError={deleteErrors[image.imageId] ?? null}
          />
        </li>
      ))}
    </ul>
  );
}
