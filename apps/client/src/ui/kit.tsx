import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n/index.ts';
import { money, parseMoney } from '../lib/format.ts';
import { Icon } from './Icon.tsx';

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ');
export { cx };

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'pay' | 'secondary' | 'danger' | 'danger-outline' | 'ghost';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-300',
  pay: 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-300',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-300',
  'danger-outline': 'bg-white text-rose-700 border border-rose-200 hover:bg-rose-50 disabled:text-rose-300',
  ghost: 'bg-transparent text-slate-700 hover:bg-slate-200/60 disabled:text-slate-400',
};
// sm: 36 px is fine for a mouse; a finger needs 44.
const sizes = { sm: 'h-9 px-3 text-sm pointer-coarse:h-11', md: 'h-12 px-4 text-base', lg: 'h-16 px-6 text-xl' } as const;

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof sizes }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex select-none items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

// ---------------------------------------------------------------- Modal
/** Open modals, innermost last: only the top one reacts to Escape. */
const modalStack: object[] = [];
export const anyModalOpen = () => modalStack.length > 0;

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide = false,
  onEnter,
}: {
  title: ReactNode;
  onClose?: () => void;
  /** Enter anywhere in the dialog, except on a control that handles Enter itself. */
  onEnter?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const t = useT();
  const [token] = useState(() => ({}));
  useEffect(() => {
    modalStack.push(token);
    return () => {
      modalStack.splice(modalStack.indexOf(token), 1);
    };
  }, [token]);
  useEffect(() => {
    if (!onClose && !onEnter) return;
    const onKey = (e: KeyboardEvent) => {
      if (modalStack.at(-1) !== token) return;
      // An open list of suggestions (ComboBox) takes Escape first.
      const listOpen = e.target instanceof Element && e.target.matches('[role=combobox][aria-expanded=true]');
      if (e.key === 'Escape' && onClose && !listOpen) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Enter' && onEnter && !e.repeat) {
        const control = e.target instanceof Element && e.target.closest('button, input, textarea, select, a');
        if (control) return;
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onEnter, token]);

  // In <body>, so that a closed menu or a hidden pane around the button cannot hide its dialog.
  // Phones: a sheet at the bottom, full width. Padding (safe areas) is in index.css.
  return createPortal(
    <div data-modal className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        className={cx(
          'flex max-h-full w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl',
          wide ? 'max-w-4xl' : 'max-w-lg',
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 sm:px-5 sm:py-3 short:py-1">
          <h2 className="min-w-0 break-words text-lg font-bold text-slate-900">{title}</h2>
          {onClose && (
            <button type="button" aria-label={t('common.close')} onClick={onClose} className="-mr-2 shrink-0 rounded-lg p-3 text-xl leading-none text-slate-500 hover:bg-slate-100">
              <Icon name="xmark" />
            </button>
          )}
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 short:py-2">{children}</div>
        {footer && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 max-sm:[&>button]:flex-auto max-sm:[&>span]:w-full sm:px-5 short:py-1.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- Fields
export function Field({ label, hint, error, children }: { label: string; hint?: string; /** Shown instead of the hint. */ error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-xs font-medium text-rose-700">{error}</span>
      ) : (
        hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>
      )}
    </label>
  );
}

/** Border, colours and focus ring only: add the size classes yourself (cx joins, it does not merge). */
export const fieldClass =
  'rounded-xl border border-slate-300 bg-white px-3 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200';

export const inputClass = `${fieldClass} h-12 w-full text-lg`;

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, props.className)} />;
}

/** Money input in currency units ("1725.50"), reporting cents (or null when invalid). */
export function MoneyInput({
  value,
  onChange,
  autoFocus,
  suffix = 'HTG',
  onEnter,
  id,
}: {
  value: number | null;
  onChange: (cents: number | null) => void;
  autoFocus?: boolean;
  suffix?: string;
  onEnter?: () => void;
  id?: string;
}) {
  const [text, setText] = useState(value === null ? '' : money(value).replace(/,/g, ''));
  const last = useRef(value);
  useEffect(() => {
    // Follow external changes (quick buttons) without fighting the user's typing.
    if (value !== last.current) {
      setText(value === null ? '' : money(value).replace(/,/g, ''));
      last.current = value;
    }
  }, [value]);
  return (
    <div className="relative">
      <input
        id={id}
        inputMode="decimal"
        autoFocus={autoFocus}
        className={cx(inputClass, 'pr-16 text-right font-mono')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const cents = parseMoney(e.target.value);
          last.current = cents;
          onChange(cents);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
        onFocus={(e) => e.target.select()}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">{suffix}</span>
    </div>
  );
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'warn' | 'ok' | 'info'; children: ReactNode }) {
  const tones = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    info: 'border-brand-200 bg-brand-50 text-brand-800',
  };
  return <div className={cx('rounded-xl border px-4 py-3 text-sm', tones[tone])}>{children}</div>;
}

// ---------------------------------------------------------------- PIN pad
export function PinPad({
  onSubmit,
  error,
  busy,
}: {
  /** Returns true when the PIN was accepted. */
  onSubmit: (pin: string, final: boolean) => Promise<boolean>;
  error?: string | null;
  busy?: boolean;
}) {
  const t = useT();
  const [pin, setPin] = useState('');
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const root = useRef<HTMLDivElement>(null);

  const submit = async (value: string, final: boolean) => {
    const ok = await onSubmit(value, final);
    if (!ok && final) setPin('');
  };
  const press = (digit: string) => {
    const next = (pinRef.current + digit).slice(0, 6);
    setPin(next);
    // Try silently from 4 digits; only report an error at 6 digits or on OK.
    if (next.length >= 4) void submit(next, next.length === 6);
  };

  useEffect(() => {
    // Digits typed now belong to the PIN, not to a field behind the pad.
    (document.activeElement as HTMLElement | null)?.blur();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys belong to the dialog on top: not to a pad left behind it.
      const top = [...document.querySelectorAll('[data-modal]')].at(-1);
      if (top && !top.contains(root.current)) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter' && pinRef.current.length >= 4) void submit(pinRef.current, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'back'];
  return (
    // short (phone on its side): the keys beside the dots, so the whole pad fits without scrolling.
    <div ref={root} className="mx-auto w-full max-w-72 short:grid short:max-w-xl short:grid-cols-[1fr_17rem] short:items-center short:gap-x-6 short:gap-y-2">
      <div className="short:self-end">
        <div className="mb-4 flex h-12 items-center justify-center gap-3 short:mb-0">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={cx('h-4 w-4 rounded-full', i < pin.length ? 'bg-brand-700' : 'bg-slate-200')} />
          ))}
        </div>
        {error && <p className="mb-3 text-center text-sm font-medium text-rose-600">{error}</p>}
      </div>
      <div className="grid grid-cols-3 gap-3 short:col-start-2 short:row-span-2 short:row-start-1 short:gap-1.5">
        {keys.map((k) => (
          <Button
            key={k}
            size="lg"
            className="max-sm:h-14 max-sm:px-0 short:h-11"
            disabled={busy}
            onClick={() => (k === 'C' ? setPin('') : k === 'back' ? setPin((p) => p.slice(0, -1)) : press(k))}
            aria-label={k === 'back' ? t('common.backspace') : undefined}
          >
            {k === 'back' ? <Icon name="delete-left" /> : k}
          </Button>
        ))}
      </div>
      <Button variant="primary" size="lg" className="mt-3 w-full short:mt-0 short:h-11 short:self-start" disabled={busy || pin.length < 4} onClick={() => void submit(pin, true)}>
        OK
      </Button>
    </div>
  );
}
