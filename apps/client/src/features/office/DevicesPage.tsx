import { DEVICE_PREFIX_RE } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { createDevice, deleteDevice, type Device, type DeviceWithSecret, listDevices, rotateDeviceSecret, updateDevice } from '../../office/api.ts';
import { useMutation, useRemote } from '../../office/hooks.ts';
import { changedFields } from '../../office/logic.ts';
import { Badge, Checkbox, DataTable, DeleteDialog, ErrorBox, PageHeader, RowActions, td, Toolbar } from '../../office/ui.tsx';
import { storeLabel } from '../../lib/vault.ts';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

/** Registers (SPEC §9.1): add one, rename, deactivate, issue a new secret. Admin only. */
export function DevicesPage() {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const thisDeviceId = useApp((s) => s.device?.deviceId);
  const vault = useApp((s) => s.vault);
  const devices = useRemote(listDevices, []);
  const [editing, setEditing] = useState<Device | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Device | null>(null);
  const [secret, setSecret] = useState<DeviceWithSecret | null>(null);
  const rows = devices.data ?? [];

  return (
    <>
      <PageHeader
        title={t('office.nav.devices')}
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" /> {t('office.device.new')}
          </Button>
        }
      />
      <Toolbar>
        <p className="text-sm text-slate-500">{t('office.device.inactiveHint')}</p>
      </Toolbar>
      {vault && thisDeviceId && (
        <div className="mb-3">
          <Alert tone={vault.strong ? 'ok' : 'warn'}>
            <span data-testid="vault-info">
              {t(vault.strong ? 'office.device.vaultStrong' : 'office.device.vaultWeak', { store: storeLabel(vault.store) })}
            </span>
          </Alert>
        </div>
      )}
      <ErrorBox error={devices.error} onRetry={devices.reload} />
      <DataTable
        loading={devices.loading}
        empty={rows.length === 0}
        columns={[t('office.device.name'), t('office.device.prefix'), t('office.device.lastSeen'), t('office.status'), { label: t('office.actions'), right: true }]}
      >
        {rows.map((d) => (
          <tr key={d.id} className={cx('cursor-pointer hover:bg-brand-50/50', !d.active && 'opacity-50')} onClick={() => setEditing(d)}>
            <td className={cx(td, 'font-semibold')}>
              {d.name}
              {d.id === thisDeviceId && (
                <span className="ml-2">
                  <Badge tone="blue">{t('office.device.thisOne')}</Badge>
                </span>
              )}
            </td>
            <td className={cx(td, 'font-mono')}>{d.prefix}</td>
            <td className={cx(td, 'text-sm')}>{d.lastSeenAt ? formatDateTime(d.lastSeenAt, timezone) : t('office.device.never')}</td>
            <td className={td}>{d.active ? <Badge tone="green">{t('office.active')}</Badge> : <Badge>{t('office.inactive')}</Badge>}</td>
            <RowActions name={d.name} onEdit={() => setEditing(d)} onDelete={d.id === thisDeviceId ? undefined : () => setDeleting(d)} />
          </tr>
        ))}
      </DataTable>
      {editing && (
        <DeviceDialog
          device={editing === 'new' ? null : editing}
          isThisDevice={editing !== 'new' && editing.id === thisDeviceId}
          onClose={() => setEditing(null)}
          onSaved={(withSecret) => {
            setEditing(null);
            if (withSecret) setSecret(withSecret);
            devices.reload();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={`${deleting.name} (${deleting.prefix})`}
          onDelete={(s) => deleteDevice(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            devices.reload();
          }}
        >
          <Alert tone="warn">{t('office.delete.deviceUnsynced')}</Alert>
          <p>{t('office.delete.device')}</p>
          {deleting.active && <p className="text-sm text-slate-500">{t('office.delete.orDeactivate')}</p>}
        </DeleteDialog>
      )}
      {secret && <SecretDialog value={secret} onClose={() => setSecret(null)} />}
    </>
  );
}

function DeviceDialog({
  device,
  isThisDevice,
  onClose,
  onSaved,
}: {
  device: Device | null;
  isThisDevice: boolean;
  onClose: () => void;
  onSaved: (withSecret?: DeviceWithSecret) => void;
}) {
  const t = useT();
  const { run, busy, error } = useMutation();
  const [name, setName] = useState(device?.name ?? '');
  const [prefix, setPrefix] = useState(device?.prefix ?? '');
  const [active, setActive] = useState(device?.active ?? true);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const prefixOk = DEVICE_PREFIX_RE.test(prefix);
  const valid = name.trim().length > 0 && prefixOk && !(isThisDevice && !active);

  const save = async () => {
    if (!valid) return;
    if (device) {
      const patch = changedFields({ name: device.name, prefix: device.prefix, active: device.active }, { name: name.trim(), prefix, active });
      if (Object.keys(patch).length === 0) return onClose();
      if (await run((s) => updateDevice(s, device.id, patch), { affectsRegister: true })) onSaved();
    } else {
      const created = await run((s) => createDevice(s, { name: name.trim(), prefix }));
      if (created) onSaved(created);
    }
  };

  const rotate = async () => {
    if (!device) return;
    const res = await run((s) => rotateDeviceSecret(s, device.id));
    if (!res) return;
    if (isThisDevice) {
      // Keep this register working: it authenticates with the secret just replaced.
      const { device: config, configureDevice } = useApp.getState();
      if (config) await configureDevice({ ...config, secret: res.secret }, { keepPhase: true });
      return onSaved();
    }
    onSaved(res);
  };

  return (
    <Modal
      title={device ? device.name : t('office.device.new')}
      onClose={onClose}
      footer={
        <>
          {device && !confirmRotate && (
            <Button variant="ghost" className="mr-auto" onClick={() => setConfirmRotate(true)}>
              <Icon name="key" /> {t('office.device.rotate')}
            </Button>
          )}
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!valid || busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={`${t('office.device.name')} *`}>
          <TextInput autoFocus={finePointer()} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={`${t('office.device.prefix')} *`} hint={t('office.device.prefixHint')}>
          <TextInput className="font-mono uppercase" value={prefix} maxLength={6} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
        </Field>
        {device && <Checkbox checked={active} onChange={setActive} label={t('office.active')} />}
        {isThisDevice && !active && <Alert tone="warn">{t('office.device.selfInactive')}</Alert>}
        {confirmRotate && (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
            <p>{isThisDevice ? t('office.device.rotateSelf') : t('office.device.rotateConfirm')}</p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setConfirmRotate(false)}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void rotate()}>
                {t('office.device.rotate')}
              </Button>
            </div>
          </div>
        )}
        {error && <Alert>{error}</Alert>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard needs HTTPS or localhost: the text stays selectable.
    }
  };
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <TextInput readOnly className="font-mono text-sm" value={value} onFocus={(e) => e.target.select()} />
        <Button onClick={() => void copy()}>{copied ? t('office.device.copied') : t('office.device.copy')}</Button>
      </div>
    </Field>
  );
}

/** Shown once, right after the server generated the secret. */
function SecretDialog({ value, onClose }: { value: DeviceWithSecret; onClose: () => void }) {
  const t = useT();
  return (
    <Modal
      title={`${t('office.device.secretTitle')} · ${value.device.name}`}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-3">
        <Alert tone="warn">{t('office.device.secretHint')}</Alert>
        <CopyRow label={t('office.device.id')} value={value.device.id} />
        <CopyRow label={t('office.device.secret')} value={value.secret} />
        <CopyRow label={t('office.device.prefix')} value={value.device.prefix} />
      </div>
    </Modal>
  );
}
