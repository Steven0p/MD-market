import { useT } from '../../i18n/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { backupStatus } from '../../office/api.ts';
import { useRemote } from '../../office/hooks.ts';
import { backupHealth } from '../../office/logic.ts';
import { useApp } from '../../state/app.ts';
import { cx } from '../../ui/kit.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';

const TONES = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  stale: 'border-amber-300 bg-amber-50 text-amber-900',
  never: 'border-amber-300 bg-amber-50 text-amber-900',
  error: 'border-rose-300 bg-rose-50 text-rose-900',
  unwired: 'border-slate-200 bg-slate-50 text-slate-600',
} as const;

const ICONS = {
  ok: { name: 'circle-check', className: 'text-emerald-600' },
  stale: { name: 'triangle-exclamation', className: 'text-amber-600' },
  never: { name: 'triangle-exclamation', className: 'text-amber-600' },
  error: { name: 'circle-xmark', className: 'text-rose-600' },
  unwired: { name: 'floppy-disk', className: 'text-slate-500' },
} as const satisfies Record<string, { name: IconName; className: string }>;

/** Last automatic backup (SPEC §11.1), on Settings and Journal: a failure must not go unnoticed. */
export function BackupStatusBar() {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const status = useRemote(backupStatus, []);
  if (!status.data) return null; // older server or no access: say nothing rather than alarm
  const health = backupHealth(status.data, new Date());
  const { lastSuccess, lastError } = status.data;
  const when = (iso: string) => formatDateTime(iso, timezone);
  return (
    <div role="status" className={cx('mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border px-4 py-3 text-sm', TONES[health])}>
      <Icon name={ICONS[health].name} className={cx('text-base', ICONS[health].className)} />
      <strong>{t('office.backup.title')}</strong>
      {health === 'ok' && lastSuccess && <span>{t('office.backup.ok', { date: when(lastSuccess.at), size: lastSuccess.size })}</span>}
      {health === 'stale' && lastSuccess && <span>{t('office.backup.stale', { date: when(lastSuccess.at) })}</span>}
      {health === 'never' && <span>{t('office.backup.never')}</span>}
      {health === 'error' && lastError && (
        <span>
          {t('office.backup.error', { date: when(lastError.at), message: lastError.message })}
          {lastSuccess && ` · ${t('office.backup.lastGood', { date: when(lastSuccess.at) })}`}
        </span>
      )}
      {health === 'unwired' && <span>{t('office.backup.unwired')}</span>}
    </div>
  );
}
