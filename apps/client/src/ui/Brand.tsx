import logoUrl from '../assets/brand/logo.svg';
import markUrl from '../assets/brand/logo-mark.svg';
import { cx } from './kit.tsx';

/** Store brand: logo redrawn from the store sign (scripts/brand/logo.py). */
export const BRAND_NAME = 'MD Super Market';

/** Full logo with "Super market" (setup and login screens). */
export function BrandLogo({ className }: { className?: string }) {
  return <img src={logoUrl} alt={BRAND_NAME} className={className} draggable={false} />;
}

/** Logo without the tagline, for small sizes (top bar, dialogs). */
export function BrandMark({ className }: { className?: string }) {
  return <img src={markUrl} alt={BRAND_NAME} className={className} draggable={false} />;
}

/** Thin orange / purple / green line, the colors of the store sign. */
export function BrandStripe({ className }: { className?: string }) {
  return <div aria-hidden className={cx('h-1 bg-linear-to-r from-accent-500 via-brand-800 to-leaf-500', className)} />;
}
