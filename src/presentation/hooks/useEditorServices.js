import { useContext, useMemo } from 'react';
import { EditorServicesContext } from '../contexts/EditorServicesContext';
import { createEditorServices } from '../../app/createEditorServices';
import { useGalleryServices } from './useGalleryServices';

/** Dịch vụ Image Editor: Provider nếu có; nếu không thì dựng từ GalleryServices hiện tại (cùng chế độ MOCK/REAL/invalid). */
export function useEditorServices() {
  const provided = useContext(EditorServicesContext);
  const galleryServices = useGalleryServices();
  const derived = useMemo(() => (provided ? null : createEditorServices({ galleryServices })), [provided, galleryServices]);
  return provided ?? derived;
}
