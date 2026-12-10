import { can } from '@mdmarket/shared';
import { useEffect, useState } from 'react';
import type { LocalSession } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { htg, money, usd } from '../../lib/format.ts';
import { countTotal, HTG_DENOMINATIONS, USD_DENOMINATIONS } from '../../pos/cash-count.ts';
import { closeCashSession, type SessionSummary, sessionSummary } from '../../pos/operations.ts';
import { closingTicket } from '../../pos/tickets.ts';
import { errorText } from '../../lib/error-text.ts';
import { useApp } from '../../state/app.ts';
import { TopBar } from '../../ui/TopBar.tsx';
import { Alert, Button, cx, MoneyInput } from '../../ui/kit.tsx';
import { printTicket } from '../../ui/printing.ts';
import { TicketView } from '../../ui/ticket.tsx';
import { useTicketContext } from '../pos/Receipt.tsx';
import { Icon } from '../../ui/Icon.tsx';

function DenominationCounter({
  currency,
  denominations,
  counts,
  onCount,
  loose,
  onLoose,
}: {
  currency: 'HTG' | 'USD';
  denominations: number[];
  counts: Record<number, number>;
  onCount: (d: number, n: number) => void;
  loose: number | null;
  onLoose: (cents: number | null) => void;
}) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      {denominations.map((d) => (
        <div key={d} className="flex items-center gap-2">
          <span className="w-20 text-right font-mono font-semibold">{money(d).replace(/\.00$/, '')}</span>
          <span className="text-slate-400">×</span>
          <input
            inputMode="numeric"
            aria-label={`${currency} ${money(d)}`}
            className="h-10 w-20 min-w-0 rounded-lg border border-slate-300 px-2 text-right font-mono outline-none focus:border-brand-500"
            value={counts[d] ? String(counts[d]) : ''}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onCount(d, Number(e.target.value.replace(/\D/g, '').slice(0, 5)) || 0)}
          />
          <span className="ml-auto font-mono text-slate-600">{money(d * (counts[d] ?? 0))}</span>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <span className="w-20 text-right text-sm text-slate-500">{t('session.loose')}</span>
        <div className="flex-1">
          <MoneyInput value={loose} onChange={onLoose} suffix={currency} />
        </div>
      </div>
    </div>
  );
}

export function CloseSessionScreen() {
  const t = useT();
  const db = useApp((s) => s.db);
  const user = useApp((s) => s.user)!;
  const liveSession = useApp((s) => s.session);
  const settings = useApp((s) => s.settings);
  const pending = useApp((s) => s.sync.pending);
  const engine = useApp((s) => s.engine);
  const goto = useApp((s) => s.goto);
  const lock = useApp((s) => s.lock);
  const ticketCtx = useTicketContext();

  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [htgCounts, setHtgCounts] = useState<Record<number, number>>({});
  const [usdCounts, setUsdCounts] = useState<Record<number, number>>({});
  const [htgLoose, setHtgLoose] = useState<number | null>(0);
  const [usdLoose, setUsdLoose] = useState<number | null>(0);
  const [closed, setClosed] = useState<{ session: LocalSession; closedAt: string } | null>(null);
  const session = closed?.session ?? liveSession;
  const closedAt = closed?.closedAt ?? null;
  // Blind count: a cashier sees the expected amount only on the final report (SPEC §6.6).
  const showExpected = can(user.role, 'cash.session.manage');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session) void sessionSummary(db, session).then(setSummary);
  }, [db, session]);

  if (!session) return null;
  const countedHtg = countTotal(HTG_DENOMINATIONS, htgCounts, htgLoose ?? 0);
  const countedUsd = settings.usdEnabled ? countTotal(USD_DENOMINATIONS, usdCounts, usdLoose ?? 0) : 0;

  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await closeCashSession(db, user, session, countedHtg, countedUsd);
      setSummary(result.summary);
      setClosed({ session, closedAt: result.closedAt });
      // The drawer is closed: forget it now, so a lock or a reload cannot route back into it.
      useApp.setState({ session: null });
      void engine?.syncNow();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const diff = summary ? countedHtg - summary.expectedHtg : 0;
  const diffUsd = summary ? countedUsd - summary.expectedUsd : 0;

  if (closedAt && summary) {
    const report = closingTicket({ session, summary, countedHtg, countedUsd, closedAt, closedBy: user.name }, ticketCtx);
    return (
      <div className="flex h-full flex-col">
        <TopBar />
        <main className="flex flex-1 justify-center overflow-auto p-3 sm:p-6">
          <div className="w-full max-w-md space-y-4">
            {(diff !== 0 || diffUsd !== 0) && <Alert tone="warn">{t('session.differenceWarning')}</Alert>}
            {pending > 0 && <Alert tone="info">{t('session.unsynced', { n: pending })}</Alert>}
            <div className="rounded-2xl bg-white p-4 shadow sm:p-5">
              <TicketView ticket={report} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => void printTicket(report)}><Icon name="print" /> {t('session.printReport')}</Button>
              <Button onClick={lock}>{t('session.switchUser')}</Button>
            </div>
            <Button variant="primary" size="lg" className="w-full" onClick={() => goto('open-session')}>
              {t('session.newSession')}
            </Button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar
        pinned={
          <Button size="sm" variant="ghost" aria-label={t('common.back')} onClick={() => goto('pos')}>
            <Icon name="arrow-left" /> <span className="max-sm:hidden">{t('common.back')}</span>
          </Button>
        }
      />
      <main className="flex-1 overflow-auto p-3 sm:p-6">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-2xl font-bold">{t('session.closeTitle')}</h1>
          <p className="mb-5 text-slate-500">{t('session.closeHint')}</p>
          <div className={cx('grid grid-cols-1 gap-3 sm:gap-6', settings.usdEnabled ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2')}>
            <section className="rounded-2xl bg-white p-4 shadow sm:p-5">
              <h2 className="mb-3 font-bold">{t('session.countByBill')} · HTG</h2>
              <DenominationCounter
                currency="HTG"
                denominations={HTG_DENOMINATIONS}
                counts={htgCounts}
                onCount={(d, n) => setHtgCounts({ ...htgCounts, [d]: n })}
                loose={htgLoose}
                onLoose={setHtgLoose}
              />
              <div className="mt-3 flex justify-between border-t pt-2 text-lg font-bold">
                <span>{t('session.counted')}</span>
                <span className="font-mono">{htg(countedHtg)}</span>
              </div>
            </section>
            {settings.usdEnabled && (
              <section className="rounded-2xl bg-white p-4 shadow sm:p-5">
                <h2 className="mb-3 font-bold">{t('session.countByBill')} · USD</h2>
                <DenominationCounter
                  currency="USD"
                  denominations={USD_DENOMINATIONS}
                  counts={usdCounts}
                  onCount={(d, n) => setUsdCounts({ ...usdCounts, [d]: n })}
                  loose={usdLoose}
                  onLoose={setUsdLoose}
                />
                <div className="mt-3 flex justify-between border-t pt-2 text-lg font-bold">
                  <span>{t('session.counted')}</span>
                  <span className="font-mono">{usd(countedUsd)}</span>
                </div>
              </section>
            )}
            <section className="space-y-3 rounded-2xl bg-white p-4 shadow sm:p-5">
              {summary ? (
                <dl className="space-y-1">
                  <div className="flex justify-between">
                    <dt>{t('session.salesCount')}</dt>
                    <dd className="font-mono">{summary.salesCount}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>{t('session.salesTotal')}</dt>
                    <dd className="font-mono">{htg(summary.salesTotal)}</dd>
                  </div>
                  {showExpected && (
                    <>
                  <div className="flex justify-between border-t pt-2">
                    <dt>{t('session.expected')} HTG</dt>
                    <dd className="font-mono">{htg(summary.expectedHtg)}</dd>
                  </div>
                  <div className={cx('flex justify-between text-lg font-bold', diff !== 0 && 'text-rose-700')}>
                    <dt>{t('session.difference')}</dt>
                    <dd className="font-mono">
                      {diff > 0 ? '+' : ''}
                      {htg(diff)}
                    </dd>
                  </div>
                  {settings.usdEnabled && (
                    <>
                      <div className="flex justify-between">
                        <dt>{t('session.expected')} USD</dt>
                        <dd className="font-mono">{usd(summary.expectedUsd)}</dd>
                      </div>
                      <div className={cx('flex justify-between font-bold', diffUsd !== 0 && 'text-rose-700')}>
                        <dt>{t('session.difference')} USD</dt>
                        <dd className="font-mono">
                          {diffUsd > 0 ? '+' : ''}
                          {usd(diffUsd)}
                        </dd>
                      </div>
                    </>
                  )}
                    </>
                  )}
                </dl>
              ) : (
                <p className="text-slate-400">{t('common.loading')}</p>
              )}
              {pending > 0 && <Alert tone="info">{t('session.unsynced', { n: pending })}</Alert>}
              {error && <Alert>{error}</Alert>}
              <Button variant="danger" size="lg" className="w-full" disabled={busy || !summary} onClick={() => void close()}>
                {t('session.close')}
              </Button>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
