// Avatar chữ cái đầu. AuthUser hiện chỉ có { uid, displayName, email } (không có photoURL) nên không hiển thị ảnh.
function initials(user) {
  const source = (user?.displayName || user?.email || '?').trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[words.length - 1][0]}`;
  return source.slice(0, 2);
}

export function Avatar({ user, size = 'md' }) {
  return (
    <span className={`avatar${size === 'lg' ? ' avatar--lg' : ''}`} aria-hidden="true">
      {initials(user)}
    </span>
  );
}
