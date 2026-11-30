import { Icon } from './Icon';

export function EmptyState({ title, description, icon = 'gallery', children }) {
  return (
    <div className="state state--empty">
      <div className="state__icon" aria-hidden="true">
        <Icon name={icon} size={26} />
      </div>
      <h2 className="state__title">{title}</h2>
      {description && <p className="state__text">{description}</p>}
      {children && <div className="state__actions">{children}</div>}
    </div>
  );
}
