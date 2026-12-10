import { Fragment, useState } from 'react';
import { type MessageKey, useT } from '../../i18n/index.ts';
import { formatDateTime, money } from '../../lib/format.ts';
import { type AuditEntry, type DateRange, listAudit } from '../../office/api.ts';
import { useRemote } from '../../office/hooks.ts';
import { presetRange } from '../../office/logic.ts';
import { Badge, DataTable, DateRangeBar, ErrorBox, Pager, PageHeader, Select, td, Toolbar } from '../../office/ui.tsx';
import { useApp } from '../../state/app.ts';
import { cx } from '../../ui/kit.tsx';
import { BackupStatusBar } from './BackupStatus.tsx';

const PAGE_SIZE = 50;

/** Every action the API writes to the journal (apps/api: audit(...)). */
export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.password_change',
  'auth.refresh_reuse',
  'auth.device_failed',
  'cash_session.open',
  'cash_session.close',
  'sale.discount',
  'sale.price_mismatch',
  'sale.void',
  'sale.refund',
  'customer.create',
  'customer.update',
  'customer.delete',
  'customer.payment',
  'customer.credit_limit_exceeded',
  'product.create',
  'product.update',
  'product.price_change',
  'product.deactivate', // no longer written: entries from before products could be deleted
  'product.delete',
  'category.create',
  'category.update',
  'category.delete',
  'stock.move',
  'stock.inventory',
  'stock.negative',
  'purchase.create',
  'purchase.update',
  'purchase.receive',
  'purchase.cancel',
  'purchase.delete',
  'supplier.create',
  'supplier.update',
  'supplier.delete',
  'user.create',
  'user.update',
  'user.delete',
  'device.create',
  'device.update',
  'device.delete',
  'device.rotate_secret',
  'settings.update',
] as const;

/** Actions worth a second look get a colour. */
const TONE: Record<string, 'red' | 'amber' | 'blue'> = {
  'auth.login_failed': 'amber',
  'auth.refresh_reuse': 'red',
  'auth.device_failed': 'amber',
  'sale.void': 'red',
  'sale.refund': 'amber',
  'sale.discount': 'blue',
  'sale.price_mismatch': 'amber',
  'stock.negative': 'red',
  'customer.credit_limit_exceeded': 'red',
  'product.price_change': 'blue',
  'product.delete': 'amber',
  'category.delete': 'amber',
  'customer.delete': 'amber',
  'supplier.delete': 'amber',
  'purchase.delete': 'amber',
  'user.delete': 'red',
  'device.delete': 'red',
};

/** Keys whose values are amounts in cents. */
const MONEY_KEYS = new Set(['amount', 'total', 'discount', 'subtotal', 'balance', 'creditLimit', 'from', 'to', 'soldAt', 'catalogue']);

function summarize(detail: AuditEntry['detail']): string {
  if (!detail) return '';
  return Object.entries(detail)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}: ${typeof v === 'number' && MONEY_KEYS.has(k) ? money(v) : String(v)}`)
    .join(' · ');
}

export function AuditPage() {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const users = useApp((s) => s.users);
  const [range, setRange] = useState<DateRange>(() => presetRange('last7', new Date(), timezone));
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const log = useRemote(
    (s) => listAudit(s, { ...range, action: action || undefined, userId: userId || undefined, page, pageSize: PAGE_SIZE }),
    [range.from, range.to, action, userId, page],
  );
  const rows = log.data?.items ?? [];
  const actionLabel = (a: string) => {
    const key = `audit.action.${a}` as MessageKey;
    const label = t(key);
    return label === key ? a : label;
  };
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  return (
    <>
      <PageHeader title={t('office.nav.audit')} />
      <p className="-mt-2 mb-3 text-sm text-slate-500">{t('office.audit.hint')}</p>
      <BackupStatusBar />
      <Toolbar>
        <DateRangeBar value={range} onChange={reset(setRange)} />
        <Select value={action} onChange={(e) => reset(setAction)(e.target.value)} aria-label={t('office.audit.action')}>
          <option value="">{t('office.audit.allActions')}</option>
          {AUDIT_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {actionLabel(a)}
            </option>
          ))}
        </Select>
        {/* Unknown to the owner on a device that is not a register. */}
        {users.length > 0 && (
          <Select value={userId} onChange={(e) => reset(setUserId)(e.target.value)} aria-label={t('office.audit.user')}>
            <option value="">{t('office.audit.allUsers')}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        )}
      </Toolbar>
      <ErrorBox error={log.error} onRetry={log.reload} />
      <DataTable
        loading={log.loading}
        empty={rows.length === 0}
        columns={[t('office.audit.when'), t('office.audit.action'), t('office.audit.user'), t('office.audit.detail')]}
      >
        {rows.map((e) => (
          <Fragment key={e.id}>
            <tr className="cursor-pointer hover:bg-brand-50/50" onClick={() => setOpen(open === e.id ? null : e.id)}>
              <td className={cx(td, 'whitespace-nowrap font-mono text-sm')}>{formatDateTime(e.createdAt, timezone)}</td>
              <td className={td}>
                <Badge tone={TONE[e.action] ?? 'slate'}>{actionLabel(e.action)}</Badge>
              </td>
              <td className={td}>{e.userName ?? <span className="text-slate-400">{t('office.audit.system')}</span>}</td>
              <td className={cx(td, 'max-w-md truncate text-sm text-slate-600')}>{summarize(e.detail)}</td>
            </tr>
            {open === e.id && (
              <tr className="bg-slate-50">
                <td colSpan={4} className="px-3 py-3">
                  <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 break-all text-sm">
                    <dt className="text-slate-500">{t('office.audit.entity')}</dt>
                    <dd className="font-mono">{e.entity}</dd>
                    {e.entityId && (
                      <>
                        <dt className="text-slate-500">{t('office.audit.entityId')}</dt>
                        <dd className="font-mono">{e.entityId}</dd>
                      </>
                    )}
                    {e.ip && (
                      <>
                        <dt className="text-slate-500">IP</dt>
                        <dd className="font-mono">{e.ip}</dd>
                      </>
                    )}
                  </dl>
                  {e.detail && (
                    <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-white p-3 text-xs">{JSON.stringify(e.detail, null, 2)}</pre>
                  )}
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </DataTable>
      {log.data && <Pager page={page} pageSize={PAGE_SIZE} total={log.data.total} onPage={setPage} />}
    </>
  );
}
