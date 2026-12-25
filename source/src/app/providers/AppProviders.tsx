import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { I18nProvider, useI18n } from '../i18n';
import { ToastProvider, useToast } from '../../components/ui/Toast';
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../../types';
import { READER_SETTINGS_KEY, getSetting, setSetting } from '../../database/db';

type Theme = 'dark' | 'oled';

interface SettingsValue {
  theme: Theme;
  setTheme: (t: Theme) => void;
  reduceMotion: boolean;
  setReduceMotion: (v: boolean) => void;
  readerSettings: ReaderSettings;
  updateReaderSettings: (patch: Partial<ReaderSettings>) => void;
  online: boolean;
  ready: boolean;
}

const SettingsContext = createContext<SettingsValue | null>(null);

function SettingsProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('dark');
  const [reduceMotion, setReduceMotionState] = useState(false);
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [ready, setReady] = useState(false);
  const { push } = useToast();
  const { t } = useI18n();

  useEffect(() => {
    let alive = true;
    Promise.all([
      getSetting<Theme>('app.theme', 'dark'),
      getSetting<boolean>('app.reduceMotion', false),
      getSetting<ReaderSettings>(READER_SETTINGS_KEY, DEFAULT_READER_SETTINGS),
    ])
      .then(([t, rm, rs]) => {
        if (!alive) return;
        setThemeState(t === 'oled' ? 'oled' : 'dark');
        setReduceMotionState(!!rm);
        setReaderSettings({ ...DEFAULT_READER_SETTINGS, ...rs });
      })
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('theme-oled', theme === 'oled');
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  }, [theme, reduceMotion]);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      push(t('toast.online'), 'success');
    };
    const off = () => {
      setOnline(false);
      push(t('toast.offline'), 'info');
    };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [push, t]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    void setSetting('app.theme', next);
  }, []);

  const setReduceMotion = useCallback((next: boolean) => {
    setReduceMotionState(next);
    void setSetting('app.reduceMotion', next);
  }, []);

  const updateReaderSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setReaderSettings((prev) => {
      const next = { ...prev, ...patch };
      void setSetting(READER_SETTINGS_KEY, next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, reduceMotion, setReduceMotion, readerSettings, updateReaderSettings, online, ready }),
    [theme, setTheme, reduceMotion, setReduceMotion, readerSettings, updateReaderSettings, online, ready],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useAppSettings(): SettingsValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useAppSettings must be used inside AppProviders');
  return ctx;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <ToastProvider>
        <SettingsProvider>{children}</SettingsProvider>
      </ToastProvider>
    </I18nProvider>
  );
}
