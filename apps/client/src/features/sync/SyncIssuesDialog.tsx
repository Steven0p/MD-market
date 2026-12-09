import { useLiveQuery } from 'dexie-react-hooks';
import { useT } from '../../i18n/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, Modal } from '../../ui/kit.tsx';

/** Ops the server refused for good (SPEC §9.2 `conflict`): a person has to look at them. */
export function SyncIssuesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const db = useApp((s) => s.db);
  const engine = useApp((s) => s.engine);
  const settings = useApp((s) => s.settings);
  const ops = useLiveQuery(() => db.outbox.where('status').equals('conflict').toArray(), [db]) ?? [];

  return (
    <Modal
      title={t('sync.issues')}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" disabled={ops.length === 0} onClick={() => void engine?.retryConflicts()}>
            {t('sync.retry')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Alert tone="warn">{t('sync.issuesHint')}</Alert>
        {ops.map((op) => (
          <div key={op.opId} className="rounded-xl border border-slate-200 p-3 text-sm">
            <div className="flex justify-between font-mono text-xs text-slate-500">
              <span>{op.type}</span>
              <span>{formatDateTime(op.createdAt, settings.timezone)}</span>
            </div>
            <div className="mt-1 font-semibold text-slate-900">{op.lastError?.message}</div>
            <div className="font-mono text-xs text-slate-500">
              {op.lastError?.code} · {String(op.data.number ?? op.entityId)}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
