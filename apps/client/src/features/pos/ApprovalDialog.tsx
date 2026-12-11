import { can, type Permission } from '@mdmarket/shared';
import { type ReactNode, useRef, useState } from 'react';
import type { LocalUser } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { verifyPin } from '../../lib/pin.ts';
import type { Actor } from '../../pos/operations.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, Modal, PinPad } from '../../ui/kit.tsx';

/**
 * A manager confirms an action with their own PIN, on the cashier's screen (SPEC §6.3, §6.4).
 * The approver, not the cashier, is recorded as the actor of the approved action.
 */
export function ApprovalDialog({
  permission,
  reason,
  onApproved,
  onCancel,
  children,
}: {
  permission: Permission;
  reason: string;
  onApproved: (approver: Actor) => void;
  onCancel: () => void;
  /** Another way to be allowed, under the PIN pad. */
  children?: ReactNode;
}) {
  const t = useT();
  const users = useApp((s) => s.users);
  const managers = users.filter((u) => u.pinHash && can(u.role, permission));
  const [selected, setSelected] = useState<LocalUser | null>(managers.length === 1 ? managers[0]! : null);
  const [error, setError] = useState<string | null>(null);
  // The pad checks the PIN by itself at the 4th digit, and again on OK: approve once.
  const approved = useRef(false);

  const tryPin = async (pin: string, final: boolean) => {
    if (!selected) return false;
    if (await verifyPin(pin, selected.pinHash)) {
      if (approved.current) return true;
      approved.current = true;
      onApproved({ id: selected.id, name: selected.name, role: selected.role });
      return true;
    }
    if (final) setError(t('login.badPin'));
    return false;
  };

  return (
    <Modal title={t('approval.title')} onClose={onCancel}>
      <p className="mb-4 text-slate-600">{reason}</p>
      {managers.length === 0 && <Alert tone="warn">{t('approval.none')}</Alert>}
      {managers.length > 0 && !selected && (
        <div className="space-y-2">
          <div className="text-sm font-medium text-slate-700">{t('approval.choose')}</div>
          {managers.map((m) => (
            <Button key={m.id} className="w-full justify-start" onClick={() => setSelected(m)}>
              {m.name} <span className="text-sm font-normal text-slate-500">· {t(`role.${m.role}`)}</span>
            </Button>
          ))}
        </div>
      )}
      {selected && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <span className="font-semibold">{selected.name}</span>
            {managers.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
                {t('common.back')}
              </Button>
            )}
          </div>
          <PinPad key={selected.id} onSubmit={tryPin} error={error} />
        </div>
      )}
      {children}
    </Modal>
  );
}
