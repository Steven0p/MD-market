import { can } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { UserSession } from '../../lib/user-session.ts';
import { errorText } from '../../office/hooks.ts';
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

/** The back-office needs the person's password once (the PIN never reaches the server, SPEC §10). */
function OfficeLogin() {
  const t = useT();
  const user = useApp((s) => s.user)!;
  const users = useApp((s) => s.users);
  const api = useApp((s) => s.api);
  const device = useApp((s) => s.device);
  const setOffice = useApp((s) => s.setOffice);
  const known = users.find((u) => u.id === user.id)?.email ?? '';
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
    <div className="flex flex-1 items-center justify-center p-6">
      <form
        className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <BrandMark className="mx-auto h-20 w-20" />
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
  const canSell = can(user.role, 'sale.create');

  return (
    <div className="flex h-full flex-col">
      <TopBar>
        {canSell && (
          <Button size="sm" variant="ghost" onClick={leaveOffice}>
            <Icon name="arrow-left" /> {t('office.backToRegister')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={lock}>
          <Icon name={canSell ? 'lock' : 'right-from-bracket'} /> {canSell ? t('pos.lock') : t('office.signOut')}
        </Button>
      </TopBar>
      {!office ? (
        <OfficeLogin />
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav className="flex w-56 shrink-0 flex-col gap-1 border-r border-slate-200 bg-white p-3">
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => go({ section: s.id })}
                className={cx(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-left font-semibold',
                  section === s.id ? 'bg-brand-50 text-brand-700' : 'text-slate-700 hover:bg-slate-100',
                )}
              >
                <Icon name={s.icon} />
                {t(s.label)}
              </button>
            ))}
          </nav>
          <main className="min-w-0 flex-1 overflow-y-auto p-6">
            <OfficeNav.Provider value={go}>
            {section === 'products' && <ProductsPage />}
            {section === 'stock' && <StockPage />}
            {section === 'purchases' && <PurchasesPage />}
            {section === 'reports' && <ReportsPage key={target.visit} initialTab={target.tab} />}
            {section === 'users' && <UsersPage />}
            {section === 'settings' && <SettingsPage />}
            {section === 'customers' && <CustomersPage />}
            {section === 'devices' && <DevicesPage />}
            {section === 'audit' && <AuditPage />}
            </OfficeNav.Provider>
          </main>
        </div>
      )}
    </div>
  );
}
