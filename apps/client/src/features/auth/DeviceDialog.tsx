import { can } from '@mdmarket/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { ApiError, NetworkError } from '../../lib/api.ts';
import { errorText } from '../../lib/error-text.ts';
import { nativeBridge } from '../../lib/native.ts';
import { normalizeServerUrl } from '../../lib/server-url.ts';
import { UserSession } from '../../lib/user-session.ts';
import { useApp } from '../../state/app.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Alert, Button, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { ApprovalDialog } from '../pos/ApprovalDialog.tsx';

/**
 * Which register this device is and which server it talks to: the only way out when the server moved,
 * or when the register was deleted on the server. A manager's PIN first: the new server receives this
 * register's secret, and a removed register loses what it has not sent. Email and password do as well, for an
 * admin or where no manager has a PIN. (Nobody known here and nothing to send: nothing to protect.)
 */
export function DeviceDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const db = useApp((s) => s.db);
  const device = useApp((s) => s.device)!;
  const session = useApp((s) => s.session);
  const changeServer = useApp((s) => s.changeServer);
  const forgetDevice = useApp((s) => s.forgetDevice);
  const unsent = useLiveQuery(() => db.outbox.where('status').notEqual('done').count(), [db]);

  const native = nativeBridge();
  const [address, setAddress] = useState(device.serverUrl);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const users = useApp((s) => s.users);
  const hasPin = users.some((u) => u.pinHash && can(u.role, 'cash.session.manage'));
  const [approved, setApproved] = useState(false);
  const [byPassword, setByPassword] = useState(false);

  const url = normalizeServerUrl(address);
  // In the apps the page does not come from the server, so there is no "same address as this page".
  const bad = url === null || (native !== null && url === '');
  const needsHttps = native?.platform === 'android' && !!url && !url.startsWith('https:');

  const saveServer = async () => {
    if (url === null) return;
    setBusy(true);
    setMessage(null);
    try {
      await changeServer(url);
      setAddress(url);
      setMessage({ tone: 'ok', text: t('device.serverSaved') });
    } catch (err) {
      const text =
        err instanceof NetworkError
          ? t('setup.unreachable')
          : err instanceof ApiError && err.code === 'INVALID_DEVICE_CREDENTIALS'
            ? t('sync.refused')
            : errorText(err);
      setMessage({ tone: 'error', text });
    } finally {
      setBusy(false);
    }
  };

  const open = approved || (users.length === 0 && session === null && unsent === 0);
  if (!open && unsent === undefined && users.length === 0) return null; // reading the outbox
  if (!open && (byPassword || !hasPin)) {
    return <PasswordGate onCancel={onClose} onApproved={() => setApproved(true)} />;
  }
  if (!open) {
    return (
      <ApprovalDialog
        permission="cash.session.manage"
        reason={`${t('office.device.thisOne')} · ${device.name}`}
        onCancel={onClose}
        onApproved={() => setApproved(true)}
      >
        <Button variant="ghost" size="sm" className="mt-3 w-full" onClick={() => setByPassword(true)}>
          {t('login.withPassword')}
        </Button>
      </ApprovalDialog>
    );
  }

  return (
    <Modal title={t('office.device.thisOne')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
          <Icon name="cash-register" className="text-2xl text-brand-700" />
          <span className="min-w-0 break-words font-semibold">{device.name}</span>
          <span className="ml-auto font-mono text-slate-500">{device.prefix}</span>
        </div>

        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveServer();
          }}
        >
          <Field label={t('setup.serverUrl')} hint={t(native ? 'setup.serverHintApp' : 'setup.serverHint')}>
            <TextInput inputMode="url" autoCapitalize="none" spellCheck={false} value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          {bad && <p className="text-sm text-rose-700">{t('setup.badAddress')}</p>}
          {needsHttps && <p className="text-sm text-rose-700">{t('setup.needsHttps')}</p>}
          {message && <Alert tone={message.tone}>{message.text}</Alert>}
          <Button type="submit" disabled={busy || bad || needsHttps || url === device.serverUrl}>
            {busy ? t('common.loading') : t('device.serverSave')}
          </Button>
        </form>

        <div className="space-y-2 border-t border-slate-200 pt-4">
          <p className="text-sm text-slate-600">{t('device.removeHint')}</p>
          {removing && session && <Alert tone="warn">{t('device.removeOpen')}</Alert>}
          {removing && (unsent ?? 0) > 0 && <Alert>{t('device.removeUnsent', { n: unsent! })}</Alert>}
          {removing ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setRemoving(false)}>{t('common.cancel')}</Button>
              <Button variant="danger" data-testid="device-remove-confirm" onClick={() => void forgetDevice()}>
                {t('device.removeConfirm')}
              </Button>
            </div>
          ) : (
            <Button variant="danger-outline" data-testid="device-remove" disabled={unsent === undefined} onClick={() => setRemoving(true)}>
              <Icon name="trash" /> {t('device.remove')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** A manager's or an admin's email and password, checked by the server this register talks to now. */
function PasswordGate({ onApproved, onCancel }: { onApproved: () => void; onCancel: () => void }) {
  const t = useT();
  const api = useApp((s) => s.api);
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const login = await UserSession.login(api, form.email, form.password);
      void login.logout();
      const { role } = login.user;
      if (can(role, 'cash.session.manage') || can(role, 'device.manage')) return onApproved();
      setError(t('office.forbidden'));
    } catch (err) {
      setError(err instanceof NetworkError ? t('setup.unreachable') : errorText(err));
    }
    setBusy(false);
  };

  return (
    <Modal title={t('approval.title')} onClose={onCancel}>
      <form
        className="space-y-4"
        data-testid="device-password"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <p className="text-slate-600">{t('device.passwordHint')}</p>
        <Field label={t('login.email')}>
          <TextInput type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label={t('login.password')}>
          <TextInput type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !form.email || !form.password}>
          {busy ? t('common.loading') : t('login.submit')}
        </Button>
      </form>
    </Modal>
  );
}
