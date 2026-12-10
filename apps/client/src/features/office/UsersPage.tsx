import { ROLES, type Role } from '@mdmarket/shared';
import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { createUser, deleteUser, listUsers, updateUser, type User, type UserPatch } from '../../office/api.ts';
import { useMutation, useRemote } from '../../office/hooks.ts';
import { changedFields } from '../../office/logic.ts';
import { Badge, Checkbox, DataTable, DeleteDialog, ErrorBox, PageHeader, RowActions, Select, td, Toolbar } from '../../office/ui.tsx';
import { finePointer } from '../../lib/pointer.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

const roleTone = { cashier: 'blue', manager: 'amber', owner: 'green', admin: 'slate' } as const;
const PIN_RE = /^\d{4,6}$/;

export function UsersPage() {
  const t = useT();
  const timezone = useApp((s) => s.settings.timezone);
  const me = useApp((s) => s.office?.user.id);
  const users = useRemote(listUsers, []);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const rows = users.data ?? [];
  const now = Date.now();

  return (
    <>
      <PageHeader
        title={t('office.nav.users')}
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" /> {t('office.user.new')}
          </Button>
        }
      />
      <Toolbar>
        <p className="text-sm text-slate-500">{t('office.user.syncHint')}</p>
      </Toolbar>
      <ErrorBox error={users.error} onRetry={users.reload} />
      <DataTable
        loading={users.loading}
        empty={rows.length === 0}
        columns={[
          t('customer.name'),
          t('login.email'),
          t('office.user.role'),
          'PIN',
          t('office.status'),
          { label: t('office.actions'), right: true },
        ]}
      >
        {rows.map((u) => {
          const locked = u.lockedUntil && new Date(u.lockedUntil).getTime() > now;
          return (
            <tr key={u.id} className={cx('cursor-pointer hover:bg-brand-50/50', !u.active && 'opacity-50')} onClick={() => setEditing(u)}>
              <td className={cx(td, 'font-semibold')}>{u.name}</td>
              <td className={td}>{u.email}</td>
              <td className={td}>
                <Badge tone={roleTone[u.role]}>{t(`role.${u.role}`)}</Badge>
              </td>
              <td className={td}>{u.hasPin ? <Icon name="check" className="text-emerald-600" /> : '—'}</td>
              <td className={td}>
                {!u.active ? (
                  <Badge>{t('office.inactive')}</Badge>
                ) : locked ? (
                  <Badge tone="red">{t('office.user.lockedUntil', { time: formatDateTime(u.lockedUntil!, timezone) })}</Badge>
                ) : (
                  <Badge tone="green">{t('office.active')}</Badge>
                )}
              </td>
              <RowActions name={u.name} onEdit={() => setEditing(u)} onDelete={u.id === me ? undefined : () => setDeleting(u)} />
            </tr>
          );
        })}
      </DataTable>
      {editing && (
        <UserDialog
          user={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            users.reload();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          name={deleting.name}
          onDelete={(s) => deleteUser(s, deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            users.reload();
          }}
        >
          <p>{t('office.delete.user')}</p>
          {deleting.active && <p className="text-sm text-slate-500">{t('office.delete.orDeactivate')}</p>}
        </DeleteDialog>
      )}
    </>
  );
}

function UserDialog({ user, onClose, onSaved }: { user: User | null; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { run, busy, error } = useMutation();
  const [form, setForm] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? ('cashier' as Role) });
  const [active, setActive] = useState(user?.active ?? true);
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [removePin, setRemovePin] = useState(false);

  const passwordOk = user ? password === '' || password.length >= 8 : password.length >= 8;
  const pinOk = pin === '' || PIN_RE.test(pin);
  const valid = form.name.trim() && /\S+@\S+\.\S+/.test(form.email) && passwordOk && pinOk;

  const save = async () => {
    if (!valid) return;
    let saved;
    if (user) {
      const patch: UserPatch = changedFields(
        { name: user.name, email: user.email, role: user.role, active: user.active },
        { name: form.name.trim(), email: form.email.trim(), role: form.role, active },
      );
      if (password) patch.password = password;
      if (pin) patch.pin = pin;
      else if (removePin) patch.pin = null;
      if (Object.keys(patch).length === 0) return onClose();
      saved = await run((s) => updateUser(s, user.id, patch), { affectsRegister: true });
    } else {
      saved = await run(
        (s) => createUser(s, { name: form.name.trim(), email: form.email.trim(), password, role: form.role, pin: pin || undefined }),
        { affectsRegister: true },
      );
    }
    if (saved) onSaved();
  };

  return (
    <Modal
      title={user ? user.name : t('office.user.new')}
      onClose={onClose}
      footer={
        <>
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
        <Field label={`${t('customer.name')} *`}>
          <TextInput autoFocus={finePointer()} value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label={`${t('login.email')} *`}>
          <TextInput type="email" autoComplete="off" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label={t('office.user.role')} hint={t(`office.user.roleHint.${form.role}`)}>
          <Select className="w-full" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={user ? t('office.user.newPassword') : `${t('login.password')} *`} hint={t('office.user.passwordHint')}>
          <TextInput type="password" autoComplete="new-password" value={password} maxLength={200} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={user?.hasPin ? t('office.user.newPin') : 'PIN'} hint={t('office.user.pinHint')}>
          <TextInput
            inputMode="numeric"
            autoComplete="off"
            className="font-mono tracking-widest"
            value={pin}
            maxLength={6}
            disabled={removePin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        {user?.hasPin && <Checkbox checked={removePin} onChange={setRemovePin} label={t('office.user.removePin')} />}
        {user && <Checkbox checked={active} onChange={setActive} label={t('office.active')} />}
        {!pinOk && <Alert tone="warn">{t('office.user.pinHint')}</Alert>}
        {error && <Alert>{error}</Alert>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
