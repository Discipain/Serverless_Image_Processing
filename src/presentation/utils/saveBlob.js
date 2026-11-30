// Tải một Blob về máy bằng thẻ <a download>. Object URL được giải phóng ngay sau khi trình duyệt bắt đầu tải.
export function saveBlob(blob, fileName) {
  if (typeof document === 'undefined' || !(blob instanceof Blob)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
