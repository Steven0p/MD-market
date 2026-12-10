import { useMemo, useState } from 'react';
import type { LocalProduct } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { formatDateTime, htg, money, normalize } from '../../lib/format.ts';
import { newId } from '../../lib/ids.ts';
import {
  cancelPurchase,
  createPurchase,
  createSupplier,
  deletePurchase,
  deleteSupplier,
  getPurchase,
  listPurchases,
  listSuppliers,
  type Purchase,
  type PurchaseInput,
  type PurchaseStatus,
  type PurchaseSummary,
  receivePurchase,
  type Supplier,
  updatePurchase,
  updateSupplier,
} from '../../office/api.ts';
import { useMutation, useProductNames, useRemote } from '../../office/hooks.ts';
import { emptyToNull } from '../../office/logic.ts';
import { Badge, Checkbox, DataTable, DeleteDialog, ErrorBox, IntInput, PageHeader, Pager, RowActions, SearchBox, Select, Tabs, td, tdNum, Toolbar } from '../../office/ui.tsx';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, fieldClass, Modal, MoneyInput, TextInput } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

const statusTone = { draft: 'blue', received: 'green', cancelled: 'slate' } as const;

export function PurchasesPage() {
  const t = useT();
  const [tab, setTab] = useState<'purchases' | 'suppliers'>('purchases');
  return (
    <>
      <PageHeader title={t('office.nav.purchases')} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'purchases', label: t('office.purchase.list') },
          { id: 'suppliers', label: t('office.suppliers') },
        ]}
      />
      {tab === 'purchases' ? <PurchaseList /> : <SupplierList />}
    </>
  );
}

function PurchaseList() {
  const t = useT();
  useProductNames(); // loaded before the dialogs need them
  const timezone = useApp((s) => s.settings.timezone);
  const [status, setStatus] = useState<PurchaseStatus | ''>('');
  const [supplierId, setSupplierId] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Purchase | 'new' | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<PurchaseSummary | null>(null);
  const opening = useMutation();
  const suppliers = useRemote((s) => listSuppliers(s), []);
  const purchases = useRemote(
    (s) => listPurchases(s, { status: status || undefined, supplierId: supplierId || undefined, page }),
    [status, supplierId, page],
  );
  const items = purchases.data?.items ?? [];
  // The list has no lines: read the order before editing it.
  const edit = async (id: string) => {
    const purchase = await opening.run((s) => getPurchase(s, id));
    if (purchase) setEditing(purchase);
  };

  return (
    <>
      <Toolbar>
        <Select value={status} onChange={(e) => setStatus(e.target.value as PurchaseStatus | '')} aria-label={t('office.status')}>
          <option value="">{t('office.all')}</option>
          {(['draft', 'received', 'cancelled'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`office.purchase.status.${s}`)}
            </option>
          ))}
        </Select>
        <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label={t('office.purchase.supplier')}>
          <option value="">{t('office.purchase.allSuppliers')}</option>
          {(suppliers.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <div className="ml-auto">
          <Button variant="primary" disabled={(suppliers.data ?? []).length === 0} onClick={() => setEditing('new')}>
            <Icon name="plus" /> {t('office.purchase.new')}
          </Button>
        </div>
      </Toolbar>
      {suppliers.data?.length === 0 && (
        <div className="mb-3">
          <Alert tone="info">{t('office.purchase.needSupplier')}</Alert>
        </div>
      )}
      <ErrorBox error={purchases.error ?? suppliers.error} onRetry={purchases.reload} />
      <ErrorBox error={opening.error} />
      <DataTable
        loading={purchases.loading}
        empty={items.length === 0}
        columns={[
          t('receipt.date'),
          t('office.purchase.supplier'),
          t('office.status'),
          { label: t('common.total'), right: true },
          t('office.purchase.receivedAt'),
          { label: t('office.actions'), right: true },
        ]}
      >
        {items.map((p) => (
          <tr key={p.id} className="cursor-pointer hover:bg-brand-50/50" onClick={() => setViewing(p.id)}>
            <td className={cx(td, 'whitespace-nowrap')}>{formatDateTime(p.createdAt, timezone)}</td>
            <td className={cx(td, 'font-semibold')}>{p.supplierName}</td>
            <td className={td}>
              <Badge tone={statusTone[p.status]}>{t(`office.purchase.status.${p.status}`)}</Badge>
            </td>
            <td className={tdNum}>{money(p.total)}</td>
            <td className={cx(td, 'whitespace-nowrap')}>{p.receivedAt ? formatDateTime(p.receivedAt, timezone) : ''}</td>
            <RowActions
              name={p.supplierName}
              onView={p.status === 'draft' ? undefined : () => setViewing(p.id)}
              onEdit={p.status === 'draft' ? () => void edit(p.id) : undefined}
              onDelete={p.status === 'received' ? undefined : () => setDeleting(p)}
            />
          </tr>
        ))}
      </DataTable>
      {purchases.data && <Pager page={page} pageSize={50} total={purchases.data.total} onPage={setPage} />}

      {viewing && (
        <PurchaseDialog
          id={viewing}
          onClose={() => setViewing(null)}
          onChanged={purchases.reload}
          onEdit={(p) => {
            setViewing(null);
            setEditing(p);
          }}
        />
      )}
      {editing && (
        <PurchaseEditor
          purchase={editing === 'new' ? null : editing}
          suppliers={(suppliers.data ?? []).filter((s) => s.active || (editing !== 'new' && s.id === editing.supplierId))}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            purchases.reload();
            setViewing(id);
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={`${deleting.supplierName} · ${htg(deleting.total)}`}
          affectsRegister={false}
          onDelete={(s) => deletePurchase(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            if (items.length === 1 && page > 1) setPage(page - 1);
            else purchases.reload();
          }}
        >
          <p>{t('office.delete.purchase')}</p>
        </DeleteDialog>
      )}
    </>
  );
}

interface DraftLine {
  key: string;
  productId: string;
  name: string;
  qty: number | null;
  unitCost: number | null;
  expiryDate: string;
}

function ProductPicker({ onPick }: { onPick: (p: LocalProduct) => void }) {
  const t = useT();
  const catalogue = useApp((s) => s.catalogue);
  const [query, setQuery] = useState('');
  const results = query.trim() ? catalogue.search(query, { limit: 8 }) : [];
  const pick = (p: LocalProduct) => {
    onPick(p);
    setQuery('');
  };
  return (
    <div className="relative">
      <input
        className={cx(fieldClass, 'h-11 w-full text-base')}
        placeholder={t('office.purchase.addProduct')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const exact = catalogue.byCode(query);
          if (exact) pick(exact);
          else if (results.length === 1) pick(results[0]!);
        }}
      />
      {results.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full justify-between gap-2 px-3 py-2 text-left hover:bg-brand-50" onClick={() => pick(p)}>
                <span>{p.name}</span>
                <span className="font-mono text-sm text-slate-500">{money(p.costPrice)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PurchaseEditor({
  purchase,
  suppliers,
  onClose,
  onSaved,
}: {
  purchase: Purchase | null;
  suppliers: Supplier[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const names = useProductNames();
  const { run, busy, error } = useMutation();
  const [supplierId, setSupplierId] = useState(purchase?.supplierId ?? suppliers[0]?.id ?? '');
  const [note, setNote] = useState(purchase?.note ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    () =>
      purchase?.items.map((i) => ({
        key: i.id,
        productId: i.productId,
        name: names.get(i.productId) ?? i.productId,
        qty: i.qty,
        unitCost: i.unitCost,
        expiryDate: i.expiryDate ?? '',
      })) ?? [],
  );

  const add = (p: LocalProduct) => {
    const existing = lines.find((l) => l.productId === p.id);
    if (existing) setLines(lines.map((l) => (l === existing ? { ...l, qty: (l.qty ?? 0) + 1 } : l)));
    else setLines([...lines, { key: newId(), productId: p.id, name: p.name, qty: 1, unitCost: p.costPrice, expiryDate: '' }]);
  };
  const update = (key: string, patch: Partial<DraftLine>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = lines.reduce((a, l) => a + (l.qty ?? 0) * (l.unitCost ?? 0), 0);
  const valid = supplierId && lines.length > 0 && lines.every((l) => l.qty !== null && l.qty > 0 && l.unitCost !== null);

  const save = async () => {
    if (!valid) return;
    const input: PurchaseInput = {
      supplierId,
      note: emptyToNull(note),
      items: lines.map((l) => ({ productId: l.productId, qty: l.qty!, unitCost: l.unitCost!, expiryDate: l.expiryDate || null })),
    };
    const saved = await run((s) => (purchase ? updatePurchase(s, purchase.id, input) : createPurchase(s, { id: newId(), ...input })));
    if (saved) onSaved(saved.id);
  };

  return (
    <Modal
      wide
      title={purchase ? t('office.purchase.edit') : t('office.purchase.new')}
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center font-mono text-lg font-bold">{htg(total)}</span>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!valid || busy} onClick={() => void save()}>
            {t('office.purchase.saveDraft')}
          </Button>
        </>
      }
    >
      <div className="mb-4 grid gap-3 md:grid-cols-2">
        <Field label={t('office.purchase.supplier')}>
          <Select className="w-full" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('office.note')}>
          <TextInput value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <ProductPicker onPick={add} />
      <div className="mt-3">
        <DataTable
          empty={lines.length === 0}
          columns={[t('office.product.name'), { label: t('pos.qty'), right: true }, { label: t('office.purchase.unitCost'), right: true }, t('office.purchase.expiry'), { label: t('common.total'), right: true }, '']}
        >
          {lines.map((l) => (
            <tr key={l.key}>
              {/* The catalogue may arrive after the lines of an existing order. */}
              <td className={cx(td, 'font-medium')}>{names.get(l.productId) ?? l.name}</td>
              <td className="w-28 px-2 py-1.5">
                <IntInput className="h-10 text-base" value={l.qty} onChange={(qty) => update(l.key, { qty })} aria-label={`${t('pos.qty')} ${l.name}`} />
              </td>
              <td className="w-40 px-2 py-1.5">
                <MoneyInput value={l.unitCost} onChange={(unitCost) => update(l.key, { unitCost })} />
              </td>
              <td className="w-44 px-2 py-1.5">
                <input type="date" className={cx(fieldClass, 'h-10 w-full text-sm')} value={l.expiryDate} onChange={(e) => update(l.key, { expiryDate: e.target.value })} />
              </td>
              <td className={tdNum}>{money((l.qty ?? 0) * (l.unitCost ?? 0))}</td>
              <td className="px-2">
                <button type="button" aria-label={t('pos.remove')} className="rounded p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>
                  <Icon name="xmark" />
                </button>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
    </Modal>
  );
}

function PurchaseDialog({ id, onClose, onChanged, onEdit }: { id: string; onClose: () => void; onChanged: () => void; onEdit: (p: Purchase) => void }) {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const names = useProductNames();
  const purchase = useRemote((s) => getPurchase(s, id), [id]);
  const { run, busy, error } = useMutation();
  const [receiving, setReceiving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const p = purchase.data;

  const cancel = async () => {
    setCancelling(false);
    if (await run((s) => cancelPurchase(s, id))) {
      purchase.reload();
      onChanged();
    }
  };

  return (
    <>
      <Modal
        wide
        title={p ? `${t('office.purchase.title')} · ${p.supplier.name}` : t('office.purchase.title')}
        onClose={onClose}
        footer={
          p?.status === 'draft' ? (
            <>
              <Button variant="danger" disabled={busy} onClick={() => setCancelling(true)}>
                {t('office.purchase.cancel')}
              </Button>
              <Button onClick={() => onEdit(p)}>{t('office.edit')}</Button>
              <Button variant="pay" disabled={busy} onClick={() => setReceiving(true)}>
                {t('office.purchase.receive')}
              </Button>
            </>
          ) : undefined
        }
      >
        <ErrorBox error={purchase.error} onRetry={purchase.reload} />
        {p && (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-600">
              <Badge tone={statusTone[p.status]}>{t(`office.purchase.status.${p.status}`)}</Badge>
              <span>
                {t('receipt.date')}: {formatDateTime(p.createdAt, timezone)}
              </span>
              {p.receivedAt && (
                <span>
                  {t('office.purchase.receivedAt')}: {formatDateTime(p.receivedAt, timezone)}
                </span>
              )}
              {p.note && <span>{p.note}</span>}
            </div>
            <DataTable
              empty={p.items.length === 0}
              columns={[
                t('office.product.name'),
                { label: t('pos.qty'), right: true },
                { label: t('office.purchase.received'), right: true },
                { label: t('office.purchase.unitCost'), right: true },
                t('office.purchase.expiry'),
                { label: t('common.total'), right: true },
              ]}
            >
              {p.items.map((i) => (
                <tr key={i.id}>
                  <td className={td}>{names.get(i.productId) ?? i.productId}</td>
                  <td className={tdNum}>{i.qty}</td>
                  <td className={cx(tdNum, i.receivedQty !== null && i.receivedQty !== i.qty && 'font-bold text-amber-700')}>{i.receivedQty ?? '—'}</td>
                  <td className={tdNum}>{money(i.unitCost)}</td>
                  <td className={td}>{i.expiryDate ?? ''}</td>
                  <td className={tdNum}>{money((i.receivedQty ?? i.qty) * i.unitCost)}</td>
                </tr>
              ))}
            </DataTable>
            <div className="mt-3 text-right font-mono text-xl font-bold">{htg(p.total)}</div>
          </>
        )}
        {error && (
          <div className="mt-3">
            <Alert>{error}</Alert>
          </div>
        )}
      </Modal>
      {receiving && p && (
        <ReceiveDialog
          purchase={p}
          onClose={() => setReceiving(false)}
          onReceived={() => {
            setReceiving(false);
            purchase.reload();
            onChanged();
          }}
        />
      )}
      {cancelling && (
        <Modal
          title={t('office.purchase.cancel')}
          onClose={() => setCancelling(false)}
          footer={
            <>
              <Button onClick={() => setCancelling(false)}>{t('common.back')}</Button>
              <Button variant="danger" onClick={() => void cancel()}>
                {t('common.confirm')}
              </Button>
            </>
          }
        >
          <p>{t('office.purchase.cancelConfirm')}</p>
        </Modal>
      )}
    </>
  );
}

/** Receiving creates the stock-in moves and updates each product's cost (SPEC §6.8). */
function ReceiveDialog({ purchase, onClose, onReceived }: { purchase: Purchase; onClose: () => void; onReceived: () => void }) {
  const t = useT();
  const names = useProductNames();
  const { run, busy, error } = useMutation();
  const [received, setReceived] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(purchase.items.map((i) => [i.id, i.qty])),
  );
  const [expiry, setExpiry] = useState<Record<string, string>>(() =>
    Object.fromEntries(purchase.items.map((i) => [i.id, i.expiryDate ?? ''])),
  );
  const valid = purchase.items.every((i) => received[i.id] !== null);
  const total = purchase.items.reduce((a, i) => a + (received[i.id] ?? 0) * i.unitCost, 0);

  const submit = async () => {
    const items = purchase.items.map((i) => ({ purchaseItemId: i.id, receivedQty: received[i.id]!, expiryDate: expiry[i.id] || null }));
    if (await run((s) => receivePurchase(s, purchase.id, items), { affectsRegister: true })) onReceived();
  };

  return (
    <Modal
      wide
      title={t('office.purchase.receive')}
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center font-mono text-lg font-bold">{htg(total)}</span>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="pay" disabled={!valid || busy} onClick={() => void submit()}>
            {t('office.purchase.confirmReceive')}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-600">{t('office.purchase.receiveHint')}</p>
      <DataTable
        columns={[t('office.product.name'), { label: t('office.purchase.ordered'), right: true }, { label: t('office.purchase.received'), right: true }, t('office.purchase.expiry')]}
      >
        {purchase.items.map((i) => (
          <tr key={i.id}>
            <td className={td}>{names.get(i.productId) ?? i.productId}</td>
            <td className={tdNum}>{i.qty}</td>
            <td className="w-28 px-2 py-1.5">
              <IntInput className="h-10 text-base" value={received[i.id] ?? null} onChange={(n) => setReceived({ ...received, [i.id]: n })} aria-label={`${t('office.purchase.received')} ${names.get(i.productId) ?? ''}`} />
            </td>
            <td className="w-44 px-2 py-1.5">
              <input type="date" className={cx(fieldClass, 'h-10 w-full text-sm')} value={expiry[i.id] ?? ''} onChange={(e) => setExpiry({ ...expiry, [i.id]: e.target.value })} />
            </td>
          </tr>
        ))}
      </DataTable>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
    </Modal>
  );
}

function SupplierList() {
  const t = useT();
  const suppliers = useRemote((s) => listSuppliers(s), []);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const rows = useMemo(() => {
    const q = normalize(query);
    return (suppliers.data ?? []).filter((s) => !q || normalize(`${s.name} ${s.phone ?? ''}`).includes(q));
  }, [suppliers.data, query]);

  return (
    <>
      <Toolbar>
        <SearchBox value={query} onChange={setQuery} placeholder={t('office.supplier.search')} />
        <div className="ml-auto">
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" /> {t('office.supplier.new')}
          </Button>
        </div>
      </Toolbar>
      <ErrorBox error={suppliers.error} onRetry={suppliers.reload} />
      <DataTable loading={suppliers.loading} empty={rows.length === 0} columns={[t('customer.name'), t('customer.phone'), t('office.supplier.email'), t('office.supplier.address'), { label: t('office.actions'), right: true }]}>
        {rows.map((s) => (
          <tr key={s.id} className={cx('cursor-pointer hover:bg-brand-50/50', !s.active && 'opacity-50')} onClick={() => setEditing(s)}>
            <td className={cx(td, 'font-semibold')}>
              {s.name} {!s.active && <Badge>{t('office.inactive')}</Badge>}
            </td>
            <td className={td}>{s.phone}</td>
            <td className={td}>{s.email}</td>
            <td className={td}>{s.address}</td>
            <RowActions name={s.name} onEdit={() => setEditing(s)} onDelete={() => setDeleting(s)} />
          </tr>
        ))}
      </DataTable>
      {editing && (
        <SupplierDialog
          supplier={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            suppliers.reload();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={deleting.name}
          affectsRegister={false}
          onDelete={(s) => deleteSupplier(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            suppliers.reload();
          }}
        >
          <p>{t('office.delete.supplier')}</p>
          {deleting.active && <p className="text-sm text-slate-500">{t('office.delete.orDeactivate')}</p>}
        </DeleteDialog>
      )}
    </>
  );
}

function SupplierDialog({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { run, busy, error } = useMutation();
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
  });
  const [active, setActive] = useState(supplier?.active ?? true);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const valid = form.name.trim().length > 0;

  const save = async () => {
    if (!valid) return;
    const input = { name: form.name.trim(), phone: emptyToNull(form.phone), email: emptyToNull(form.email), address: emptyToNull(form.address) };
    const saved = await run((s) => (supplier ? updateSupplier(s, supplier.id, { ...input, active }) : createSupplier(s, input)));
    if (saved) onSaved();
  };

  return (
    <Modal
      title={supplier ? supplier.name : t('office.supplier.new')}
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
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={`${t('customer.name')} *`}>
          <TextInput autoFocus={finePointer()} value={form.name} maxLength={150} onChange={set('name')} />
        </Field>
        <Field label={t('customer.phone')}>
          <TextInput inputMode="tel" value={form.phone} maxLength={50} onChange={set('phone')} />
        </Field>
        <Field label={t('office.supplier.email')}>
          <TextInput type="email" value={form.email} maxLength={200} onChange={set('email')} />
        </Field>
        <Field label={t('office.supplier.address')}>
          <TextInput value={form.address} maxLength={300} onChange={set('address')} />
        </Field>
        {supplier && <Checkbox checked={active} onChange={setActive} label={t('office.active')} />}
        {error && <Alert>{error}</Alert>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
