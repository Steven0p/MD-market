import { useEffect, useState } from 'react';
import { LoginScreen } from './features/auth/LoginScreen.tsx';
import { CloseSessionScreen } from './features/cash/CloseSessionScreen.tsx';
import { OpenSessionScreen, SessionBusyScreen } from './features/cash/OpenSessionScreen.tsx';
import { OfficeScreen } from './features/office/OfficeScreen.tsx';
import { PosScreen } from './features/pos/PosScreen.tsx';
import { SetupScreen } from './features/setup/SetupScreen.tsx';
import { useT } from './i18n/index.ts';
import { useApp } from './state/app.ts';
import { Alert } from './ui/kit.tsx';

const LOCKABLE = new Set(['open-session', 'session-busy', 'pos', 'close-session', 'office']);

/** Locks the register after `sessionLockMinutes` without a touch or a key (SPEC §10). */
function useInactivityLock() {
  const phase = useApp((s) => s.phase);
  const minutes = useApp((s) => s.settings.sessionLockMinutes);
  const lock = useApp((s) => s.lock);

  useEffect(() => {
    if (!LOCKABLE.has(phase) || !minutes) return;
    let timer = setTimeout(lock, minutes * 60_000);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(lock, minutes * 60_000);
    };
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, reset, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, reset);
    };
  }, [phase, minutes, lock]);
}

export function App() {
  const t = useT();
  const phase = useApp((s) => s.phase);
  const boot = useApp((s) => s.boot);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    boot().catch((err: unknown) => setBootError(err instanceof Error ? err.message : String(err)));
  }, [boot]);
  useInactivityLock();

  if (bootError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md">
          <Alert>
            {t('common.error')}: {bootError}
          </Alert>
        </div>
      </div>
    );
  }

  switch (phase) {
    case 'boot':
      return <div className="flex h-full items-center justify-center text-slate-500">{t('common.loading')}</div>;
    case 'setup':
      return <SetupScreen />;
    case 'login':
      return <LoginScreen />;
    case 'open-session':
      return <OpenSessionScreen />;
    case 'session-busy':
      return <SessionBusyScreen />;
    case 'pos':
      return <PosScreen />;
    case 'close-session':
      return <CloseSessionScreen />;
    case 'office':
      return <OfficeScreen />;
  }
}
