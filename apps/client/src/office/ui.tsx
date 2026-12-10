import { type ReactNode, type SelectHTMLAttributes, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../i18n/index.ts';
import { SessionExpiredError, type UserSession } from '../lib/user-session.ts';
import { useApp } from '../state/app.ts';
import { Alert, Button, cx, fieldClass, Modal } from '../ui/kit.tsx';
import type { DateRange, Deleted } from './api.ts';
import { errorText } from '../lib/error-text.ts';
import { useMutation } from './hooks.ts';
import { presetRange, type RangePreset } from './logic.ts';
import { Icon } from '../ui/Icon.tsx';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-auto sm:ml-auto">{actions}</div>
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-end gap-2 max-sm:[&>select]:min-w-0 max-sm:[&>select]:flex-auto">{children}</div>;
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(fieldClass, 'h-11 pr-8 text-base', className)} />;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input
      type="search"
      className={cx(fieldClass, 'h-11 w-full text-base sm:max-w-sm')}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm font-medium text-slate-700">
      <input type="checkbox" className="h-5 w-5 shrink-0 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string }[] }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={(e) => {
            onChange(tab.id);
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' });
          }}
          className={cx(
            '-mb-px shrink-0 border-b-2 px-4 py-2.5 text-sm font-semibold',
            value === tab.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800',
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = 'slate', children }: { tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue'; children: ReactNode }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-900',
    red: 'bg-rose-100 text-rose-800',
    blue: 'bg-brand-100 text-brand-800',
  };
  return <span className={cx('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>;
}

/**
 * Table shell: header row from `columns`, body from children rows. On phones each row is a card
 * (.card-table in index.css) that needs its column names: they are written on the cells after every render.
 */
export function DataTable({
  columns,
  children,
  empty,
  loading,
  titleColumn = 0,
}: {
  columns: (string | { label: string; right?: boolean })[];
  children: ReactNode;
  empty?: boolean;
  loading?: boolean;
  /** Phones: the column that names the row, shown as the title of its card. */
  titleColumn?: number;
}) {
  const t = useT();
  const body = useRef<HTMLTableSectionElement>(null);
  useLayoutEffect(() => {
    for (const row of body.current?.rows ?? []) {
      if (row.cells.length !== columns.length) continue; // a full-width row (details, "nothing here")
      columns.forEach((c, i) => {
        const cell = row.cells[i]!;
        cell.dataset.label = typeof c === 'string' ? c : c.label;
        if (i === titleColumn) cell.dataset.title = '';
      });
    }
  });
  return (
    <div className="card-table overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {columns.map((c, i) => {
              const col = typeof c === 'string' ? { label: c } : c;
              return (
                <th key={i} className={cx('whitespace-nowrap px-3 py-2.5 font-semibold', col.right && 'text-right')}>
                  {col.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={body} className={cx('divide-y divide-slate-100', loading && 'opacity-50')}>
          {children}
          {empty && !loading && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-slate-400">
                {t('office.empty')}
              </td>
            </tr>
          )}
          {empty && loading && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-slate-400">
                {t('common.loading')}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export const td = 'px-3 py-2.5 align-middle';
export const tdNum = 'px-3 py-2.5 text-right font-mono whitespace-nowrap';

/**
 * The last cell of a row (under a column named office.actions): the buttons that view, edit or delete it.
 * Words only where there is room for them; on phones they are full-width buttons under the card.
 */
export function RowActions({ name, onView, onEdit, onDelete }: { name: string; onView?: () => void; onEdit?: () => void; onDelete?: () => void }) {
  const t = useT();
  const actions = [
    { key: 'view', label: t('office.view'), icon: 'eye', run: onView, danger: false },
    { key: 'edit', label: t('office.edit'), icon: 'pen', run: onEdit, danger: false },
    { key: 'delete', label: t('office.delete'), icon: 'trash', run: onDelete, danger: true },
  ] as const;
  return (
    // The row itself opens the record: a tap that just misses a button must not.
    <td data-actions="" className="whitespace-nowrap px-3 py-1.5 align-middle" onClick={(e) => e.stopPropagation()}>
      <div className="flex justify-end gap-1.5 max-sm:w-full max-sm:gap-2">
        {actions.map(
          (a) =>
            a.run && (
              <Button
                key={a.key}
                size="sm"
                variant={a.danger ? 'danger-outline' : 'secondary'}
                className="max-sm:flex-1 sm:max-xl:px-2.5"
                title={a.label}
                aria-label={`${a.label}: ${name}`}
                data-action={a.key}
                onClick={a.run}
              >
                <Icon name={a.icon} /> <span className="sm:max-xl:hidden">{a.label}</span>
              </Button>
            ),
        )}
      </div>
    </td>
  );
}

/** Asks before deleting; a refusal from the server (balance owed, open register…) shows here. */
export function DeleteDialog({
  name,
  children,
  onDelete,
  onDeleted,
  onClose,
  affectsRegister = true,
}: {
  name: string;
  /** What deleting changes, and what it does not. */
  children: ReactNode;
  onDelete: (s: UserSession) => Promise<Deleted>;
  onDeleted: () => void;
  onClose: () => void;
  affectsRegister?: boolean;
}) {
  const t = useT();
  const { run, busy, error } = useMutation();
  return (
    <Modal
      title={t('office.delete.title', { name })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            disabled={busy}
            data-testid="delete-confirm"
            onClick={() => void run(onDelete, { affectsRegister }).then((done) => done && onDeleted())}
          >
            <Icon name="trash" /> {t('office.delete')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {children}
        <p className="font-semibold text-rose-700">{t('office.delete.final')}</p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <p className="mt-2 text-sm text-slate-500">{t('office.count', { n: total })}</p>;
  return (
    <div className="mt-3 flex items-center gap-2 text-sm text-slate-600">
      <span>{t('office.count', { n: total })}</span>
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ‹
        </Button>
        <span>
          {page} / {pages}
        </span>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          ›
        </Button>
      </div>
    </div>
  );
}

/** Shows a load error; an expired session offers to sign in again. */
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useT();
  if (!error) return null;
  return (
    <div className="mb-3">
      <Alert>
        <div className="flex items-center gap-3">
          <span className="flex-1">{errorText(error)}</span>
          {error instanceof SessionExpiredError ? (
            <Button size="sm" onClick={() => useApp.getState().setOffice(null)}>
              {t('office.signInAgain')}
            </Button>
          ) : (
            onRetry && (
              <Button size="sm" onClick={onRetry}>
                {t('sync.retry')}
              </Button>
            )
          )}
        </div>
      </Alert>
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'red' | 'green' }) {
  return (
    <div className="@container rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      {/* Sized by its own box: "1,234,567.00" must fit whatever the number of columns. */}
      <div className={cx('mt-1 break-words font-mono text-lg font-bold text-[clamp(0.9375rem,12cqi,1.5rem)]', tone === 'red' && 'text-rose-700', tone === 'green' && 'text-emerald-700')}>{value}</div>
    </div>
  );
}

const PRESETS: RangePreset[] = ['today', 'yesterday', 'last7', 'thisMonth', 'lastMonth'];

export function DateRangeBar({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
      {PRESETS.map((p) => {
        const r = presetRange(p, new Date(), timezone);
        const active = r.from === value.from && r.to === value.to;
        return (
          <Button key={p} size="sm" variant={active ? 'primary' : 'secondary'} onClick={() => onChange(r)}>
            {t(`office.range.${p}`)}
          </Button>
        );
      })}
      <div className="flex items-center gap-2 max-sm:w-full">
        <input
          type="date"
          aria-label={t('office.range.from')}
          className={cx(fieldClass, 'h-9 min-w-0 text-sm max-sm:flex-1 pointer-coarse:h-11')}
          value={value.from}
          max={value.to}
          onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })}
        />
        <Icon name="arrow-right" className="text-slate-400" />
        <input
          type="date"
          aria-label={t('office.range.to')}
          className={cx(fieldClass, 'h-9 min-w-0 text-sm max-sm:flex-1 pointer-coarse:h-11')}
          value={value.to}
          min={value.from}
          onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })}
        />
      </div>
    </div>
  );
}

/** Integer input that reports numbers (or null while empty/invalid). */
export function IntInput({ value, onChange, min = 0, className, ...rest }: { value: number | null; onChange: (n: number | null) => void; min?: number; className?: string; 'aria-label'?: string; autoFocus?: boolean }) {
  // What is typed, so that a "-" on its way to "-5" stays on screen.
  const [text, setText] = useState(value === null ? '' : String(value));
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    setText(value === null ? '' : String(value));
  }, [value]);
  return (
    <input
      inputMode={min < 0 ? 'text' : 'numeric'} // number pads have no minus sign
      className={cx(fieldClass, 'w-full text-right font-mono', className ?? 'h-12 text-lg')}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const raw = e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '');
        const n = raw === '' || raw === '-' ? null : Number(raw);
        const next = n !== null && Number.isSafeInteger(n) ? n : null;
        last.current = next;
        setText(raw);
        onChange(next);
      }}
      {...rest}
    />
  );
}
