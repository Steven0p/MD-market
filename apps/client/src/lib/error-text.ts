import { codedMessage } from '../i18n/errors.ts';
import { translate, useLang } from '../i18n/index.ts';
import { ApiError, NetworkError } from './api.ts';

/** What to show a person when a call or a local operation failed, in the language of the screen. */
export function errorText(err: unknown): string {
  const lang = useLang.getState().lang;
  if (err instanceof NetworkError) return translate(lang, 'common.offlineAction');
  if (err instanceof ApiError && err.code === 'FORBIDDEN') return translate(lang, 'office.forbidden');
  if (err instanceof Error) {
    const { code, details } = err as { code?: unknown; details?: unknown };
    return codedMessage(lang, { message: err.message, details, ...(typeof code === 'string' && { code }) });
  }
  return String(err);
}
