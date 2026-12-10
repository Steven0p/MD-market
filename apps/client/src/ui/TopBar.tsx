import { type ReactNode, useEffect, useState } from 'react';
import { useLang, useT } from '../i18n/index.ts';
import { formatTime } from '../lib/format.ts';
import { hasOfficeAccess } from '../office/sections.ts';
import { useApp } from '../state/app.ts';
import { PrinterDialog, printerErrorText } from '../features/pos/PrinterDialog.tsx';
import { SyncIssuesDialog } from '../features/sync/SyncIssuesDialog.tsx';
import { BrandMark, BrandStripe } from './Brand.tsx';
import { Button, cx } from './kit.tsx';
import { usePrinterStatus } from './printing.ts';
import { Icon } from './Icon.tsx';

export function SyncBadge() {
  const t = useT();
  const sync = useApp((s) => s.sync);
  const engine = useApp((s) => s.engine);
  const settings = useApp((s) => s.settings);
  const [showIssues, setShowIssues] = useState(false);

  const broken = !sync.online || sync.lastError !== null;
  const tone = broken ? 'bg-rose-100 text-rose-800' : sync.conflicts ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800';
  const dot = broken ? 'bg-rose-500' : sync.conflicts ? 'bg-amber-500' : 'bg-emerald-500';
  const title = t('sync.lastSync', {
    time: sync.lastSyncAt ? formatTime(sync.lastSyncAt, settings.timezone) : t('sync.never'),
  });

  return (
    <>
      <button
        type="button"
        title={title}
        onClick={() => {
          if (broken || sync.conflicts) setShowIssues(true);
          void engine?.syncNow({ force: true });
        }}
        className={cx('flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-11 pointer-coarse:min-w-11 justify-center', tone)}
      >
        <span className={cx('h-2.5 w-2.5 rounded-full', dot, sync.syncing && 'animate-pulse')} />
        {/* Phones: the green dot says enough; a problem is always spelled out. */}
        <span className={cx(!broken && 'max-sm:sr-only')}>
          {sync.syncing && !broken ? t('sync.syncing') : !sync.online ? t('sync.offline') : sync.lastError ? t('sync.problem') : t('sync.online')}
        </span>
        {sync.pending > 0 && <span className="rounded-full bg-white/70 px-2 text-xs">{t('sync.pending', { n: sync.pending })}</span>}
        {sync.conflicts > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 text-xs text-white"><Icon name="triangle-exclamation" /> {sync.conflicts}</span>}
      </button>
      {showIssues && <SyncIssuesDialog onClose={() => setShowIssues(false)} />}
    </>
  );
}

export function LangSwitch() {
  const t = useT();
  const { lang, setLang } = useLang();
  return (
    <Button size="sm" variant="ghost" onClick={() => setLang(lang === 'ht' ? 'fr' : 'ht')}>
      {t('lang.switch')}
    </Button>
  );
}

/** Receipt printer settings; turns red after a failed print so the cashier notices. */
export function PrinterButton() {
  const t = useT();
  const error = usePrinterStatus((s) => s.error);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className={cx(error && 'bg-rose-100 text-rose-800 hover:bg-rose-200')}
        title={error ? t('printer.lastError', { error: printerErrorText(t, error) }) : t('printer.title')}
        aria-label={t('printer.open')}
        onClick={() => setOpen(true)}
      >
        <Icon name="print" />
        <span className="lg:hidden">{t('printer.title')}</span>
        {error && <Icon name="triangle-exclamation" />}
      </Button>
      {open && <PrinterDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** Opens the back-office for someone allowed to use it (password asked once, see OfficeScreen). */
export function OfficeButton() {
  const t = useT();
  const user = useApp((s) => s.user);
  const goto = useApp((s) => s.goto);
  if (!user || !hasOfficeAccess(user.role)) return null;
  return (
    <Button size="sm" variant="ghost" onClick={() => goto('office')}>
      <Icon name="briefcase" /> {t('office.open')}
    </Button>
  );
}

/**
 * Store name, sync state and the screen's actions (`children`). Under 1024 px the actions move to a menu;
 * `pinned` ones stay visible. The menu is only hidden with CSS: its buttons own dialogs (PrinterButton…).
 */
export function TopBar({ children, pinned }: { children?: ReactNode; pinned?: ReactNode }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const device = useApp((s) => s.device);
  const user = useApp((s) => s.user);
  const printerError = usePrinterStatus((s) => s.error);
  const [open, setOpen] = useState(false);
  const menu = Boolean(children || pinned);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="relative z-20 flex shrink-0 items-center gap-2 bg-white px-3 py-2 shadow-sm sm:gap-3 sm:px-4 short:py-1 print:hidden">
      <BrandMark className="h-10 w-10 shrink-0 sm:h-11 sm:w-11 short:h-9 short:w-9" />
      <div className="min-w-0">
        <div className="truncate text-base font-bold leading-tight text-slate-900 sm:text-lg">{settings.storeName}</div>
        <div className="truncate text-xs text-slate-500">
          {[device?.name, user?.name].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2 lg:max-xl:gap-0.5 lg:max-xl:[&_button]:px-2">
        {pinned}
        {open && <div aria-hidden className="fixed inset-0 lg:hidden" onClick={() => setOpen(false)} />}
        <div
          id="topbar-menu"
          onClick={() => setOpen(false)}
          className={cx(
            menu &&
              'max-lg:absolute max-lg:right-2 max-lg:top-full max-lg:mt-1 max-lg:max-h-[75dvh] max-lg:w-64 max-lg:flex-col max-lg:overflow-y-auto max-lg:rounded-2xl max-lg:border max-lg:border-slate-200 max-lg:bg-white max-lg:p-2 max-lg:shadow-xl max-lg:[&_button]:h-12 max-lg:[&_button]:w-full max-lg:[&_button]:justify-start max-lg:[&_button]:text-base',
            menu && (open ? 'max-lg:flex' : 'max-lg:hidden'),
            'lg:contents',
          )}
        >
          {children}
          <div className="lg:order-last">
            <LangSwitch />
          </div>
        </div>
        {/* Nothing to sync on a device used for the back-office only. */}
        {device && <SyncBadge />}
        {menu && (
          <Button
            size="sm"
            variant="ghost"
            className={cx('text-xl lg:hidden', printerError && 'bg-rose-100 text-rose-800')}
            aria-label={t('nav.menu')}
            aria-expanded={open}
            aria-controls="topbar-menu"
            onClick={() => setOpen((v) => !v)}
          >
            <Icon name={open ? 'xmark' : 'bars'} />
          </Button>
        )}
      </div>
      <BrandStripe className="absolute inset-x-0 bottom-0" />
    </header>
  );
}
