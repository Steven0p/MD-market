import type { ProductImportRow } from '@mdmarket/shared';
import { type DragEvent, type ReactNode, useMemo, useState } from 'react';
import { type MessageKey, translate, useLang, useT } from '../../i18n/index.ts';
import { saveFile } from '../../lib/files.ts';
import { money } from '../../lib/format.ts';
import { type Category, type ImportResult, type ImportRowResult, importProducts } from '../../office/api.ts';
import { EXPORT_TYPES } from '../../office/export.ts';
import { useMutation } from '../../office/hooks.ts';
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  ImportError,
  importChunks,
  importTemplate,
  mergeResults,
  type ParsedImport,
  readSheet,
  sheetToImport,
} from '../../office/import.ts';
import { Badge, DataTable, Stat, Tabs, td } from '../../office/ui.tsx';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Modal } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

/**
 * Product import from Excel or CSV (SPEC §6.11): pick a file, see what the server would do (dry
 * run), confirm. Nothing is written before the confirmation.
 */

type Action = ImportRowResult['action'];
type Filter = Action | 'all';

interface Line {
  row: number;
  name: string;
  action: Action;
  detail: string;
}

type Step =
  | { kind: 'pick' }
  | { kind: 'preview'; file: string; parsed: ParsedImport; result: ImportResult }
  | { kind: 'done'; parsed: ParsedImport; result: ImportResult; partial: boolean };

const SHOWN = 200;
const EMPTY: ImportResult = { dryRun: true, created: 0, updated: 0, unchanged: 0, failed: 0, newCategories: [], rows: [] };

const ACTION_LABEL: Record<Action, MessageKey> = {
  create: 'office.import.create',
  update: 'office.import.update',
  unchanged: 'office.import.unchanged',
  error: 'office.import.error',
};
const ACTION_TONE = { create: 'green', update: 'blue', unchanged: 'slate', error: 'red' } as const;

const FIELD_LABEL: Record<string, MessageKey> = {
  name: 'office.product.name',
  sku: 'office.product.sku',
  barcode: 'office.product.barcode',
  categoryId: 'office.product.category',
  salePrice: 'office.product.salePrice',
  costPrice: 'office.product.costPrice',
  taxRate: 'office.product.tax',
  minStock: 'office.product.minStock',
  quickKey: 'office.product.quickKey',
};

const pct = (bp: number) => `${(bp / 100).toLocaleString('fr-FR')} %`;

export function ProductImportDialog({ categories, onClose, onDone }: { categories: Category[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const storeName = useApp((s) => s.settings.storeName);
  const { run, error, setError } = useMutation();
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [stage, setStage] = useState<'reading' | 'checking' | 'writing' | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');

  /** Sends the rows in requests the server accepts; stops at the first failure (run keeps its message). */
  const send = async (rows: ProductImportRow[], dryRun: boolean) => {
    const chunks = importChunks(rows);
    const results: ImportResult[] = [];
    for (const chunk of chunks) {
      const result = await run((s) => importProducts(s, chunk, dryRun));
      if (!result) break;
      results.push(result);
    }
    return { result: mergeResults(results), complete: results.length === chunks.length, sent: results.length };
  };

  const open = async (file: File) => {
    setFileError(null);
    setError(null);
    setFilter('all');
    setStage('reading');
    try {
      if (file.size > IMPORT_MAX_BYTES) throw new ImportError('TOO_BIG');
      const parsed = sheetToImport(await readSheet(new Uint8Array(await file.arrayBuffer())));
      setStage('checking');
      if (parsed.rows.length === 0) return setStep({ kind: 'preview', file: file.name, parsed, result: EMPTY });
      const { result, complete } = await send(parsed.rows, true);
      if (complete) setStep({ kind: 'preview', file: file.name, parsed, result });
    } catch (err) {
      const code = err instanceof ImportError ? err.code : 'BAD_FILE';
      setFileError(t(`office.import.err.${code}` as MessageKey, { max: IMPORT_MAX_ROWS }));
    } finally {
      setStage(null);
    }
  };

  const confirm = async () => {
    if (step.kind !== 'preview') return;
    setStage('writing');
    const { result, complete, sent } = await send(step.parsed.rows, false);
    setStage(null);
    if (sent === 0) return; // nothing written: the error shows in the preview
    void useApp.getState().engine?.syncNow();
    setFilter('error');
    setStep({ kind: 'done', parsed: step.parsed, result, partial: !complete });
  };

  const downloadTemplate = () => {
    const bytes = importTemplate(storeName, t('office.import.templateTitle'), t('office.import.templateNote'));
    void saveFile('model-pwodwi.xlsx', new Blob([bytes as BlobPart], { type: EXPORT_TYPES.xlsx }));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && !stage) void open(file);
  };

  const closing = step.kind === 'done' ? onDone : onClose;
  return (
    <Modal
      wide
      title={t('office.import.title')}
      onClose={stage === 'writing' ? undefined : closing}
      footer={
        step.kind === 'pick' ? (
          <Button onClick={onClose}>{t('common.cancel')}</Button>
        ) : step.kind === 'preview' ? (
          <>
            <Button disabled={!!stage} onClick={() => setStep({ kind: 'pick' })}>
              {t('office.import.otherFile')}
            </Button>
            <Button disabled={!!stage} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              data-testid="import-confirm"
              disabled={!!stage || step.result.created + step.result.updated === 0}
              onClick={() => void confirm()}
            >
              {stage === 'writing' ? t('office.import.writing') : t('office.import.confirm', { n: step.result.created + step.result.updated })}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onDone}>
            {t('common.close')}
          </Button>
        )
      }
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">{t('office.import.intro')}</p>
          <p className="text-sm text-slate-500">{t('office.import.match')}</p>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cx(
              'flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-8 text-center',
              dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300 hover:border-brand-400 hover:bg-slate-50',
              stage && 'pointer-events-none opacity-60',
            )}
          >
            <Icon name="file-import" className="text-4xl text-brand-600" />
            <span className="text-base font-semibold text-brand-700">{stage ? t(`office.import.${stage}` as MessageKey) : t('office.import.choose')}</span>
            {!stage && <span className="text-sm text-slate-500">{t('office.import.drop')}</span>}
            <input
              type="file"
              data-testid="import-file"
              accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="sr-only"
              disabled={!!stage}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // the same file can be picked again after a fix
                if (file) void open(file);
              }}
            />
          </label>
          {fileError && <Alert>{fileError}</Alert>}
          {error && <Alert>{error}</Alert>}
          <Button onClick={downloadTemplate}>
            <Icon name="download" /> {t('office.import.template')}
          </Button>
        </div>
      )}

      {step.kind === 'preview' && (
        <Report step={step} categories={categories} filter={filter} onFilter={setFilter}>
          <div className="mb-3 text-sm text-slate-600">
            <div className="font-semibold text-slate-800">{step.file}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span>{t('office.import.columns')}:</span>
              {step.parsed.columns.map((c) => (
                <Badge key={c.field} tone="blue">
                  {c.header}
                </Badge>
              ))}
            </div>
            {step.parsed.ignored.length > 0 && <div className="mt-1 text-slate-500">{t('office.import.ignored', { list: step.parsed.ignored.join(', ') })}</div>}
          </div>
          {stage === 'writing' && <Alert tone="info">{t('office.import.writing')}</Alert>}
          {error && <Alert>{error}</Alert>}
        </Report>
      )}

      {step.kind === 'done' && (
        <Report step={step} categories={categories} filter={filter} onFilter={setFilter}>
          <div className="mb-3" data-testid="import-done">
            {step.partial ? (
              <Alert tone="warn">{t('office.import.partial', { error: error ?? t('common.error') })}</Alert>
            ) : (
              <Alert tone="ok">
                {t('office.import.done', {
                  created: step.result.created,
                  updated: step.result.updated,
                  unchanged: step.result.unchanged,
                  failed: step.result.failed + step.parsed.issues.length,
                })}
              </Alert>
            )}
          </div>
        </Report>
      )}
    </Modal>
  );
}

/** Counts, new categories and the row table, for the preview and the final result. */
function Report({
  step,
  categories,
  filter,
  onFilter,
  children,
}: {
  step: Extract<Step, { kind: 'preview' | 'done' }>;
  categories: Category[];
  filter: Filter;
  onFilter: (f: Filter) => void;
  children: ReactNode;
}) {
  const t = useT();
  const { parsed, result } = step;
  const lines = useLines(parsed, result, categories);
  const errors = result.failed + parsed.issues.length;
  const count = (f: Filter) => (f === 'all' ? lines.length : lines.filter((l) => l.action === f).length);
  const shown = filter === 'all' ? lines : lines.filter((l) => l.action === filter);
  const tabs: Filter[] = ['all', 'create', 'update', 'error', 'unchanged'];

  return (
    <div>
      {children}
      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label={t('office.import.create')} value={result.created} tone={result.created ? 'green' : undefined} />
        <Stat label={t('office.import.update')} value={result.updated} />
        <Stat label={t('office.import.unchanged')} value={result.unchanged} />
        <Stat label={t('office.import.error')} value={errors} tone={errors ? 'red' : undefined} />
      </div>
      <div className="mb-3 space-y-2">
        {result.newCategories.length > 0 && <Alert tone="info">{t('office.import.newCategories', { list: result.newCategories.join(', ') })}</Alert>}
        {step.kind === 'preview' && errors > 0 && <Alert tone="warn">{t('office.import.skipped')}</Alert>}
        {step.kind === 'preview' && result.created + result.updated === 0 && <Alert tone="info">{t('office.import.nothing')}</Alert>}
      </div>
      <Tabs
        value={filter}
        onChange={onFilter}
        tabs={tabs.filter((f) => f === 'all' || count(f) > 0).map((f) => ({ id: f, label: `${f === 'all' ? t('office.import.all') : t(ACTION_LABEL[f])} (${count(f)})` }))}
      />
      <DataTable titleColumn={1} empty={shown.length === 0} columns={[t('office.import.row'), t('office.product.name'), t('office.import.result'), t('office.import.detail')]}>
        {shown.slice(0, SHOWN).map((l) => (
          <tr key={`${l.row}-${l.action}`} data-testid="import-line">
            <td className={cx(td, 'font-mono text-xs text-slate-500')}>{l.row}</td>
            <td className={cx(td, 'font-semibold')}>{l.name || '—'}</td>
            <td className={td}>
              <Badge tone={ACTION_TONE[l.action]}>{t(ACTION_LABEL[l.action])}</Badge>
            </td>
            <td className={cx(td, 'text-sm', l.action === 'error' ? 'text-rose-700' : 'text-slate-600')}>{l.detail}</td>
          </tr>
        ))}
      </DataTable>
      {shown.length > SHOWN && <p className="mt-2 text-sm text-slate-500">{t('office.import.more', { n: shown.length - SHOWN })}</p>}
    </div>
  );
}

/** Rows the file could not read and the server's answer, in file order, each with a readable detail. */
function useLines(parsed: ParsedImport, result: ImportResult, categories: Category[]): Line[] {
  const lang = useLang((s) => s.lang);
  return useMemo(() => {
    const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(lang, key, vars);
    const byRow = new Map(parsed.rows.map((r) => [r.row, r]));
    const categoryName = new Map(categories.map((c) => [c.id, c.name]));
    const value = (field: string, v: unknown): string => {
      if (v === null || v === undefined || v === '') return '—';
      if (field === 'salePrice' || field === 'costPrice') return money(v as number);
      if (field === 'taxRate') return pct(v as number);
      if (field === 'quickKey') return t(v ? 'office.import.yes' : 'office.import.no');
      if (field === 'categoryId') return categoryName.get(v as string) ?? '—';
      return String(v);
    };
    const describe = (r: ImportRowResult): string => {
      const row = byRow.get(r.row);
      const parts: string[] = [];
      if (r.action === 'error') parts.push(r.error?.message ?? '');
      if (r.action === 'create' && row) {
        parts.push(money(row.salePrice));
        if (row.category) parts.push(row.category);
        if (r.stock) parts.push(t('office.import.openingStock', { n: r.stock }));
      }
      if (r.action === 'update' && row) {
        for (const field of r.changes ?? []) {
          if (field === 'active') parts.push(t('office.import.reactivate'));
          else {
            const to = field === 'categoryId' ? (row.category ?? '—') : value(field, row[field as keyof ProductImportRow]);
            parts.push(`${t(FIELD_LABEL[field] ?? 'office.product.name')}: ${value(field, r.before?.[field])} → ${to}`);
          }
        }
      }
      if (r.note) parts.push(r.note);
      return parts.filter(Boolean).join(' · ');
    };
    const lines: Line[] = [
      ...parsed.issues.map((i) => ({ row: i.row, name: i.name, action: 'error' as const, detail: t(`office.import.issue.${i.issue}` as MessageKey, { first: i.first ?? '' }) })),
      ...result.rows.map((r) => ({ row: r.row, name: r.name, action: r.action, detail: describe(r) })),
    ];
    return lines.sort((a, b) => a.row - b.row);
  }, [parsed, result, categories, lang]);
}
