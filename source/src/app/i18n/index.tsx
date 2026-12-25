import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSetting, setSetting } from '../../database/db';
import type { Lang } from '../../types';
import { dictionaries } from './dict';

interface I18nValue {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  t: (key: string, vars?: Record<string, string | number>) => string;
  setLang: (lang: Lang) => void;
  ready: boolean;
}

const I18nContext = createContext<I18nValue | null>(null);
export const LANG_KEY = 'app.lang';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('ar');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    getSetting<Lang>(LANG_KEY, 'ar')
      .then((stored) => {
        if (!alive) return;
        setLangState(stored === 'en' ? 'en' : 'ar');
      })
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  const dir: 'rtl' | 'ltr' = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    const html = document.documentElement;
    html.lang = lang;
    html.dir = dir;
    document.body.dir = dir;
    document.body.classList.toggle('font-arabic', lang === 'ar');
  }, [lang, dir]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    void setSetting(LANG_KEY, next);
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const table = dictionaries[lang] ?? dictionaries.ar;
      let out = table[key] ?? dictionaries.ar[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
      }
      return out;
    },
    [lang],
  );

  const value = useMemo(() => ({ lang, dir, t, setLang, ready }), [lang, dir, t, setLang, ready]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}

/** Formats numbers, dates and byte sizes in the active language without a date library. */
export function useFormat() {
  const { lang } = useI18n();
  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  return useMemo(
    () => ({
      number: (n: number) => new Intl.NumberFormat(locale).format(n),
      date: (ts: number) =>
        new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(ts),
      bytes: (n: number) => {
        if (!n) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
        return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
      },
    }),
    [locale],
  );
}
