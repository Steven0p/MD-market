import { can } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { NetworkError } from '../../lib/api.ts';
import { errorText } from '../../lib/error-text.ts';
import { verifyPin } from '../../lib/pin.ts';
import { UserSession } from '../../lib/user-session.ts';
import { hasOfficeAccess } from '../../office/sections.ts';
import { useApp } from '../../state/app.ts';
import { BrandLogo, BrandStripe } from '../../ui/Brand.tsx';
import { TopBar } from '../../ui/TopBar.tsx';
import { Alert, Button, cx, Field, PinPad, TextInput } from '../../ui/kit.tsx';
import type { LocalUser } from '../../db/local.ts';
import { Icon } from '../../ui/Icon.tsx';
import { serverLabel } from '../sync/SyncIssuesDialog.tsx';
import { DeviceDialog } from './DeviceDialog.tsx';

const roleColor: Record<string, string> = {
  cashier: 'bg-sky-100 text-sky-800',
  manager: 'bg-violet-100 text-violet-800',
  owner: 'bg-amber-100 text-amber-900',
  admin: 'bg-slate-200 text-slate-700',
};

/** PIN login works offline; email + password needs the server (SPEC §9.3). */
export function LoginScreen() {
  const t = useT();
  const users = useApp((s) => s.users);
  const sync = useApp((s) => s.sync);
  const login = useApp((s) => s.login);
  const api = useApp((s) => s.api);
  const device = useApp((s) => s.device);
  const [selected, setSelected] = useState<LocalUser | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [mode, setMode] = useState<'pin' | 'password'>('pin');
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDevice, setShowDevice] = useState(false);

  const sellers = users.filter((u) => u.pinHash && can(u.role, 'sale.create'));

  const tryPin = async (pin: string, final: boolean) => {
    if (!selected) return false;
    const ok = await verifyPin(pin, selected.pinHash);
    if (ok) {
      login(selected);
      return true;
    }
    if (final) setPinError(t('login.badPin'));
    return false;
  };

  const passwordLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await UserSession.login(api, form.email, form.password, device?.deviceId);
      const person = session.user;
      if (can(person.role, 'sale.create') && !users.some((u) => u.id === person.id)) {
        // Sales are checked against the pulled users: wait for the register to know this person.
        void session.logout();
        setError(t('login.unknownOnDevice'));
      } else if (!can(person.role, 'sale.create') && !hasOfficeAccess(person.role)) {
        void session.logout();
        setError(t('login.cannotSell'));
      } else {
        login(person, session);
      }
    } catch (err) {
      setError(err instanceof NetworkError ? t('login.unreachable', { url: serverLabel(device?.serverUrl ?? '') }) : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-slate-100">
      <TopBar />
      <main className="flex flex-1 overflow-auto p-3 sm:p-6">
        <div className="m-auto w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-xl">
          <BrandStripe />
          <div className="p-4 sm:p-8 short:p-4">
            {/* Little room: the PIN pad matters more than the logo (which is in the top bar too). */}
            <BrandLogo className={cx('mx-auto mb-4 h-24 w-24 sm:h-28 sm:w-28 short:hidden', mode === 'pin' && selected && 'max-sm:hidden')} />
            {mode === 'pin' && !selected && (
              <>
                <h1 className="mb-4 text-xl font-bold text-slate-900 sm:mb-6 sm:text-2xl">{t('login.title')}</h1>
                {sellers.length === 0 ? (
                  <Alert tone={sync.syncing ? 'info' : 'warn'}>{sync.syncing ? t('setup.syncing') : t('login.noUsers')}</Alert>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {sellers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          setSelected(u);
                          setPinError(null);
                        }}
                        className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 p-3 hover:border-brand-400 sm:p-5 hover:bg-brand-50"
                      >
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-700 text-xl font-bold text-white">
                          {u.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="max-w-full break-words text-center font-semibold text-slate-900">{u.name}</span>
                        <span className={cx('rounded-full px-2 text-xs font-medium', roleColor[u.role])}>{t(`role.${u.role}`)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {mode === 'pin' && selected && (
              <>
                <div className="mb-4 flex items-center justify-between gap-2 short:mb-1">
                  <Button variant="ghost" className="max-sm:px-2" onClick={() => setSelected(null)}>
                    <Icon name="arrow-left" /> {t('common.back')}
                  </Button>
                  <div className="min-w-0 text-right">
                    <div className="break-words text-lg font-bold sm:text-xl">{selected.name}</div>
                    <div className="text-sm text-slate-500">{t('login.enterPin')}</div>
                  </div>
                </div>
                <PinPad key={selected.id} onSubmit={tryPin} error={pinError} />
              </>
            )}

            {mode === 'password' && (
              <form
                className="mx-auto max-w-sm space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void passwordLogin();
                }}
              >
                <h1 className="text-2xl font-bold text-slate-900">{t('login.withPassword')}</h1>
                <Field label={t('login.email')}>
                  <TextInput type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </Field>
                <Field label={t('login.password')}>
                  <TextInput
                    type="password"
                    autoComplete="current-password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </Field>
                {error && <Alert>{error}</Alert>}
                <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy || !form.email || !form.password}>
                  {busy ? t('common.loading') : t('login.submit')}
                </Button>
              </form>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 short:mt-2">
              <Button variant="ghost" size="sm" onClick={() => setMode(mode === 'pin' ? 'password' : 'pin')}>
                {mode === 'pin' ? t('login.withPassword') : t('login.withPin')}
              </Button>
              <Button variant="ghost" size="sm" className="text-slate-500" data-testid="this-device" onClick={() => setShowDevice(true)}>
                <Icon name="gear" /> {t('office.device.thisOne')}
              </Button>
            </div>
          </div>
        </div>
      </main>
      {showDevice && <DeviceDialog onClose={() => setShowDevice(false)} />}
    </div>
  );
}
