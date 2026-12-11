import { can } from '@mdmarket/shared';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { UserSession } from '../../lib/user-session.ts';
import { errorText } from '../../lib/error-text.ts';
import { type SectionId, sectionsFor } from '../../office/sections.ts';
import { OfficeNav, type OfficeTarget } from './nav.tsx';
import { useApp } from '../../state/app.ts';
import { TopBar } from '../../ui/TopBar.tsx';
import { Alert, Button, cx, Field, TextInput } from '../../ui/kit.tsx';
import { ProductsPage } from './ProductsPage.tsx';
import { PurchasesPage } from './PurchasesPage.tsx';
import { ReportsPage } from './ReportsPage.tsx';
import { AuditPage } from './AuditPage.tsx';
import { CustomersPage } from './CustomersPage.tsx';
import { DevicesPage } from './DevicesPage.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { StockPage } from './StockPage.tsx';
import { UsersPage } from './UsersPage.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { BrandMark } from '../../ui/Brand.tsx';
import { CrashGuard } from '../../ui/CrashGuard.tsx';

/** The back-office needs the person's password once (the PIN never reaches the server, SPEC §10). */
function OfficeLogin() {
  const t = useT();
  const user = useApp((s) => s.user)!;
  const users = useApp((s) => s.users);
  const api = useApp((s) => s.api);
  const device = useApp((s) => s.device);
  const setOffice = useApp((s) => s.setOffice);
  const officeEmail = useApp((s) => s.officeEmail);
  const known = users.find((u) => u.id === user.id)?.email ?? (device ? '' : officeEmail);
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await UserSession.login(api, email, password, device?.deviceId);
      if (session.user.id !== user.id) {
        void session.logout();
        setError(t('office.otherPerson', { name: user.name }));
      } else {
        setOffice(session);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
      <form
        className="m-auto w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl sm:p-8"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <BrandMark className="mx-auto h-20 w-20 short:hidden" />
        <div>
          <h1 className="text-2xl font-bold">{t('office.title')}</h1>
          <p className="text-sm text-slate-500">{t('office.passwordHint')}</p>
        </div>
        <Field label={t('login.email')}>
          <TextInput type="email" autoComplete="username" readOnly={Boolean(known)} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('login.password')}>
          <TextInput type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy || !email || !password}>
          {busy ? t('common.loading') : t('login.submit')}
        </Button>
      </form>
    </div>
  );
}

export function OfficeScreen() {
  const t = useT();
  const user = useApp((s) => s.user)!;
  const office = useApp((s) => s.office);
  const leaveOffice = useApp((s) => s.leaveOffice);
  const lock = useApp((s) => s.lock);
  const sections = sectionsFor(user.role);
  const [section, setSection] = useState<SectionId>(sections[0]?.id ?? 'reports');
  // A page can open another section on a given tab; `visit` remounts the page so the tab applies.
  const [target, setTarget] = useState<{ tab?: string; visit: number }>({ visit: 0 });
  const go = (next: OfficeTarget) => {
    if (!sections.some((s) => s.id === next.section)) return;
    setSection(next.section);
    setTarget((t) => ({ tab: next.tab, visit: t.visit + 1 }));
  };
  // Selling needs a register on this device.
  const canSell = useApp((s) => s.device !== null) && can(user.role, 'sale.create');
  // Under 1024 px the sections are a strip that scrolls sideways: keep the current one in view.
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Never returned: Chrome's scroll methods give a Promise, which React would call as the effect's cleanup.
    void current.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [section, office]);

  return (
    <div className="flex h-full flex-col">
      <TopBar
        pinned={
          canSell && (
            <Button size="sm" variant="ghost" aria-label={t('office.backToRegister')} onClick={leaveOffice}>
              <Icon name="arrow-left" /> <span className="max-sm:hidden">{t('office.backToRegister')}</span>
            </Button>
          )
        }
      >
        <Button size="sm" variant="ghost" onClick={lock}>
          <Icon name={canSell ? 'lock' : 'right-from-bracket'} /> {canSell ? t('pos.lock') : t('office.signOut')}
        </Button>
      </TopBar>
      {!office ? (
        <OfficeLogin />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-slate-200 bg-white p-2 max-lg:border-b lg:w-56 lg:flex-col lg:overflow-y-auto lg:border-r lg:p-3 short:py-1">
            {sections.map((s) => (
              <button
                key={s.id}
                ref={section === s.id ? current : undefined}
                type="button"
                aria-current={section === s.id ? 'page' : undefined}
                onClick={() => go({ section: s.id })}
                className={cx(
                  'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-left font-semibold max-lg:text-sm lg:gap-3 lg:whitespace-normal short:py-2',
                  section === s.id ? 'bg-brand-50 text-brand-700' : 'text-slate-700 hover:bg-slate-100',
                )}
              >
                <Icon name={s.icon} />
                {t(s.label)}
              </button>
            ))}
          </nav>
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 sm:p-4 lg:p-6">
            <OfficeNav.Provider value={go}>
            {/* A page that fails leaves the menu usable; another section starts afresh. */}
            <CrashGuard key={section}>
            {section === 'products' && <ProductsPage />}
            {section === 'stock' && <StockPage />}
            {section === 'purchases' && <PurchasesPage />}
            {section === 'reports' && <ReportsPage key={target.visit} initialTab={target.tab} />}
            {section === 'users' && <UsersPage />}
            {section === 'settings' && <SettingsPage />}
            {section === 'customers' && <CustomersPage />}
            {section === 'devices' && <DevicesPage />}
            {section === 'audit' && <AuditPage />}
            </CrashGuard>
            </OfficeNav.Provider>
          </main>
        </div>
      )}
    </div>
  );
}
