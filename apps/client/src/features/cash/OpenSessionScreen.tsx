import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { CheckoutError, openCashSession } from '../../pos/operations.ts';
import { errorText } from '../../lib/error-text.ts';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { OfficeButton, TopBar } from '../../ui/TopBar.tsx';
import { Alert, Button, Field, MoneyInput } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

export function OpenSessionScreen() {
  const t = useT();
  const { db, user, settings, engine, setSession, lock } = useApp();
  const [htg, setHtg] = useState<number | null>(0);
  const [usd, setUsd] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = async () => {
    if (!user || htg === null || usd === null) return;
    setBusy(true);
    setError(null);
    try {
      const session = await openCashSession(db, user, htg, settings.usdEnabled ? usd : 0);
      setSession(session);
      void engine?.syncNow();
    } catch (err) {
      setError(err instanceof CheckoutError ? errorText(err) : t('common.error'));
      // Another tab or a crash left a session behind: reload it instead of opening a second one.
      const existing = await db.getMeta('session');
      if (existing) setSession(existing);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <TopBar>
        <OfficeButton />
        <Button size="sm" variant="ghost" onClick={lock}>
          {t('session.switchUser')}
        </Button>
      </TopBar>
      <main className="flex flex-1 overflow-auto p-3 sm:p-6">
        <form
          className="m-auto w-full max-w-md space-y-5 rounded-2xl bg-white p-5 shadow-xl sm:p-8 short:space-y-3 short:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void open();
          }}
        >
          <div>
            <h1 className="text-2xl font-bold">{t('session.openTitle')}</h1>
            <p className="text-slate-500">{t('session.openHint')}</p>
          </div>
          <Field label={t('session.openingHtg')}>
            <MoneyInput value={htg} onChange={setHtg} autoFocus={finePointer()} />
          </Field>
          {settings.usdEnabled && (
            <Field label={t('session.openingUsd')}>
              <MoneyInput value={usd} onChange={setUsd} suffix="USD" />
            </Field>
          )}
          {error && <Alert>{error}</Alert>}
          <Button type="submit" variant="pay" size="lg" className="w-full" disabled={busy || htg === null || usd === null}>
            {t('session.open')}
          </Button>
        </form>
      </main>
    </div>
  );
}

/** The drawer belongs to another cashier: only they (or a manager) may use or close it. */
export function SessionBusyScreen() {
  const t = useT();
  const session = useApp((s) => s.session);
  const lock = useApp((s) => s.lock);
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="flex flex-1 overflow-auto p-3 sm:p-6">
        <div className="m-auto w-full max-w-md space-y-5 rounded-2xl bg-white p-5 text-center shadow-xl sm:p-8">
          <div className="text-5xl text-slate-400"><Icon name="lock" /></div>
          <p className="text-lg">{t('session.busy', { name: session?.userName ?? '?' })}</p>
          <Button variant="primary" size="lg" className="w-full" onClick={lock}>
            {t('session.switchUser')}
          </Button>
        </div>
      </main>
    </div>
  );
}
