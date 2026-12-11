import { can } from '@mdmarket/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type MessageKey, useT } from '../../i18n/index.ts';
import { formatDateTime, htg, normalize } from '../../lib/format.ts';
import { newId } from '../../lib/ids.ts';
import {
  createInventory,
  createMove,
  expiringReport,
  getInventory,
  listAllStock,
  listCategories,
  listInventories,
  listMoves,
  listStock,
  lowStockReport,
  type StockMoveType,
  type StockRow,
} from '../../office/api.ts';
import { useDebounced, useMutation, useProductNames, useRemote } from '../../office/hooks.ts';
import { type CountDraft, emptyCount, emptyToNull, planInventory, resumeCount } from '../../office/logic.ts';
import {
  Badge,
  Checkbox,
  DataTable,
  ErrorBox,
  IntInput,
  PageHeader,
  Pager,
  SearchBox,
  Select,
  Tabs,
  td,
  tdNum,
  Toolbar,
} from '../../office/ui.tsx';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, fieldClass, Modal, TextInput } from '../../ui/kit.tsx';
import { useOfficeNav } from './nav.tsx';
import { Icon } from '../../ui/Icon.tsx';

const MOVE_TYPES: StockMoveType[] = ['in', 'out', 'loss', 'adjust'];

/** Alerts (cahier de charge F10): products under their minimum, lots that expire soon or already expired. */
function StockAlerts({ onLowStock }: { onLowStock: () => void }) {
  const t = useT();
  const go = useOfficeNav();
  const allowed = useApp((s) => !!s.user && can(s.user.role, 'report.sales'));
  const low = useRemote((s) => (allowed ? lowStockReport(s) : Promise.resolve(null)), [allowed]);
  const expiry = useRemote((s) => (allowed ? expiringReport(s) : Promise.resolve(null)), [allowed]);
  const lowCount = low.data?.total ?? 0;
  const lots = expiry.data?.totals.lots ?? 0;
  const expired = expiry.data?.totals.expired ?? 0;
  if (!lowCount && !lots) return null;
  const chip = 'rounded-xl border px-4 py-2.5 text-left text-sm font-semibold hover:shadow-sm';
  return (
    <div className="mb-4 flex flex-wrap gap-3" data-testid="stock-alerts">
      {lowCount > 0 && (
        <button type="button" className={cx(chip, 'border-amber-300 bg-amber-50 text-amber-900')} onClick={onLowStock}>
          <Icon name="triangle-exclamation" /> {t('office.stock.alertLow', { n: lowCount })}
        </button>
      )}
      {lots > 0 && (
        <button
          type="button"
          className={cx(chip, expired > 0 ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-amber-300 bg-amber-50 text-amber-900')}
          onClick={() => go({ section: 'reports', tab: 'expiring' })}
        >
          <Icon name="hourglass-half" /> {t('office.stock.alertExpiry', { n: lots, days: expiry.data!.days })}
          {expired > 0 && ` · ${t('office.stock.alertExpired', { n: expired })}`} <Icon name="arrow-right" />
        </button>
      )}
    </div>
  );
}

export function StockPage() {
  const t = useT();
  const [tab, setTab] = useState<'levels' | 'inventory'>('levels');
  return (
    <>
      <PageHeader title={t('office.nav.stock')} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'levels', label: t('office.stock.levels') },
          { id: 'inventory', label: t('office.stock.inventories') },
        ]}
      />
      {tab === 'levels' ? <StockLevels /> : <Inventories />}
    </>
  );
}

function StockLevels() {
  const t = useT();
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim());
  const [categoryId, setCategoryId] = useState('');
  const [belowMin, setBelowMin] = useState(false);
  const [page, setPage] = useState(1);
  const [moving, setMoving] = useState<StockRow | null>(null);
  useEffect(() => {
    setPage(1);
  }, [q, categoryId, belowMin]);

  const categories = useRemote(listCategories, []);
  const stock = useRemote(
    (s) => listStock(s, { q: q || undefined, categoryId: categoryId || undefined, belowMin: belowMin || undefined, page, pageSize: 50 }),
    [q, categoryId, belowMin, page],
  );
  const items = stock.data?.items ?? [];

  return (
    <>
      <StockAlerts onLowStock={() => setBelowMin(true)} />
      <Toolbar>
        <SearchBox value={query} onChange={setQuery} placeholder={t('office.product.search')} />
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label={t('office.product.category')}>
          <option value="">{t('office.allCategories')}</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Checkbox checked={belowMin} onChange={setBelowMin} label={t('office.stock.belowMin')} />
      </Toolbar>
      <ErrorBox error={stock.error} onRetry={stock.reload} />
      <DataTable
        loading={stock.loading}
        empty={items.length === 0}
        columns={[
          t('office.product.name'),
          t('office.product.codes'),
          { label: t('office.product.stock'), right: true },
          { label: t('office.product.minStock'), right: true },
          { label: t('office.stock.value'), right: true },
          '',
        ]}
      >
        {items.map((r) => (
          <tr key={r.productId}>
            <td className={cx(td, 'font-semibold')}>{r.name}</td>
            <td className={cx(td, 'font-mono text-xs text-slate-500')}>{r.barcode ?? r.sku}</td>
            <td className={cx(tdNum, r.stock <= 0 ? 'font-bold text-rose-700' : r.stock <= r.minStock && 'font-semibold text-amber-700')}>{r.stock}</td>
            <td className={tdNum}>{r.minStock}</td>
            <td className={tdNum}>{htg(Math.max(0, r.stock) * r.costPrice)}</td>
            <td className={cx(td, 'text-right')}>
              <Button size="sm" onClick={() => setMoving(r)}>
                {t('office.stock.moves')}
              </Button>
            </td>
          </tr>
        ))}
      </DataTable>
      {stock.data && <Pager page={page} pageSize={50} total={stock.data.total} onPage={setPage} />}
      {moving && (
        <MovesDialog
          row={moving}
          onClose={() => setMoving(null)}
          onMoved={stock.reload}
        />
      )}
    </>
  );
}

function MovesDialog({ row, onClose, onMoved }: { row: StockRow; onClose: () => void; onMoved: () => void }) {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const moves = useRemote((s) => listMoves(s, row.productId), [row.productId]);
  const { run, busy, error } = useMutation();
  const [type, setType] = useState<StockMoveType>('in');
  const [qty, setQty] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [current, setCurrent] = useState(row.stock);

  const needsReason = type !== 'in';
  const valid = qty !== null && qty !== 0 && (type === 'adjust' || qty > 0) && (!needsReason || reason.trim().length > 0);

  const submit = async () => {
    if (!valid) return;
    const move = await run(
      (s) => createMove(s, { id: newId(), productId: row.productId, type, qty: qty!, reason: emptyToNull(reason) }),
      { affectsRegister: true },
    );
    if (move) {
      setCurrent((c) => c + move.qty);
      setQty(null);
      setReason('');
      moves.reload();
      onMoved();
    }
  };

  return (
    <Modal wide title={`${t('office.stock.moves')} · ${row.name}`} onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 rounded-xl bg-slate-50 px-4 py-3">
        <span className="text-slate-500">{t('office.product.stock')}</span>
        <span className="font-mono text-2xl font-bold">{current}</span>
      </div>
      <form
        className="mb-5 grid items-end gap-3 md:grid-cols-[auto_8rem_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={t('office.stock.moveType')}>
          <Select className="w-full" value={type} onChange={(e) => setType(e.target.value as StockMoveType)}>
            {MOVE_TYPES.map((m) => (
              <option key={m} value={m}>
                {t(`office.move.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('pos.qty')}>
          <IntInput value={qty} onChange={setQty} min={type === 'adjust' ? -1 : 0} aria-label={t('pos.qty')} />
        </Field>
        <Field label={needsReason ? `${t('office.stock.reason')} *` : t('office.stock.reason')}>
          <TextInput value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" disabled={!valid || busy}>
          {t('office.stock.record')}
        </Button>
      </form>
      {type === 'adjust' && <p className="-mt-3 mb-4 text-xs text-slate-500">{t('office.stock.adjustHint')}</p>}
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <ErrorBox error={moves.error} onRetry={moves.reload} />
      <DataTable
        loading={moves.loading}
        empty={(moves.data?.items ?? []).length === 0}
        columns={[t('receipt.date'), t('office.stock.moveType'), t('office.stock.source'), { label: t('pos.qty'), right: true }, t('office.stock.reason'), t('office.by')]}
      >
        {(moves.data?.items ?? []).map((m) => (
          <tr key={m.id}>
            <td className={cx(td, 'whitespace-nowrap')}>{formatDateTime(m.createdAt, timezone)}</td>
            <td className={td}>{t(`office.move.${m.type}`)}</td>
            <td className={td}>
              <Badge>{t(`office.source.${m.sourceType}` as MessageKey)}</Badge>
            </td>
            <td className={cx(tdNum, m.qty > 0 ? 'text-emerald-700' : 'text-rose-700')}>
              {m.qty > 0 ? '+' : ''}
              {m.qty}
            </td>
            <td className={cx(td, 'text-slate-600')}>{m.reason}</td>
            <td className={td}>{m.userName}</td>
          </tr>
        ))}
      </DataTable>
    </Modal>
  );
}

function Inventories() {
  const t = useT();
  useProductNames(); // loaded before the dialog needs them
  const timezone = useApp((s) => s.settings.timezone);
  const [page, setPage] = useState(1);
  const [counting, setCounting] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const list = useRemote((s) => listInventories(s, page), [page]);
  const items = list.data?.items ?? [];

  if (counting) {
    return (
      <CountSheet
        onDone={(id) => {
          setCounting(false);
          list.reload();
          if (id) setViewing(id);
        }}
      />
    );
  }

  return (
    <>
      <Toolbar>
        <Button variant="primary" onClick={() => setCounting(true)}>
          <Icon name="plus" /> {t('office.inventory.new')}
        </Button>
      </Toolbar>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <DataTable
        loading={list.loading}
        empty={items.length === 0}
        columns={[t('receipt.date'), t('office.by'), { label: t('office.inventory.lines'), right: true }, { label: t('office.inventory.adjustments'), right: true }, t('office.note')]}
      >
        {items.map((inv) => (
          <tr key={inv.id} className="cursor-pointer hover:bg-brand-50/50" onClick={() => setViewing(inv.id)}>
            <td className={cx(td, 'whitespace-nowrap')}>{formatDateTime(inv.createdAt, timezone)}</td>
            <td className={td}>{inv.userName}</td>
            <td className={tdNum}>{inv.lines}</td>
            <td className={tdNum}>{inv.adjustments > 0 ? <Badge tone="amber">{inv.adjustments}</Badge> : 0}</td>
            <td className={cx(td, 'text-slate-600')}>{inv.note}</td>
          </tr>
        ))}
      </DataTable>
      {list.data && <Pager page={page} pageSize={50} total={list.data.total} onPage={setPage} />}
      {viewing && <InventoryDialog id={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function InventoryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const names = useProductNames();
  const inv = useRemote((s) => getInventory(s, id), [id]);
  const [onlyDiff, setOnlyDiff] = useState(true);
  const rows = (inv.data?.items ?? [])
    .filter((i) => !onlyDiff || i.diff !== 0)
    .sort((a, b) => (names.get(a.productId) ?? '').localeCompare(names.get(b.productId) ?? '', 'fr'));

  return (
    <Modal wide title={inv.data ? `${t('office.inventory.title')} · ${formatDateTime(inv.data.createdAt, timezone)}` : t('office.inventory.title')} onClose={onClose}>
      <ErrorBox error={inv.error} onRetry={inv.reload} />
      {inv.data?.note && <p className="mb-3 text-slate-600">{inv.data.note}</p>}
      <Toolbar>
        <Checkbox checked={onlyDiff} onChange={setOnlyDiff} label={t('office.inventory.onlyDiff')} />
      </Toolbar>
      <DataTable
        loading={inv.loading}
        empty={rows.length === 0}
        columns={[t('office.product.name'), { label: t('office.inventory.expected'), right: true }, { label: t('office.inventory.counted'), right: true }, { label: t('session.difference'), right: true }]}
      >
        {rows.map((i) => (
          <tr key={i.id}>
            <td className={td}>{names.get(i.productId) ?? i.productId}</td>
            <td className={tdNum}>{i.expected}</td>
            <td className={tdNum}>{i.counted}</td>
            <td className={cx(tdNum, i.diff < 0 ? 'text-rose-700' : i.diff > 0 && 'text-emerald-700')}>
              {i.diff > 0 ? '+' : ''}
              {i.diff}
            </td>
          </tr>
        ))}
      </DataTable>
    </Modal>
  );
}

/**
 * The count in progress. Counting shelves takes longer than the inactivity lock allows: it waits on this
 * device until the same person validates it or starts again.
 */
const countKey = (userId: string) => `mdmarket.count.${userId}`;
function loadCount(userId: string): CountDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(countKey(userId)) ?? 'null') as Partial<CountDraft> | null;
    if (saved?.cells) return { ...emptyCount(), ...saved };
  } catch {
    // unreadable or no storage: start from nothing
  }
  return emptyCount();
}
function saveCount(userId: string, draft: CountDraft): void {
  try {
    if (draft.note || Object.values(draft.cells).some((c) => c !== '')) localStorage.setItem(countKey(userId), JSON.stringify(draft));
    else localStorage.removeItem(countKey(userId));
  } catch {
    // no storage: the count lives as long as the screen
  }
}

/** Physical count (SPEC §6.7): blank = not counted; the server turns differences into adjustments. */
function CountSheet({ onDone }: { onDone: (inventoryId: string | null) => void }) {
  const t = useT();
  const [categoryId, setCategoryId] = useState('');
  const categories = useRemote(listCategories, []);
  // Every product: the category only filters what is shown, so what was counted in another one still counts.
  const rows = useRemote((s) => listAllStock(s), []);
  const userId = useApp((s) => s.user?.id ?? '');
  const timezone = useApp((s) => s.settings.timezone);
  const [count, setCount] = useState(() => loadCount(userId));
  const { cells, note } = count;
  const [filter, setFilter] = useState('');
  // When the count taken up again was last changed, and the products whose stock has moved since.
  const [resumed, setResumed] = useState(Object.keys(cells).length > 0 ? count.at : null);
  const [moved, setMoved] = useState<string[]>([]);
  useEffect(() => {
    saveCount(userId, count);
  }, [userId, count]);
  const checked = useRef(false);
  useEffect(() => {
    if (!rows.data || checked.current) return;
    checked.current = true;
    const again = resumeCount(count, rows.data);
    if (again.moved.length === 0) return;
    setCount(again.draft);
    setMoved(again.moved.map((r) => r.name));
  }, [rows.data, count]);
  const setCell = (id: string, stock: number, value: string) =>
    setCount((c) => ({ ...c, cells: { ...c.cells, [id]: value }, base: { ...c.base, [id]: stock }, at: new Date().toISOString() }));
  const [confirming, setConfirming] = useState(false);
  const { run, busy, error } = useMutation();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  const all = rows.data ?? [];
  const visible = useMemo(() => {
    const f = normalize(filter);
    return all.filter(
      (r) => (!categoryId || r.categoryId === categoryId) && (!f || normalize(`${r.name} ${r.barcode ?? ''} ${r.sku ?? ''}`).includes(f)),
    );
  }, [all, filter, categoryId]);
  const plan = planInventory(all, cells);

  const submit = async () => {
    const id = newId();
    const res = await run((s) => createInventory(s, { id, note: emptyToNull(note), counts: plan.counts }), { affectsRegister: true });
    if (!res) return;
    saveCount(userId, emptyCount());
    onDone(id);
  };

  return (
    <>
      <Toolbar>
        <Button onClick={() => onDone(null)}>
          <Icon name="arrow-left" /> {t('common.back')}
        </Button>
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label={t('office.product.category')}>
          <option value="">{t('office.allCategories')}</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <SearchBox value={filter} onChange={setFilter} placeholder={t('office.product.search')} />
      </Toolbar>
      <Alert tone="info">{t('office.inventory.hint')}</Alert>
      <div className="my-3" />
      {resumed !== null && (
        <div className="mb-3">
          <Alert tone="warn">
            <div className="flex flex-wrap items-center gap-3">
              <span className="min-w-0 flex-1 break-words">
                {t('office.inventory.resumed', { time: resumed ? formatDateTime(resumed, timezone) : '—' })}
                {moved.length > 0 && <strong className="mt-1 block">{t('office.inventory.moved', { names: moved.join(', ') })}</strong>}
              </span>
              <Button
                size="sm"
                onClick={() => {
                  setCount(emptyCount());
                  setResumed(null);
                }}
              >
                {t('office.inventory.restart')}
              </Button>
            </div>
          </Alert>
        </div>
      )}
      <ErrorBox error={rows.error} onRetry={rows.reload} />
      <DataTable
        loading={rows.loading}
        empty={visible.length === 0}
        columns={[t('office.product.name'), t('office.product.codes'), { label: t('office.inventory.expected'), right: true }, { label: t('office.inventory.counted'), right: true }, { label: t('session.difference'), right: true }]}
      >
        {visible.map((r, i) => {
          const raw = cells[r.productId] ?? '';
          const counted = raw.trim() === '' ? null : Number(raw);
          const diff = counted === null || !Number.isInteger(counted) ? null : counted - r.stock;
          return (
            <tr key={r.productId} className={cx(diff !== null && diff !== 0 && 'bg-amber-50')}>
              <td className={cx(td, 'font-medium')}>{r.name}</td>
              <td className={cx(td, 'font-mono text-xs text-slate-500')}>{r.barcode ?? r.sku}</td>
              <td className={tdNum}>{r.stock}</td>
              <td className="px-3 py-1.5 text-right">
                <input
                  ref={(el) => {
                    inputs.current[i] = el;
                  }}
                  inputMode="numeric"
                  aria-label={`${t('office.inventory.counted')} ${r.name}`}
                  className={cx(fieldClass, 'h-10 w-28 text-right font-mono text-base', plan.invalid.includes(r.productId) && 'border-rose-500')}
                  value={raw}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCell(r.productId, r.stock, e.target.value.replace(/[^\d]/g, '').slice(0, 7))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      inputs.current[i + 1]?.focus();
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      inputs.current[i - 1]?.focus();
                    }
                  }}
                />
              </td>
              <td className={cx(tdNum, diff !== null && diff < 0 && 'text-rose-700', diff !== null && diff > 0 && 'text-emerald-700')}>
                {diff === null ? '' : `${diff > 0 ? '+' : ''}${diff}`}
              </td>
            </tr>
          );
        })}
      </DataTable>

      <div className="sticky bottom-0 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-lg sm:items-end sm:p-4">
        <div className="text-sm max-sm:order-1 max-sm:flex-1">
          <div>{t('office.inventory.countedLines', { n: plan.counts.length, total: all.length })}</div>
          <div className="font-semibold text-amber-700">{t('office.inventory.differences', { n: plan.differences })}</div>
        </div>
        <div className="min-w-60 flex-1 max-sm:w-full max-sm:flex-none short:hidden">
          <TextInput placeholder={t('office.note')} value={note} maxLength={300} onChange={(e) => setCount((c) => ({ ...c, note: e.target.value }))} />
        </div>
        <Button variant="primary" size="lg" className="max-sm:order-2 max-sm:h-12 max-sm:px-4 max-sm:text-base" disabled={plan.counts.length === 0 || busy} onClick={() => setConfirming(true)}>
          {t('office.inventory.validate')}
        </Button>
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {confirming && (
        <Modal
          title={t('office.inventory.validate')}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  void submit();
                }}
              >
                {t('common.confirm')}
              </Button>
            </>
          }
        >
          <p>{t('office.inventory.confirm', { n: plan.counts.length, d: plan.differences })}</p>
        </Modal>
      )}
    </>
  );
}
