import { can } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { formatDateTime, htg, money } from '../../lib/format.ts';
import { type Customer, createCustomer, deleteCustomer, getCustomer, listCustomers, updateCustomer } from '../../office/api.ts';
import { useDebounced, useMutation, useRemote } from '../../office/hooks.ts';
import { changedFields, emptyToNull } from '../../office/logic.ts';
import { Badge, Checkbox, DataTable, DeleteDialog, ErrorBox, Pager, PageHeader, RowActions, SearchBox, td, tdNum, Toolbar } from '../../office/ui.tsx';
import { paymentLabelKey } from '../../pos/tickets.ts';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, MoneyInput, TextInput } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

const PAGE_SIZE = 50;

/** Customers and their credit (SPEC §6.9). Payments themselves are taken at the register. */
export function CustomersPage() {
  const t = useT();
  const role = useApp((s) => s.user?.role);
  const canDelete = !!role && can(role, 'customer.credit');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [onlyOwing, setOnlyOwing] = useState(false);
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Customer | null>(null);
  const query = useDebounced(q);
  const list = useRemote(
    (s) => listCustomers(s, { q: query || undefined, owing: onlyOwing || undefined, page, pageSize: PAGE_SIZE }),
    [query, onlyOwing, page],
  );
  const rows = list.data?.items ?? [];
  const owed = list.data?.totalOwed ?? 0;

  return (
    <>
      <PageHeader
        title={t('office.nav.customers')}
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" /> {t('office.customer.new')}
          </Button>
        }
      />
      <Toolbar>
        <SearchBox
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(1);
          }}
          placeholder={t('office.customer.search')}
        />
        <Checkbox
          checked={onlyOwing}
          onChange={(v) => {
            setOnlyOwing(v);
            setPage(1);
          }}
          label={t('office.customer.withBalance')}
        />
        {owed > 0 && (
          <span className="ml-auto text-sm text-slate-600">
            {t('office.customer.totalOwed')}: <strong className="font-mono text-amber-700">{htg(owed)}</strong>
          </span>
        )}
      </Toolbar>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <DataTable
        loading={list.loading}
        empty={rows.length === 0}
        columns={[
          t('customer.name'),
          t('customer.phone'),
          { label: t('customer.balance'), right: true },
          { label: t('office.customer.creditLimit'), right: true },
          t('office.status'),
          { label: t('office.actions'), right: true },
        ]}
      >
        {rows.map((c) => {
          const over = c.creditLimit > 0 ? c.balance > c.creditLimit : c.balance > 0;
          return (
            <tr key={c.id} className={cx('cursor-pointer hover:bg-brand-50/50', !c.active && 'opacity-50')} onClick={() => setEditing(c)}>
              <td className={cx(td, 'font-semibold')}>{c.name}</td>
              <td className={td}>{c.phone ?? '—'}</td>
              <td className={cx(tdNum, c.balance > 0 && 'font-semibold text-amber-700', c.balance < 0 && 'text-emerald-700')}>{money(c.balance)}</td>
              <td className={tdNum}>{money(c.creditLimit)}</td>
              <td className={td}>
                {!c.active ? (
                  <Badge>{t('office.inactive')}</Badge>
                ) : over ? (
                  <Badge tone="red">{t('office.customer.overLimit')}</Badge>
                ) : (
                  <Badge tone="green">{t('office.active')}</Badge>
                )}
              </td>
              <RowActions name={c.name} onEdit={() => setEditing(c)} onDelete={canDelete ? () => setDeleting(c) : undefined} />
            </tr>
          );
        })}
      </DataTable>
      {list.data && <Pager page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} />}
      {editing && (
        <CustomerDialog
          customer={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={deleting.name}
          onDelete={(s) => deleteCustomer(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            if (rows.length === 1 && page > 1) setPage(page - 1);
            else list.reload();
          }}
        >
          <p>{t('office.delete.customer')}</p>
          {deleting.active && <p className="text-sm text-slate-500">{t('office.delete.orDeactivate')}</p>}
        </DeleteDialog>
      )}
    </>
  );
}

function CustomerDialog({ customer, onClose, onSaved }: { customer: Customer | null; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const role = useApp((s) => s.user?.role);
  const timezone = useApp((s) => s.settings.timezone);
  const canLimit = !!role && can(role, 'customer.credit');
  const { run, busy, error } = useMutation();
  const detail = useRemote((s) => (customer ? getCustomer(s, customer.id) : Promise.resolve(null)), [customer?.id]);
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    note: customer?.note ?? '',
  });
  const [creditLimit, setCreditLimit] = useState<number | null>(customer?.creditLimit ?? 0);
  const [active, setActive] = useState(customer?.active ?? true);
  const emailOk = form.email.trim() === '' || /\S+@\S+\.\S+/.test(form.email);
  const valid = form.name.trim().length >= 1 && emailOk && creditLimit !== null && creditLimit >= 0;

  const save = async () => {
    if (!valid) return;
    const next = {
      name: form.name.trim(),
      phone: emptyToNull(form.phone),
      email: emptyToNull(form.email),
      note: emptyToNull(form.note),
      ...(canLimit ? { creditLimit: creditLimit ?? 0 } : {}),
      active,
    };
    let saved;
    if (customer) {
      const patch = changedFields(
        {
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          note: customer.note,
          ...(canLimit ? { creditLimit: customer.creditLimit } : {}),
          active: customer.active,
        },
        next,
      );
      if (Object.keys(patch).length === 0) return onClose();
      saved = await run((s) => updateCustomer(s, customer.id, patch), { affectsRegister: true });
    } else {
      saved = await run((s) => createCustomer(s, next), { affectsRegister: true });
    }
    if (saved) onSaved();
  };

  const d = detail.data;
  return (
    <Modal
      wide
      title={customer ? customer.name : t('office.customer.new')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!valid || busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className={cx('grid gap-6', customer && 'md:grid-cols-2')}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label={`${t('customer.name')} *`}>
            <TextInput autoFocus={finePointer()} value={form.name} maxLength={150} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('customer.phone')}>
              <TextInput inputMode="tel" value={form.phone} maxLength={50} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label={t('office.customer.email')}>
              <TextInput type="email" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
          </div>
          {canLimit && (
            <Field label={t('office.customer.creditLimit')} hint={t('office.customer.limitHint')}>
              <MoneyInput value={creditLimit} onChange={setCreditLimit} />
            </Field>
          )}
          <Field label={t('office.note')}>
            <TextInput value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          {customer && <Checkbox checked={active} onChange={setActive} label={t('office.active')} />}
          {!emailOk && <Alert tone="warn">{t('office.customer.email')}</Alert>}
          {error && <Alert>{error}</Alert>}
          <button type="submit" hidden />
        </form>

        {customer && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-2xl bg-amber-50 px-4 py-3 text-amber-900">
              <span className="text-sm uppercase tracking-wide">{t('customer.balance')}</span>
              <span className="font-mono text-2xl font-bold">{htg(d?.balance ?? customer.balance)}</span>
            </div>
            <p className="text-sm text-slate-500">{t('office.customer.payAtRegister')}</p>
            <ErrorBox error={detail.error} onRetry={detail.reload} />
            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">{t('office.customer.recentSales')}</h3>
              {d && d.recentSales.length === 0 && <p className="text-sm text-slate-400">{t('office.customer.nothing')}</p>}
              <ul className="divide-y divide-slate-100 text-sm">
                {d?.recentSales.map((s) => (
                  <li key={s.id} className={cx('flex justify-between gap-2 py-1.5', s.status === 'voided' && 'line-through opacity-50')}>
                    <span>
                      <span className="font-mono">{s.number}</span> · {formatDateTime(s.createdAt, timezone)}
                    </span>
                    <span className="font-mono">{money(s.total)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">{t('office.customer.recentPayments')}</h3>
              {d && d.recentPayments.length === 0 && <p className="text-sm text-slate-400">{t('office.customer.nothing')}</p>}
              <ul className="divide-y divide-slate-100 text-sm">
                {d?.recentPayments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2 py-1.5">
                    <span>
                      {formatDateTime(p.createdAt, timezone)} · {t(paymentLabelKey(p.method))}
                      {p.note && <span className="text-slate-500"> · {p.note}</span>}
                    </span>
                    <span className="font-mono text-emerald-700">-{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </Modal>
  );
}
