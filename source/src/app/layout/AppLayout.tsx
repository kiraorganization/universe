import { useEffect, useState, type ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '../../components/navigation/Sidebar';
import { BottomNav } from '../../components/navigation/BottomNav';
import { TopBar } from '../../components/navigation/TopBar';
import { ensureAnimeTrailers, ensureArabicTitles, ensureBootstrap, ensureNovelCovers, refreshLibrary } from '../../services/discovery/discover';
import { getSetting, setSetting } from '../../database/db';
import { LANGUAGE_KEY, type LibraryLanguage } from '../../services/discovery/language';
import { useI18n } from '../../app/i18n';
import { BUILD_ID, publishedBuild } from '../../app/version';

export function AppLayout({ children }: { children?: ReactNode }) {
  const [updating, setUpdating] = useState(false);
  // A copy that is older than the published build says so and offers one tap out
  // of it, because a phone can hold an old build for days without any sign.
  const [stale, setStale] = useState<string | null>(null);
  const { t } = useI18n();
  // undefined while the stored choice is being read, null when it was never made.
  const [lang, setLang] = useState<LibraryLanguage | null | undefined>(undefined);

  useEffect(() => {
    getSetting<LibraryLanguage | null>(LANGUAGE_KEY, null)
      .then((value) => setLang(value ?? null))
      .catch(() => setLang('both'));
  }, []);

  const choose = (value: LibraryLanguage) => {
    setLang(value);
    void setSetting(LANGUAGE_KEY, value);
  };

  // The service worker announces a new build; the bar is the only sign of it and
  // it goes away by itself once the new version has taken over.
  useEffect(() => {
    const onUpdate = (event: Event) => {
      const state = (event as CustomEvent<string>).detail;
      // A background check is not an update: the bar appears only when a new
      // build is actually installing.
      setUpdating(state === 'updating');
    };
    window.addEventListener('kira:update', onUpdate);
    return () => window.removeEventListener('kira:update', onUpdate);
  }, []);
  useEffect(() => {
    let alive = true;
    const check = () => {
      void publishedBuild().then((build) => {
        if (!alive || !build) return;
        if (build !== BUILD_ID) {
          setStale(build);
          // A phone that kept yesterday's copy must not stay on it: the page
          // reloads itself once when a newer build is published. Nobody is asked
          // to clear a cache by hand.
          try {
            const key = `kira:reloaded:${build}`;
            if (!sessionStorage.getItem(key)) {
              sessionStorage.setItem(key, '1');
              window.location.reload();
            }
          } catch {
            /* private mode: the notice below still tells them */
          }
        }
      });
    };
    check();
    const timer = window.setInterval(check, 5 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // First run: fill the library from the sources no matter which screen opened.
  useEffect(() => {
    // Nothing is fetched until the language is chosen: the sources depend on it.
    if (lang === undefined || lang === null) return;
    void ensureBootstrap()
      .then(() => refreshLibrary())
      .then(() => ensureArabicTitles())
      .then(() => ensureNovelCovers())
      .then(() => ensureAnimeTrailers())
      .catch(() => undefined);
  }, [lang]);

  if (lang === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-6" data-testid="language-gate">
        <div className="w-full max-w-sm rounded-xl2 border border-line bg-surface p-6 text-center">
          <h1 className="text-lg font-semibold text-ink">{t('lang.title')}</h1>
          <p className="mt-2 text-[12px] leading-6 text-muted">{t('lang.body')}</p>
          <div className="mt-5 grid gap-2">
            <button type="button" onClick={() => choose('ar')} data-testid="lang-ar" className="rounded-xl bg-primary px-4 py-2.5 text-sm text-white">
              {t('lang.ar')}
            </button>
            <button type="button" onClick={() => choose('en')} data-testid="lang-en" className="rounded-xl border border-line px-4 py-2.5 text-sm text-ink">
              {t('lang.en')}
            </button>
            <button type="button" onClick={() => choose('both')} data-testid="lang-both" className="rounded-xl border border-line px-4 py-2.5 text-sm text-ink">
              {t('lang.both')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full bg-bg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        {stale ? (
          <div
            className="flex items-center justify-center gap-2 bg-primary/20 px-3 py-2 text-center text-[11px] text-ink"
            data-testid="stale-bar"
          >
            <span>{t('update.stale').replace('{build}', BUILD_ID)}</span>
            <button
              type="button"
              data-testid="stale-refresh"
              onClick={() => {
                window.location.href = `${import.meta.env.BASE_URL}reset.html`;
              }}
              className="rounded-lg bg-primary px-2.5 py-1 text-[11px] text-white"
            >
              {t('update.refresh')}
            </button>
          </div>
        ) : updating ? (
          <div className="bg-primary/15 px-3 py-1.5 text-center text-[11px] text-primaryLight" data-testid="update-bar">
            {t('update.applying')}
          </div>
        ) : null}
        <TopBar />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:max-w-[110rem] lg:px-8 lg:pb-10 2xl:max-w-[130rem]">
          {children ?? <Outlet />}
        </main>
        <BottomNav />
      </div>
    </div>
  );
}
