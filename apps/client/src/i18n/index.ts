import { create } from 'zustand';
import { fr } from './fr.ts';
import { ht, type MessageKey } from './ht.ts';

export type Lang = 'ht' | 'fr';
const dictionaries: Record<Lang, Record<MessageKey, string>> = { ht, fr };
const STORAGE_KEY = 'mdmarket.lang';

function savedLang(): Lang | null {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'ht' || saved === 'fr') return saved;
  } catch {
    // localStorage unavailable (tests, private mode)
  }
  return null;
}

interface LangState {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** The store's language, until someone picks one on this device. */
  setDefaultLang: (lang: string) => void;
}

let picked = savedLang() !== null;

export const useLang = create<LangState>((set) => ({
  lang: savedLang() ?? 'ht',
  setLang: (lang) => {
    picked = true;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    set({ lang });
  },
  setDefaultLang: (lang) => {
    if ((lang === 'ht' || lang === 'fr') && !picked) set({ lang });
  },
}));

export type Vars = Record<string, string | number>;

export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  const template = dictionaries[lang][key] ?? ht[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

/** React hook: `const t = useT(); t('pos.pay')`. */
export function useT() {
  const lang = useLang((s) => s.lang);
  return (key: MessageKey, vars?: Vars) => translate(lang, key, vars);
}

export type { MessageKey };
