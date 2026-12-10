import { can } from '@mdmarket/shared';
import { type ReactNode, useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { formatDateTime, htg, money, usd } from '../../lib/format.ts';
import {
  cashSessionsReport,
  type DateRange,
  expiringReport,
  type ExpiringRow,
  lowStockReport,
  profitReport,
  salesByCashier,
  salesByProduct,
  salesDaily,
} from '../../office/api.ts';
import { useRemote } from '../../office/hooks.ts';
import { buildExport, dayLabel, type CellValue, type ExportColumn, type ExportFormat, type SummaryItem } from '../../office/export.ts';
import { expiryTone, isoDay, presetRange } from '../../office/logic.ts';
import { saveFile } from '../../lib/files.ts';
import { Badge, DataTable, DateRangeBar, ErrorBox, PageHeader, Select, Stat, Tabs, td, tdNum, Toolbar } from '../../office/ui.tsx';
import { useApp } from '../../state/app.ts';
import { Button, cx } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

type Tab = 'daily' | 'cashiers' | 'products' | 'sessions' | 'lowStock' | 'expiring' | 'profit';

const FORMATS: { id: ExportFormat; label: string }[] = [
  { id: 'xlsx', label: 'Excel' },
  { id: 'pdf', label: 'PDF' },
  { id: 'csv', label: 'CSV' },
];

/** Excel / PDF / CSV of what the table shows (SPEC §7): same columns, same language. */
function ExportMenu<T>({
  name,
  title,
  range,
  columns,
  rows,
  summary,
  totals,
}: {
  name: string;
  title: string;
  range?: DateRange;
  columns: ExportColumn<T>[];
  rows: readonly T[] | undefined;
  summary?: SummaryItem[];
  totals?: CellValue[];
}) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (format: ExportFormat) => {
    if (!rows?.length) return;
    setBusy(format);
    setError(null);
    try {
      const subtitle = range && (range.from === range.to ? dayLabel(range.from) : `${dayLabel(range.from)} – ${dayLabel(range.to)}`);
      const file = await buildExport(
        format,
        {
          filename: `mdmarket_${name}${range ? `_${range.from}_${range.to}` : ''}`,
          store: settings.storeName,
          title,
          subtitle,
          generated: t('office.export.generated', { date: formatDateTime(new Date(), settings.timezone) }),
          summary,
          columns,
          rows,
          totals,
        },
        { page: t('office.export.page'), total: t('office.export.total') },
      );
      await saveFile(file.filename, file.blob);
    } catch (err) {
      setError(t('office.export.failed', { error: errorText(err) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" title={t('office.export.hint')}>
      <span className="mr-1 text-sm font-semibold text-slate-500"><Icon name="download" /> {t('office.report.export')}</span>
      {FORMATS.map((f) => (
        <Button key={f.id} size="sm" disabled={!rows?.length || busy !== null} onClick={() => void run(f.id)}>
          {busy === f.id ? '…' : f.label}
        </Button>
      ))}
      {error && <span className="text-sm text-rose-700">{error}</span>}
    </div>
  );
}

const signed = (cents: number, fmt: (c: number) => string) => `${cents > 0 ? '+' : ''}${fmt(cents)}`;

export function ReportsPage({ initialTab }: { initialTab?: string } = {}) {
  const t = useT();
  const role = useApp((s) => s.user!.role);
  const timezone = useApp((s) => s.settings.timezone);
  const [range, setRange] = useState<DateRange>(() => presetRange('today', new Date(), timezone));
  const tabs: { id: Tab; label: string }[] = [
    ...(can(role, 'report.sales')
      ? ([
          { id: 'daily', label: t('office.report.daily') },
          { id: 'cashiers', label: t('office.report.cashiers') },
          { id: 'products', label: t('office.report.products') },
          { id: 'sessions', label: t('office.report.sessions') },
          { id: 'lowStock', label: t('office.report.lowStock') },
          { id: 'expiring', label: t('office.report.expiring') },
        ] as const)
      : []),
    ...(can(role, 'report.profit') ? [{ id: 'profit' as const, label: t('office.report.profit') }] : []),
  ];
  const [tab, setTab] = useState<Tab>(() => tabs.find((x) => x.id === initialTab)?.id ?? tabs[0]?.id ?? 'daily');

  return (
    <>
      <PageHeader title={t('office.nav.reports')} />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab !== 'lowStock' && tab !== 'expiring' && (
        <Toolbar>
          <DateRangeBar value={range} onChange={setRange} />
        </Toolbar>
      )}
      {tab === 'daily' && <DailyReport range={range} />}
      {tab === 'cashiers' && <CashierReport range={range} />}
      {tab === 'products' && <ProductReport range={range} />}
      {tab === 'sessions' && <SessionReport range={range} />}
      {tab === 'lowStock' && <LowStock />}
      {tab === 'expiring' && <ExpiringReportView />}
      {tab === 'profit' && <ProfitReport range={range} />}
    </>
  );
}

function Stats({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
}

function DailyReport({ range }: { range: DateRange }) {
  const t = useT();
  const report = useRemote((s) => salesDaily(s, range), [range.from, range.to]);
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;
  const max = Math.max(1, ...rows.map((r) => r.total));
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      {totals && (
        <Stats>
          <Stat label={t('office.report.revenue')} value={money(totals.total)} />
          <Stat label={t('session.salesCount')} value={totals.salesCount} />
          <Stat label={t('office.report.averageTicket')} value={money(totals.averageTicket)} />
          <Stat label={t('office.report.net')} value={money(totals.net)} tone="green" />
          <Stat label={t('pos.discount')} value={money(totals.discount)} />
          <Stat label={t('pos.tax')} value={money(totals.tax)} />
          <Stat label={t('office.report.refunds')} value={money(totals.refunds)} tone={totals.refunds ? 'red' : undefined} />
        </Stats>
      )}
      <Toolbar>
        <ExportMenu
          name="vant-pa-jou"
          title={t('office.export.title.daily')}
          range={range}
          rows={rows}
          columns={[
            { header: t('office.report.day'), kind: 'day', value: (r) => r.day },
            { header: t('session.salesCount'), kind: 'int', value: (r) => r.salesCount },
            { header: t('office.report.revenue'), kind: 'money', value: (r) => r.total },
            { header: t('pos.discount'), kind: 'money', value: (r) => r.discount },
            { header: t('pos.tax'), kind: 'money', value: (r) => r.tax },
            { header: t('office.report.refunds'), kind: 'money', value: (r) => r.refunds },
            { header: t('office.report.net'), kind: 'money', value: (r) => r.net },
          ]}
          summary={
            totals && [
              { label: t('office.report.revenue'), kind: 'money', value: totals.total },
              { label: t('session.salesCount'), kind: 'int', value: totals.salesCount },
              { label: t('office.report.averageTicket'), kind: 'money', value: totals.averageTicket },
              { label: t('office.report.net'), kind: 'money', value: totals.net },
            ]
          }
          totals={totals && [t('office.export.total'), totals.salesCount, totals.total, totals.discount, totals.tax, totals.refunds, totals.net]}
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[t('office.report.day'), { label: t('session.salesCount'), right: true }, { label: t('office.report.revenue'), right: true }, '', { label: t('pos.discount'), right: true }, { label: t('office.report.refunds'), right: true }, { label: t('office.report.net'), right: true }]}
      >
        {rows.map((r) => (
          <tr key={r.day}>
            <td className={cx(td, 'font-mono')}>{dayLabel(r.day)}</td>
            <td className={tdNum}>{r.salesCount}</td>
            <td className={tdNum}>{money(r.total)}</td>
            <td className="card-skip w-1/4 px-3">
              <div className="h-2.5 rounded-full bg-brand-500" style={{ width: `${(r.total / max) * 100}%` }} />
            </td>
            <td className={tdNum}>{money(r.discount)}</td>
            <td className={tdNum}>{money(r.refunds)}</td>
            <td className={cx(tdNum, 'font-semibold')}>{money(r.net)}</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

function CashierReport({ range }: { range: DateRange }) {
  const t = useT();
  const report = useRemote((s) => salesByCashier(s, range), [range.from, range.to]);
  const rows = report.data?.rows ?? [];
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      <Toolbar>
        <ExportMenu
          name="vant-pa-kesye"
          title={t('office.export.title.cashiers')}
          range={range}
          rows={rows}
          columns={[
            { header: t('receipt.cashier'), value: (r) => r.name },
            { header: t('session.salesCount'), kind: 'int', value: (r) => r.salesCount },
            { header: t('office.report.revenue'), kind: 'money', value: (r) => r.total },
            { header: t('office.report.averageTicket'), kind: 'money', value: (r) => r.averageTicket },
            { header: t('pos.discount'), kind: 'money', value: (r) => r.discount },
            { header: t('session.voidedCount'), kind: 'int', value: (r) => r.voidedCount },
          ]}
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[t('receipt.cashier'), { label: t('session.salesCount'), right: true }, { label: t('office.report.revenue'), right: true }, { label: t('office.report.averageTicket'), right: true }, { label: t('pos.discount'), right: true }, { label: t('session.voidedCount'), right: true }]}
      >
        {rows.map((r) => (
          <tr key={r.userId}>
            <td className={cx(td, 'font-semibold')}>{r.name}</td>
            <td className={tdNum}>{r.salesCount}</td>
            <td className={tdNum}>{money(r.total)}</td>
            <td className={tdNum}>{money(r.averageTicket)}</td>
            <td className={tdNum}>{money(r.discount)}</td>
            <td className={tdNum}>{r.voidedCount > 0 ? <Badge tone="amber">{r.voidedCount}</Badge> : 0}</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

function ProductReport({ range }: { range: DateRange }) {
  const t = useT();
  const role = useApp((s) => s.user!.role);
  const showCost = can(role, 'report.profit');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const report = useRemote((s) => salesByProduct(s, range, order, 100), [range.from, range.to, order]);
  const rows = report.data?.rows ?? [];
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      <Toolbar>
        <Select value={order} onChange={(e) => setOrder(e.target.value as 'desc' | 'asc')} aria-label={t('office.report.order')}>
          <option value="desc">{t('office.report.bestSellers')}</option>
          <option value="asc">{t('office.report.worstSellers')}</option>
        </Select>
        <ExportMenu
          name={order === 'desc' ? 'vant-pa-pwodwi' : 'vant-pa-pwodwi-mwens'}
          title={`${t('office.export.title.products')} · ${t(order === 'desc' ? 'office.report.bestSellers' : 'office.report.worstSellers')}`}
          range={range}
          rows={rows}
          columns={[
            { header: '#', kind: 'int', value: (r) => rows.indexOf(r) + 1 },
            { header: t('office.product.name'), value: (r) => r.name },
            { header: t('office.report.qtySold'), kind: 'int', value: (r) => r.netQty },
            { header: t('office.report.netRevenue'), kind: 'money', value: (r) => r.netRevenue },
            { header: t('office.report.refundedQty'), kind: 'int', value: (r) => r.refundedQty },
            ...(showCost ? [{ header: t('office.report.cost'), kind: 'money' as const, value: (r: (typeof rows)[number]) => r.cost }] : []),
          ]}
        />
      </Toolbar>
      <DataTable
        titleColumn={1}
        loading={report.loading}
        empty={rows.length === 0}
        columns={[
          '#',
          t('office.product.name'),
          { label: t('office.report.qtySold'), right: true },
          { label: t('office.report.netRevenue'), right: true },
          { label: t('office.report.refundedQty'), right: true },
          ...(showCost ? [{ label: t('office.report.cost'), right: true }] : []),
        ]}
      >
        {rows.map((r, i) => (
          <tr key={r.productId}>
            <td className={cx(td, 'card-skip text-slate-400')}>{i + 1}</td>
            <td className={cx(td, 'font-semibold')}>{r.name}</td>
            <td className={tdNum}>{r.netQty}</td>
            <td className={tdNum}>{money(r.netRevenue)}</td>
            <td className={tdNum}>{r.refundedQty || <span className="text-slate-300">—</span>}</td>
            {showCost && <td className={tdNum}>{money(r.cost)}</td>}
          </tr>
        ))}
      </DataTable>
    </>
  );
}

function SessionReport({ range }: { range: DateRange }) {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const report = useRemote((s) => cashSessionsReport(s, range), [range.from, range.to]);
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      {totals && (
        <Stats>
          <Stat label={t('office.report.sessionsClosed')} value={totals.sessions} />
          <Stat label={t('office.report.withDifference')} value={totals.withDifference} tone={totals.withDifference ? 'red' : 'green'} />
          <Stat label={`${t('session.difference')} HTG`} value={signed(totals.diffHtg, money)} tone={totals.diffHtg < 0 ? 'red' : undefined} />
          <Stat label={`${t('session.difference')} USD`} value={signed(totals.diffUsd, money)} tone={totals.diffUsd < 0 ? 'red' : undefined} />
        </Stats>
      )}
      <Toolbar>
        <ExportMenu
          name="kes"
          title={t('office.export.title.sessions')}
          range={range}
          rows={rows}
          columns={[
            { header: t('session.closedAt'), value: (r) => formatDateTime(r.closedAt, timezone) },
            { header: t('session.register'), value: (r) => r.deviceName },
            { header: t('receipt.cashier'), value: (r) => r.userName },
            { header: `${t('session.expected')} HTG`, kind: 'money', value: (r) => r.expectedHtg },
            { header: `${t('session.counted')} HTG`, kind: 'money', value: (r) => r.countedHtg },
            { header: `${t('session.difference')} HTG`, kind: 'money', value: (r) => r.diffHtg },
            { header: `${t('session.expected')} USD`, kind: 'money', value: (r) => r.expectedUsd },
            { header: `${t('session.counted')} USD`, kind: 'money', value: (r) => r.countedUsd },
            { header: `${t('session.difference')} USD`, kind: 'money', value: (r) => r.diffUsd },
          ]}
          summary={
            totals && [
              { label: t('office.report.sessionsClosed'), kind: 'int', value: totals.sessions },
              { label: t('office.report.withDifference'), kind: 'int', value: totals.withDifference },
              { label: `${t('session.difference')} HTG`, kind: 'money', value: totals.diffHtg },
              { label: `${t('session.difference')} USD`, kind: 'money', value: totals.diffUsd },
            ]
          }
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[
          t('session.closedAt'),
          t('session.register'),
          t('receipt.cashier'),
          { label: `${t('session.expected')} HTG`, right: true },
          { label: `${t('session.counted')} HTG`, right: true },
          { label: `${t('session.difference')} HTG`, right: true },
          { label: `${t('session.difference')} USD`, right: true },
        ]}
      >
        {rows.map((r) => (
          <tr key={r.sessionId} className={cx((r.diffHtg !== 0 || r.diffUsd !== 0) && 'bg-rose-50/60')}>
            <td className={cx(td, 'whitespace-nowrap')}>{formatDateTime(r.closedAt, timezone)}</td>
            <td className={td}>{r.deviceName}</td>
            <td className={td}>{r.userName}</td>
            <td className={tdNum}>{money(r.expectedHtg)}</td>
            <td className={tdNum}>{money(r.countedHtg)}</td>
            <td className={cx(tdNum, 'font-semibold', r.diffHtg < 0 && 'text-rose-700', r.diffHtg > 0 && 'text-amber-700')}>{signed(r.diffHtg, htg)}</td>
            <td className={cx(tdNum, r.diffUsd < 0 && 'text-rose-700', r.diffUsd > 0 && 'text-amber-700')}>{signed(r.diffUsd, usd)}</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

function LowStock() {
  const t = useT();
  const report = useRemote(lowStockReport, []);
  const rows = report.data?.rows ?? [];
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      <Toolbar>
        <ExportMenu
          name="stock-ba"
          title={t('office.export.title.lowStock')}
          rows={rows}
          columns={[
            { header: t('office.product.name'), value: (r) => r.name },
            { header: t('office.product.codes'), value: (r) => r.barcode ?? r.sku },
            { header: t('office.product.stock'), kind: 'int', value: (r) => r.stock },
            { header: t('office.product.minStock'), kind: 'int', value: (r) => r.minStock },
          ]}
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[t('office.product.name'), t('office.product.codes'), { label: t('office.product.stock'), right: true }, { label: t('office.product.minStock'), right: true }]}
      >
        {rows.map((r) => (
          <tr key={r.productId}>
            <td className={cx(td, 'font-semibold')}>{r.name}</td>
            <td className={cx(td, 'font-mono text-xs text-slate-500')}>{r.barcode ?? r.sku}</td>
            <td className={cx(tdNum, 'font-bold', r.stock <= 0 ? 'text-rose-700' : 'text-amber-700')}>{r.stock}</td>
            <td className={tdNum}>{r.minStock}</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

const EXPIRY_CHOICES = [7, 30, 60, 90];

/** Lots in stock that expire soon or already expired (cahier de charge F10), FIFO estimate. */
function ExpiringReportView() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const [days, setDays] = useState(settings.expiryAlertDays);
  const report = useRemote((s) => expiringReport(s, days), [days]);
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;
  const choices = [...new Set([...EXPIRY_CHOICES, settings.expiryAlertDays])].sort((a, b) => a - b);
  const when = (r: ExpiringRow) =>
    r.daysLeft < 0
      ? t('office.expiry.expiredAgo', { n: -r.daysLeft })
      : r.daysLeft === 0
        ? t('office.expiry.today')
        : t('office.expiry.inDays', { n: r.daysLeft });
  const received = (r: ExpiringRow) => isoDay(new Date(r.receivedAt), settings.timezone);
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      <Toolbar>
        <span className="text-sm font-semibold text-slate-600">{t('office.expiry.within')}</span>
        {choices.map((d) => (
          <Button key={d} size="sm" variant={d === days ? 'primary' : 'secondary'} onClick={() => setDays(d)}>
            {t('office.expiry.days', { n: d })}
          </Button>
        ))}
      </Toolbar>
      {totals && (
        <Stats>
          <Stat label={t('office.expiry.lots')} value={totals.lots} />
          <Stat label={t('office.expiry.expired')} value={totals.expired} tone={totals.expired > 0 ? 'red' : undefined} />
          <Stat label={t('office.expiry.remaining')} value={totals.remaining} />
          <Stat label={t('office.expiry.value')} value={money(totals.value)} />
        </Stats>
      )}
      <p className="mb-3 text-sm text-slate-500">{t('office.expiry.hint')}</p>
      <Toolbar>
        <ExportMenu
          name="ekspirasyon"
          title={t('office.export.title.expiring', { n: days })}
          rows={rows}
          columns={[
            { header: t('office.product.name'), value: (r) => r.name },
            { header: t('office.product.codes'), value: (r) => r.barcode ?? r.sku },
            { header: t('office.purchase.expiry'), kind: 'day', value: (r) => r.expiryDate },
            { header: t('office.expiry.daysLeft'), kind: 'int', value: (r) => r.daysLeft },
            { header: t('office.expiry.remaining'), kind: 'int', value: (r) => r.remaining },
            { header: t('office.product.stock'), kind: 'int', value: (r) => r.stock },
            { header: t('office.expiry.value'), kind: 'money', value: (r) => r.value },
            { header: t('office.purchase.supplier'), value: (r) => r.supplierName },
            { header: t('office.expiry.received'), kind: 'day', value: received },
          ]}
          summary={
            totals && [
              { label: t('office.expiry.lots'), kind: 'int', value: totals.lots },
              { label: t('office.expiry.expired'), kind: 'int', value: totals.expired },
              { label: t('office.expiry.value'), kind: 'money', value: totals.value },
            ]
          }
          totals={totals && [t('office.export.total'), null, null, null, totals.remaining, null, totals.value, null, null]}
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[
          t('office.product.name'),
          t('office.purchase.expiry'),
          { label: t('office.expiry.remaining'), right: true },
          { label: t('office.product.stock'), right: true },
          { label: t('office.expiry.value'), right: true },
          t('office.purchase.supplier'),
          t('office.expiry.received'),
        ]}
      >
        {rows.map((r) => (
          <tr key={r.purchaseItemId}>
            <td className={td}>
              <div className="font-semibold">{r.name}</div>
              <div className="font-mono text-xs text-slate-500">{r.barcode ?? r.sku}</div>
            </td>
            <td className={td}>
              <div className="font-mono">{dayLabel(r.expiryDate)}</div>
              <Badge tone={expiryTone(r.daysLeft)}>{when(r)}</Badge>
            </td>
            <td className={cx(tdNum, 'font-bold')}>{r.remaining}</td>
            <td className={tdNum}>{r.stock}</td>
            <td className={tdNum}>{money(r.value)}</td>
            <td className={td}>{r.supplierName ?? '—'}</td>
            <td className={cx(td, 'font-mono text-sm')}>{dayLabel(received(r))}</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

function ProfitReport({ range }: { range: DateRange }) {
  const t = useT();
  const report = useRemote((s) => profitReport(s, range), [range.from, range.to]);
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;
  return (
    <>
      <ErrorBox error={report.error} onRetry={report.reload} />
      {totals && (
        <Stats>
          <Stat label={t('office.report.revenueExTax')} value={money(totals.netRevenue)} />
          <Stat label={t('office.report.cost')} value={money(totals.cost)} />
          <Stat label={t('office.report.grossProfit')} value={money(totals.profit)} tone={totals.profit < 0 ? 'red' : 'green'} />
          <Stat label={t('office.product.margin')} value={`${totals.marginPct.toLocaleString('fr-FR')} %`} />
        </Stats>
      )}
      <Toolbar>
        <ExportMenu
          name="benefis"
          title={t('office.export.title.profit')}
          range={range}
          rows={rows}
          columns={[
            { header: t('office.report.day'), kind: 'day', value: (r) => r.day },
            { header: t('office.report.revenueExTax'), kind: 'money', value: (r) => r.netRevenue },
            { header: t('office.report.cost'), kind: 'money', value: (r) => r.cost },
            { header: t('office.report.grossProfit'), kind: 'money', value: (r) => r.profit },
            { header: t('office.product.margin'), kind: 'percent', value: (r) => r.marginPct },
          ]}
          summary={
            totals && [
              { label: t('office.report.revenueExTax'), kind: 'money', value: totals.netRevenue },
              { label: t('office.report.cost'), kind: 'money', value: totals.cost },
              { label: t('office.report.grossProfit'), kind: 'money', value: totals.profit },
              { label: t('office.product.margin'), kind: 'percent', value: totals.marginPct },
            ]
          }
          totals={totals && [t('office.export.total'), totals.netRevenue, totals.cost, totals.profit, totals.marginPct]}
        />
      </Toolbar>
      <DataTable
        loading={report.loading}
        empty={rows.length === 0}
        columns={[t('office.report.day'), { label: t('office.report.revenueExTax'), right: true }, { label: t('office.report.cost'), right: true }, { label: t('office.report.grossProfit'), right: true }, { label: t('office.product.margin'), right: true }]}
      >
        {rows.map((r) => (
          <tr key={r.day}>
            <td className={cx(td, 'font-mono')}>{dayLabel(r.day)}</td>
            <td className={tdNum}>{money(r.netRevenue)}</td>
            <td className={tdNum}>{money(r.cost)}</td>
            <td className={cx(tdNum, 'font-semibold', r.profit < 0 ? 'text-rose-700' : 'text-emerald-700')}>{money(r.profit)}</td>
            <td className={tdNum}>{r.marginPct.toLocaleString('fr-FR')} %</td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}
