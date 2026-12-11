import { Component, type ReactNode } from 'react';
import { useT } from '../i18n/index.ts';
import { Icon } from './Icon.tsx';
import { Alert, Button } from './kit.tsx';

function Crashed({ detail }: { detail: string }) {
  const t = useT();
  return (
    <div className="flex h-full items-center justify-center p-4" data-testid="crashed">
      <div className="w-full max-w-md space-y-4">
        <Alert>
          <p className="text-base font-bold">{t('crash.title')}</p>
          <p className="mt-1">{t('crash.body')}</p>
          <p className="mt-2 break-words font-mono text-xs opacity-70">{detail}</p>
        </Alert>
        <Button variant="primary" size="lg" className="w-full" onClick={() => location.reload()}>
          <Icon name="rotate-left" /> {t('crash.reload')}
        </Button>
      </div>
    </div>
  );
}

/** Without it, one error while drawing a screen empties the whole window: React removes everything. */
export class CrashGuard extends Component<{ children: ReactNode }, { detail: string | null }> {
  override state: { detail: string | null } = { detail: null };

  static getDerivedStateFromError(err: unknown) {
    return { detail: err instanceof Error ? err.message : String(err) };
  }

  override render() {
    return this.state.detail === null ? this.props.children : <Crashed detail={this.state.detail} />;
  }
}
