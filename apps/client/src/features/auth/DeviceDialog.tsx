import { can } from '@mdmarket/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { ApiError, NetworkError } from '../../lib/api.ts';
import { errorText } from '../../lib/error-text.ts';
import { nativeBridge } from '../../lib/native.ts';
import { normalizeServerUrl } from '../../lib/server-url.ts';
import { useApp } from '../../state/app.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Alert, Button, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { ApprovalDialog } from '../pos/ApprovalDialog.tsx';

/**
 * Which register this device is and which server it talks to: the only way out when the server moved,
 * or when the register was deleted on the server. A manager's PIN first: the new server receives this
 * register's secret, and a removed register cannot sell. (No manager known here yet: nothing to protect.)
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
  const guarded = useApp((s) => s.users.some((u) => u.pinHash && can(u.role, 'cash.session.manage')));
  const [approved, setApproved] = useState(!guarded);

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

  if (!approved) {
    return (
      <ApprovalDialog
        permission="cash.session.manage"
        reason={`${t('office.device.thisOne')} · ${device.name}`}
        onCancel={onClose}
        onApproved={() => setApproved(true)}
      />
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
