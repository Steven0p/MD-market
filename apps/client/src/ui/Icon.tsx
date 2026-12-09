import { FA_ICONS, type IconName } from './fa-icons.ts';

export type { IconName };

const BASE = 'inline-block h-[1em] w-[1.25em] shrink-0 overflow-visible align-[-0.125em]';

/**
 * A Font Awesome Free icon (src/ui/fa-icons.ts, generated from the Font Awesome folder). Like
 * Font Awesome 7 on the web: 1em high, a fixed 1.25em width so icons line up in lists and buttons,
 * the text colour. Decorative by default; give `title` when the icon is the only label.
 */
export function Icon({ name, className, title }: { name: IconName; className?: string; title?: string }) {
  const icon = FA_ICONS[name];
  return (
    <svg
      viewBox={`0 0 ${icon.w} ${icon.h}`}
      className={className ? `${BASE} ${className}` : BASE}
      fill="currentColor"
      focusable="false"
      data-icon={name}
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      {title && <title>{title}</title>}
      <path d={icon.d} />
    </svg>
  );
}
