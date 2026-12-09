import { type ReactNode, useState } from 'react';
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

  const tone = !sync.online ? 'bg-rose-100 text-rose-800' : sync.conflicts ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800';
  const dot = !sync.online ? 'bg-rose-500' : sync.conflicts ? 'bg-amber-500' : 'bg-emerald-500';
  const title = t('sync.lastSync', {
    time: sync.lastSyncAt ? formatTime(sync.lastSyncAt, settings.timezone) : t('sync.never'),
  });

  return (
    <>
      <button
        type="button"
        title={title}
        onClick={() => (sync.conflicts ? setShowIssues(true) : void engine?.syncNow())}
        className={cx('flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium', tone)}
      >
        <span className={cx('h-2.5 w-2.5 rounded-full', dot, sync.syncing && 'animate-pulse')} />
        {sync.syncing ? t('sync.syncing') : sync.online ? t('sync.online') : t('sync.offline')}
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

export function TopBar({ children }: { children?: ReactNode }) {
  const settings = useApp((s) => s.settings);
  const device = useApp((s) => s.device);
  const user = useApp((s) => s.user);
  return (
    <header className="relative flex items-center gap-3 bg-white px-4 py-2 shadow-sm print:hidden">
      <BrandMark className="h-11 w-11 shrink-0" />
      <div className="min-w-0">
        <div className="truncate text-lg font-bold text-slate-900">{settings.storeName}</div>
        <div className="truncate text-xs text-slate-500">
          {device?.name}
          {user && ` · ${user.name}`}
        </div>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {children}
        <SyncBadge />
        <LangSwitch />
      </div>
      <BrandStripe className="absolute inset-x-0 bottom-0" />
    </header>
  );
}
