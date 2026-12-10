import { useLiveQuery } from 'dexie-react-hooks';
import { codedMessage } from '../../i18n/errors.ts';
import { type MessageKey, useLang, useT } from '../../i18n/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useApp } from '../../state/app.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Alert, Button, Modal } from '../../ui/kit.tsx';

/** A server's address as a person knows it: none stored means the one this page came from. */
export const serverLabel = (url: string): string => url || globalThis.location?.origin || '';

/** Where sync stands: no answer, a refusal, and the ops the server refused for good (SPEC §9.2 `conflict`). */
export function SyncIssuesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const db = useApp((s) => s.db);
  const engine = useApp((s) => s.engine);
  const settings = useApp((s) => s.settings);
  const sync = useApp((s) => s.sync);
  const url = useApp((s) => serverLabel(s.device?.serverUrl ?? ''));
  const ops = useLiveQuery(() => db.outbox.where('status').equals('conflict').toArray(), [db]) ?? [];
  const refused = sync.lastError?.code === 'INVALID_DEVICE_CREDENTIALS' || sync.lastError?.code === 'DEVICE_DISABLED';
  const problem = !sync.online
    ? t('sync.unreachable', { url })
    : refused
      ? t('sync.refused')
      : sync.lastError && codedMessage(lang, sync.lastError);

  const retry = () => void (ops.length > 0 ? engine?.retryConflicts() : engine?.syncNow({ force: true }));

  return (
    <Modal
      title={t(ops.length > 0 ? 'sync.issues' : 'sync.title')}
      onClose={onClose}
      wide={ops.length > 0}
      footer={
        <>
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" disabled={sync.syncing} onClick={retry}>
            {sync.syncing ? t('sync.syncing') : t(ops.length > 0 || problem ? 'sync.retry' : 'sync.now')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="sync-dialog">
        {problem && (
          <Alert>
            <p className="font-semibold">{problem}</p>
            <p className="mt-1">{t('sync.kept')}</p>
          </Alert>
        )}
        {sync.pending > 0 ? (
          <Alert tone="info">{t('sync.waiting', { n: sync.pending })}</Alert>
        ) : (
          !problem && ops.length === 0 && (
            <Alert tone="ok">
              <Icon name="circle-check" /> {t('sync.allSent')}
            </Alert>
          )
        )}
        <p className="text-sm text-slate-500">
          {t('sync.lastSync', { time: sync.lastSyncAt ? formatDateTime(sync.lastSyncAt, settings.timezone) : t('sync.never') })}
        </p>
        {ops.length > 0 && <Alert tone="warn">{t('sync.issuesHint')}</Alert>}
        {ops.map((op) => (
          <div key={op.opId} className="rounded-xl border border-slate-200 p-3 text-sm">
            <div className="flex justify-between gap-2 text-xs text-slate-500">
              <span className="font-semibold">{t(`sync.op.${op.type}` as MessageKey)}</span>
              <span className="font-mono">{formatDateTime(op.createdAt, settings.timezone)}</span>
            </div>
            <div className="mt-1 font-semibold text-slate-900">{op.lastError && codedMessage(lang, op.lastError)}</div>
            <div className="break-all font-mono text-xs text-slate-500">
              {op.lastError?.code} · {String(op.data.number ?? op.entityId)}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
