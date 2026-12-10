import { DEVICE_PREFIX_RE } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { ApiClient, NetworkError } from '../../lib/api.ts';
import { errorText } from '../../lib/error-text.ts';
import { nativeBridge } from '../../lib/native.ts';
import { normalizeServerUrl } from '../../lib/server-url.ts';
import { useApp } from '../../state/app.ts';
import { BrandLogo, BrandStripe } from '../../ui/Brand.tsx';
import { LangSwitch } from '../../ui/TopBar.tsx';
import { Alert, Button, cx, Field, TextInput } from '../../ui/kit.tsx';

/**
 * First screen of a device (SPEC §9.1). The admin, the owner and the managers sign in to the back-office
 * with email and password only; naming a register and its sale prefix is for a device that sells.
 */
export function SetupScreen() {
  const t = useT();
  const configureDevice = useApp((s) => s.configureDevice);
  const openOffice = useApp((s) => s.openOffice);
  const known = useApp((s) => s.serverUrl);
  const officeEmail = useApp((s) => s.officeEmail);
  // Vault key lost (SPEC §10.1): same register, same id, a new secret from the admin.
  const recovery = useApp((s) => s.recovery);
  const [address, setAddress] = useState(recovery?.serverUrl ?? known);
  const serverUrl = normalizeServerUrl(address);
  const [mode, setMode] = useState<'office' | 'new' | 'existing'>(recovery ? 'existing' : 'office');
  const [health, setHealth] = useState<'ok' | 'down' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ email: officeEmail, password: '', name: '', prefix: '', deviceId: recovery?.deviceId ?? '', secret: '' });
  const update = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const describe = (err: unknown) =>
    err instanceof NetworkError ? t('setup.unreachable') : errorText(err);

  const testConnection = async () => {
    if (serverUrl === null) return;
    try {
      await new ApiClient(serverUrl).health();
      setHealth('ok');
    } catch {
      setHealth('down');
    }
  };

  const submit = async () => {
    if (serverUrl === null) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'office') {
        if (!(await openOffice(serverUrl, form.email, form.password))) setError(t('setup.needsRegister'));
        return;
      }
      const api = new ApiClient(serverUrl);
      if (mode === 'new') {
        const session = await api.request<{ accessToken: string }>('POST', '/auth/login', {
          body: { email: form.email, password: form.password },
        });
        const prefix = form.prefix.trim().toUpperCase();
        const res = await api.request<{ device: { id: string; name: string; prefix: string }; secret: string }>('POST', '/devices', {
          token: session.accessToken,
          body: { name: form.name.trim(), prefix },
        });
        await configureDevice({ serverUrl, deviceId: res.device.id, secret: res.secret, name: res.device.name, prefix: res.device.prefix });
      } else {
        const credentials = { deviceId: form.deviceId.trim(), secret: form.secret.trim() };
        const res = await api.request<{ device: { id: string; name: string; prefix: string } }>('POST', '/auth/device-token', {
          body: credentials,
        });
        await configureDevice({ serverUrl, ...credentials, name: res.device.name, prefix: res.device.prefix });
      }
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  };

  // In the Windows/Android apps the page does not come from the server: its address is required.
  // Android only talks HTTPS (network_security_config.xml; the page itself is https://localhost).
  const native = nativeBridge();
  const needsServer = native !== null;
  const needsHttps = native?.platform === 'android' && !!serverUrl && !serverUrl.startsWith('https:');
  const serverOk = serverUrl !== null && !needsHttps && (!needsServer || serverUrl !== '');
  const canSubmit =
    serverOk &&
    (mode === 'office'
      ? form.email && form.password
      : mode === 'new'
        ? form.email && form.password && form.name.trim() && DEVICE_PREFIX_RE.test(form.prefix.trim().toUpperCase())
        : form.deviceId.trim() && form.secret.trim());

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-100 p-3 sm:p-6">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-xl">
        <BrandStripe />
        <div className="p-4 sm:p-8">
          <div className="mb-6 flex items-start justify-between gap-2 max-sm:flex-col-reverse max-sm:items-end sm:gap-4">
            <div className="flex items-center gap-4 max-sm:w-full">
              <BrandLogo className="h-20 w-20 shrink-0 sm:h-24 sm:w-24" />
              <div>
                <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t(mode === 'office' ? 'setup.officeTitle' : 'setup.title')}</h1>
                <p className="text-slate-500">{t(mode === 'office' ? 'setup.officeSubtitle' : 'setup.subtitle')}</p>
              </div>
            </div>
            <LangSwitch />
          </div>

          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit && !busy) void submit();
            }}
          >
            {recovery && (
              <Alert tone="warn">
                <span data-testid="vault-recovery">{t('setup.vaultLost', { name: recovery.name })}</span>
              </Alert>
            )}
            {/* On the store's own page the server is already known: one question less to sign in. */}
            {(needsServer || address || mode !== 'office') && (
              <Field label={t('setup.serverUrl')} hint={t(needsServer ? 'setup.serverHintApp' : 'setup.serverHint')}>
                <div className="flex gap-2 max-sm:flex-col">
                  <TextInput
                    placeholder="https://pos.mdmarket.ht"
                    inputMode="url"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value.trim());
                      setHealth(null);
                    }}
                    onBlur={() => serverUrl && setAddress(serverUrl)}
                  />
                  <Button className="shrink-0 whitespace-nowrap" disabled={!serverOk} onClick={() => void testConnection()}>
                    {t('setup.testConnection')}
                  </Button>
                </div>
              </Field>
            )}
            {address && serverUrl === null && <Alert tone="warn">{t('setup.badAddress')}</Alert>}
            {needsHttps && <Alert tone="warn">{t('setup.needsHttps')}</Alert>}
            {health === 'ok' && <Alert tone="ok">{t('setup.connected')}</Alert>}
            {health === 'down' && <Alert>{t('setup.unreachable')}</Alert>}

            <div className="grid gap-1 rounded-xl bg-slate-100 p-1 sm:grid-cols-3">
              {(['office', 'new', 'existing'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m);
                    setError(null);
                  }}
                  className={cx('rounded-lg px-2 py-2 text-sm font-semibold', mode === m ? 'bg-white shadow' : 'text-slate-600')}
                >
                  {t(m === 'office' ? 'setup.modeOffice' : m === 'new' ? 'setup.modeNew' : 'setup.modeExisting')}
                </button>
              ))}
            </div>

            {mode === 'office' ? (
              <div className="space-y-4">
                <Field label={t('login.email')}>
                  <TextInput type="email" autoComplete="username" value={form.email} onChange={update('email')} />
                </Field>
                <Field label={t('login.password')}>
                  <TextInput type="password" autoComplete="current-password" value={form.password} onChange={update('password')} />
                </Field>
                <p className="text-sm text-slate-500">{t('setup.officeHint')}</p>
              </div>
            ) : mode === 'new' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('setup.adminEmail')}>
                  <TextInput type="email" autoComplete="username" value={form.email} onChange={update('email')} />
                </Field>
                <Field label={t('setup.password')}>
                  <TextInput type="password" autoComplete="current-password" value={form.password} onChange={update('password')} />
                </Field>
                <Field label={t('setup.deviceName')}>
                  <TextInput value={form.name} onChange={update('name')} />
                </Field>
                <Field label={t('setup.devicePrefix')}>
                  <TextInput value={form.prefix} maxLength={6} className="uppercase" onChange={update('prefix')} />
                </Field>
              </div>
            ) : (
              <div className="space-y-4">
                <Field label={t('setup.deviceId')}>
                  <TextInput className="font-mono text-sm" value={form.deviceId} onChange={update('deviceId')} />
                </Field>
                <Field label={t('setup.deviceSecret')}>
                  <TextInput type="password" className="font-mono text-sm" value={form.secret} onChange={update('secret')} />
                </Field>
              </div>
            )}

            {error && <Alert>{error}</Alert>}
            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={!canSubmit || busy}>
              {busy ? t('common.loading') : t(mode === 'office' ? 'login.submit' : mode === 'new' ? 'setup.register' : 'setup.connect')}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
