import { useEffect, useMemo, useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { money } from '../../lib/format.ts';
import { newId } from '../../lib/ids.ts';
import {
  type Category,
  createCategory,
  createProduct,
  deleteCategory,
  deleteProduct,
  listCategories,
  listProducts,
  type Product,
  type ProductInput,
  updateCategory,
  updateProduct,
} from '../../office/api.ts';
import type { UserSession } from '../../lib/user-session.ts';
import { useDebounced, useMutation, useRemote } from '../../office/hooks.ts';
import { changedFields, emptyToNull, findCategory, marginPct, parseTaxRate } from '../../office/logic.ts';
import { Badge, Checkbox, DataTable, DeleteDialog, ErrorBox, IntInput, PageHeader, Pager, RowActions, SearchBox, Select, td, tdNum, Toolbar } from '../../office/ui.tsx';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, MoneyInput, TextInput } from '../../ui/kit.tsx';
import { ComboBox } from '../../ui/ComboBox.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { ProductImportDialog } from './ProductImport.tsx';

const pct = (bp: number) => `${(bp / 100).toLocaleString('fr-FR')} %`;

function MarginBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="text-slate-400">—</span>;
  const tone = value < 0 ? 'red' : value < 10 ? 'amber' : 'green';
  return <Badge tone={tone}>{value.toLocaleString('fr-FR')} %</Badge>;
}

export function ProductsPage() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim());
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [managingCategories, setManagingCategories] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [q, categoryId, status]);
  const categories = useRemote(listCategories, []);
  const products = useRemote(
    (s) =>
      listProducts(s, {
        q: q || undefined,
        categoryId: categoryId || undefined,
        active: status === 'all' ? undefined : status === 'active',
        page,
        pageSize: 50,
      }),
    [q, categoryId, status, page],
  );
  const categoryName = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.name])), [categories.data]);
  const items = products.data?.items ?? [];
  // The category being looked at may just have been deleted.
  useEffect(() => {
    if (categoryId && categories.data && !categories.data.some((c) => c.id === categoryId)) setCategoryId('');
  }, [categories.data, categoryId]);

  return (
    <>
      <PageHeader
        title={t('office.nav.products')}
        actions={
          <>
            <Button onClick={() => setManagingCategories(true)}>{t('office.categories')}</Button>
            <Button data-testid="import-open" onClick={() => setImporting(true)}>
              <Icon name="file-import" /> {t('office.import.button')}
            </Button>
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Icon name="plus" /> {t('office.product.new')}
            </Button>
          </>
        }
      />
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
        <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={t('office.status')}>
          <option value="active">{t('office.activeOnly')}</option>
          <option value="inactive">{t('office.inactiveOnly')}</option>
          <option value="all">{t('office.all')}</option>
        </Select>
      </Toolbar>
      <ErrorBox error={products.error ?? categories.error} onRetry={products.reload} />
      <DataTable
        loading={products.loading}
        empty={items.length === 0}
        columns={[
          t('office.product.name'),
          t('office.product.codes'),
          t('office.product.category'),
          { label: t('office.product.salePrice'), right: true },
          { label: t('office.product.costPrice'), right: true },
          { label: t('office.product.margin'), right: true },
          { label: t('office.product.tax'), right: true },
          { label: t('office.product.stock'), right: true },
          { label: t('office.actions'), right: true },
        ]}
      >
        {items.map((p) => (
          <tr key={p.id} className={cx('cursor-pointer hover:bg-brand-50/50', !p.active && 'opacity-50')} onClick={() => setEditing(p)}>
            <td className={cx(td, 'font-semibold')}>
              {p.name} {p.quickKey && <Icon name="star" className="text-amber-500" title={t('office.product.quickKey')} />} {!p.active && <Badge>{t('office.inactive')}</Badge>}
            </td>
            <td className={cx(td, 'font-mono text-xs text-slate-500')}>
              {p.barcode}
              {p.sku && <div>{p.sku}</div>}
            </td>
            <td className={td}>{p.categoryId ? categoryName.get(p.categoryId) : '—'}</td>
            <td className={tdNum}>{money(p.salePrice)}</td>
            <td className={tdNum}>{money(p.costPrice)}</td>
            <td className={cx(td, 'text-right')}>
              <MarginBadge value={marginPct(p.salePrice, p.costPrice, p.taxRate, settings.pricesIncludeTax)} />
            </td>
            <td className={tdNum}>{pct(p.taxRate)}</td>
            <td className={cx(tdNum, p.stock <= 0 ? 'font-bold text-rose-700' : p.stock <= p.minStock && 'font-semibold text-amber-700')}>{p.stock}</td>
            <RowActions name={p.name} onEdit={() => setEditing(p)} onDelete={() => setDeleting(p)} />
          </tr>
        ))}
      </DataTable>
      {products.data && <Pager page={page} pageSize={50} total={products.data.total} onPage={setPage} />}

      {editing && (
        <ProductDialog
          product={editing === 'new' ? null : editing}
          categories={categories.data ?? []}
          onClose={() => setEditing(null)}
          onCategory={categories.reload}
          onSaved={() => {
            setEditing(null);
            products.reload();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={deleting.name}
          onDelete={(s) => deleteProduct(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            if (items.length === 1 && page > 1) setPage(page - 1);
            else products.reload();
          }}
        >
          {deleting.stock > 0 && <Alert tone="warn">{t('office.delete.productStock', { n: deleting.stock })}</Alert>}
          <p>{t('office.delete.product')}</p>
          {deleting.active && <p className="text-sm text-slate-500">{t('office.delete.orDeactivate')}</p>}
        </DeleteDialog>
      )}
      {importing && (
        <ProductImportDialog
          categories={categories.data ?? []}
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            products.reload();
            categories.reload();
          }}
        />
      )}
      {managingCategories && (
        <CategoriesDialog
          categories={categories.data ?? []}
          onChanged={categories.reload}
          onClose={() => {
            setManagingCategories(false);
            products.reload();
          }}
        />
      )}
    </>
  );
}

const toInput = (p: Product): ProductInput => ({
  name: p.name,
  sku: p.sku,
  barcode: p.barcode,
  categoryId: p.categoryId,
  salePrice: p.salePrice,
  costPrice: p.costPrice,
  taxRate: p.taxRate,
  minStock: p.minStock,
  quickKey: p.quickKey,
  active: p.active,
});

function ProductDialog({
  product,
  categories,
  onCategory,
  onClose,
  onSaved,
}: {
  product: Product | null;
  categories: Category[];
  /** A category was created. */
  onCategory: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { run, busy, error } = useMutation();
  const [form, setForm] = useState({
    name: product?.name ?? '',
    barcode: product?.barcode ?? '',
    sku: product?.sku ?? '',
    // Typed in percent; left empty, the store's rate.
    tax: product ? String(product.taxRate / 100) : '',
    quickKey: product?.quickKey ?? false,
    active: product?.active ?? true,
  });
  const [salePrice, setSalePrice] = useState<number | null>(product?.salePrice ?? null);
  const [costPrice, setCostPrice] = useState<number | null>(product?.costPrice ?? 0);
  const [minStock, setMinStock] = useState<number | null>(product?.minStock ?? 0);
  // What was typed; null = not touched (the category's name may still be on its way).
  const [typedCategory, setTypedCategory] = useState<string | null>(null);
  const category = typedCategory ?? categories.find((c) => c.id === product?.categoryId)?.name ?? '';
  const categoryTyped = category.trim().replace(/\s+/g, ' ');
  const knownCategory = findCategory(categories, categoryTyped);

  const taxRate = form.tax.trim() ? parseTaxRate(form.tax) : settings.defaultTaxRate;
  const valid = form.name.trim().length > 0 && salePrice !== null && costPrice !== null && minStock !== null && taxRate !== null;
  const margin = salePrice !== null && costPrice !== null && taxRate !== null ? marginPct(salePrice, costPrice, taxRate, settings.pricesIncludeTax) : null;

  /** The id of the category typed, created if nobody has it yet (looked up again: it may be new from another device). */
  const ensureCategory = async (s: UserSession): Promise<string | null> => {
    if (typedCategory === null) return product?.categoryId ?? null;
    if (!categoryTyped) return null;
    const known = knownCategory ?? findCategory(await listCategories(s), categoryTyped);
    if (known) return known.id;
    const created = await createCategory(s, categoryTyped);
    onCategory();
    return created.id;
  };

  const save = async () => {
    if (!valid || busy) return;
    const fields: Omit<ProductInput, 'categoryId'> = {
      name: form.name.trim(),
      barcode: emptyToNull(form.barcode),
      sku: emptyToNull(form.sku),
      salePrice: salePrice!,
      costPrice: costPrice!,
      taxRate: taxRate!,
      minStock: minStock!,
      quickKey: form.quickKey,
      active: form.active,
    };
    const saved = await run(
      async (s) => {
        const input: ProductInput = { ...fields, categoryId: await ensureCategory(s) };
        if (!product) return createProduct(s, { id: newId(), ...input });
        const patch = changedFields(toInput(product), input);
        return Object.keys(patch).length === 0 ? product : updateProduct(s, product.id, patch);
      },
      { affectsRegister: true },
    );
    if (saved !== undefined) onSaved();
  };

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  return (
    <Modal
      wide
      title={product ? product.name : t('office.product.new')}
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
        className="grid gap-4 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="md:col-span-2">
          <Field label={`${t('office.product.name')} *`}>
            <TextInput autoFocus={finePointer()} value={form.name} maxLength={200} onChange={set('name')} />
          </Field>
        </div>
        <Field label={t('office.product.barcode')} hint={t('office.product.barcodeHint')}>
          <TextInput
            className="font-mono"
            value={form.barcode}
            maxLength={64}
            onChange={set('barcode')}
            // A scanner ends with Enter: keep it from submitting the form.
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
        </Field>
        <Field label={t('office.product.sku')}>
          <TextInput className="font-mono" value={form.sku} maxLength={50} onChange={set('sku')} />
        </Field>
        <Field label={t('office.product.category')} hint={categoryTyped && !knownCategory ? t('office.product.categoryNew') : undefined}>
          <ComboBox
            label={t('office.product.category')}
            placeholder={t('office.product.categoryPlaceholder')}
            value={category}
            maxLength={100}
            options={categories.filter((c) => c.active).map((c) => c.name)}
            onChange={setTypedCategory}
          />
        </Field>
        <Field
          label={t('office.product.tax')}
          hint={t('office.product.taxHint', { rate: pct(settings.defaultTaxRate) })}
          error={taxRate === null ? t('office.import.issue.taxRate') : undefined}
        >
          <div className="relative">
            <TextInput
              className="pr-10 text-right font-mono"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={taxRate === null}
              value={form.tax}
              maxLength={8}
              onChange={set('tax')}
              onFocus={(e) => e.target.select()}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">%</span>
          </div>
        </Field>
        <Field label={`${t('office.product.salePrice')} *`} hint={settings.pricesIncludeTax ? t('pos.taxIncluded') : undefined}>
          <MoneyInput value={salePrice} onChange={setSalePrice} />
        </Field>
        <Field label={t('office.product.costPrice')}>
          <MoneyInput value={costPrice} onChange={setCostPrice} />
        </Field>
        <Field label={t('office.product.minStock')} hint={t('office.product.minStockHint')}>
          <IntInput value={minStock} onChange={setMinStock} />
        </Field>
        <div className="flex flex-col justify-end gap-1">
          <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
            <span>{t('office.product.margin')}</span>
            <MarginBadge value={margin} />
          </div>
          {product && (
            <div className="flex items-center justify-between px-3 text-sm text-slate-500">
              <span>{t('office.product.stock')}</span>
              <span className="font-mono">{product.stock}</span>
            </div>
          )}
        </div>
        <Checkbox checked={form.quickKey} onChange={(v) => setForm({ ...form, quickKey: v })} label={t('office.product.quickKey')} />
        <Checkbox checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label={t('office.product.active')} />
        {product && salePrice !== product.salePrice && (
          <div className="md:col-span-2">
            <Alert tone="info">{t('office.product.priceChange', { from: money(product.salePrice), to: money(salePrice ?? 0) })}</Alert>
          </div>
        )}
        {error && (
          <div className="md:col-span-2">
            <Alert>{error}</Alert>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function CategoriesDialog({ categories, onChanged, onClose }: { categories: Category[]; onChanged: () => void; onClose: () => void }) {
  const t = useT();
  const { run, busy, error } = useMutation();
  const [name, setName] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Category | null>(null);

  const add = async () => {
    if (!name.trim()) return;
    if (await run((s) => createCategory(s, name.trim()), { affectsRegister: true })) {
      setName('');
      onChanged();
    }
  };
  const patch = async (c: Category, change: Partial<Pick<Category, 'name' | 'active'>>) => {
    if (await run((s) => updateCategory(s, c.id, change), { affectsRegister: true })) onChanged();
  };

  return (
    <Modal title={t('office.categories')} onClose={onClose}>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextInput autoFocus placeholder={t('office.category.new')} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" className="shrink-0" disabled={busy || !name.trim()}>
          <Icon name="plus" /> {t('office.category.add')}
        </Button>
      </form>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <ul className="divide-y divide-slate-100">
        {categories.map((c) => {
          const draft = names[c.id] ?? c.name;
          return (
            <li key={c.id} className="flex items-center gap-2 py-2">
              <TextInput
                className={cx('h-10 text-base', !c.active && 'opacity-50')}
                value={draft}
                maxLength={100}
                onChange={(e) => setNames({ ...names, [c.id]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draft.trim() && draft.trim() !== c.name) void patch(c, { name: draft.trim() });
                }}
              />
              {draft.trim() !== c.name && draft.trim() && (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void patch(c, { name: draft.trim() })}>
                  {t('common.save')}
                </Button>
              )}
              <Checkbox checked={c.active} onChange={(v) => void patch(c, { active: v })} label={t('office.active')} />
              <Button size="sm" variant="danger-outline" title={t('office.delete')} aria-label={`${t('office.delete')}: ${c.name}`} data-action="delete" onClick={() => setDeleting(c)}>
                <Icon name="trash" />
              </Button>
            </li>
          );
        })}
      </ul>
      {deleting && (
        <DeleteDialog
          name={deleting.name}
          onDelete={(s) => deleteCategory(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            onChanged();
          }}
        >
          <p>{t('office.delete.category')}</p>
        </DeleteDialog>
      )}
    </Modal>
  );
}
