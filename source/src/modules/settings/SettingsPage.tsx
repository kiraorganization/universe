import { useEffect, useRef, useState } from 'react';
import { Cloud, Database, Download, HardDrive, Languages, Lock, Palette, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../app/i18n';
import { useAppSettings } from '../../app/providers/AppProviders';
import { Button } from '../../components/ui/Button';
import { Card, SectionCard } from '../../components/ui/Card';
import { Field, Select, Slider, Switch } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Badge } from '../../components/ui/Badge';
import { useToast } from '../../components/ui/Toast';
import { db, getSetting, setSetting } from '../../database/db';
import { LANGUAGE_KEY, type LibraryLanguage } from '../../services/discovery/language';
import { createBackup, downloadBlob, restoreBackup, validateBackup, type ValidationResult } from '../../services/backup/backupService';
import { releaseAllMediaUrls } from '../../services/storage/media';
import { swReady } from '../../services/storage/registerSw';
import { APP_VERSION, BUILD_TAG } from '../../app/configuration/appConfig';
import { BUILD_ID } from '../../app/version';
import { READER_MODES, type ReaderMode } from '../../types';
import { checkHosting, enableHosting, formatBytes, getHostingConfig, hostingIndex, saveHostingConfig, type HostingConfig } from '../../services/hosting/sync';

export function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme, reduceMotion, setReduceMotion, readerSettings, updateReaderSettings } = useAppSettings();
  const { push } = useToast();
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [includeImages, setIncludeImages] = useState(false);
  const [autoTranslated, setAutoTranslated] = useState(false);
  const [dataSaver, setDataSaver] = useState(false);
  const [libraryLanguage, setLibraryLanguage] = useState<LibraryLanguage>('both');
  const [offlineReady, setOfflineReady] = useState<boolean | null>(null);
  const [restorePreview, setRestorePreview] = useState<ValidationResult | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const [hosting, setHosting] = useState<HostingConfig | null>(null);
  const [hostingCheck, setHostingCheck] = useState<string | null>(null);
  const [hostingQuota, setHostingQuota] = useState<{ usedBytes: number; limitBytes: number } | null>(null);

  useEffect(() => {
    void getSetting<LibraryLanguage>(LANGUAGE_KEY, 'both')
      .then((value) => setLibraryLanguage(value ?? 'both'))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void getSetting<boolean>('reader.dataSaver', false)
      .then((value) => setDataSaver(value === true))
      .catch(() => undefined);
    void getSetting<boolean>('sources.autoTranslated', false)
      .then((value) => setAutoTranslated(value === true))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void getHostingConfig().then(setHosting);
    void hostingIndex().then((result) => ('quota' in result ? setHostingQuota(result.quota) : setHostingQuota(null)));
  }, []);

  useEffect(() => {
    navigator.storage?.estimate?.().then((est) => setUsage({ used: est.usage ?? 0, quota: est.quota ?? 0 }));
    swReady().then(setOfflineReady).catch(() => setOfflineReady(false));
  }, []);

  const fmtBytes = (n: number) => {
    if (!n) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  };

  async function exportBackup() {
    setBusy('backup');
    try {
      const { blob, filename, counts } = await createBackup(includeImages);
      downloadBlob(blob, filename);
      push(`${t('settings.backupDone')} · ${counts.works} ${t('home.statWorks')} · ${fmtBytes(blob.size)}`, 'success');
    } catch (err) {
      push(t('toast.error'), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function pickRestore(file: File) {
    const text = await file.text();
    const result = await validateBackup(text);
    if (!result.ok) {
      push(t('settings.restoreInvalid'), 'error');
      setRestorePreview({ ok: false, reason: result.reason });
      return;
    }
    setRestorePreview(result);
  }

  async function applyRestore() {
    if (!restorePreview?.ok || !restorePreview.data) return;
    setBusy('restore');
    try {
      const res = await restoreBackup(restorePreview.data);
      setRestorePreview(null);
      push(`${t('settings.restoreDone')} · ${res.works}`, 'success');
    } catch (err) {
      push(t('toast.error'), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function clearThumbs() {
    const thumbs = await db.media_files.filter((m) => m.kind === 'thumb').toArray();
    await db.media_files.bulkDelete(thumbs.map((m) => m.id));
    releaseAllMediaUrls();
    push(t('toast.deleted'), 'success');
  }

  async function clearAll() {
    await db.delete();
    await db.open();
    await setSetting('app.lang', lang);
    setConfirmClear(false);
    releaseAllMediaUrls();
    window.location.reload();
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t('settings.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('settings.subtitle')}</p>
      </header>

      <SectionCard title={<span className="flex items-center gap-2"><Languages size={15} />{t('settings.language')}</span>}>
        <div className="grid grid-cols-2 gap-2">
          {(['ar', 'en'] as const).map((code) => (
            <Button
              key={code}
              size="sm"
              variant={lang === code ? 'primary' : 'secondary'}
              onClick={() => setLang(code)}
              className="w-full"
              data-testid={`lang-${code}`}
            >
              {t(`settings.language.${code}`)}
            </Button>
          ))}
        </div>
      </SectionCard>

      <SectionCard title={<span className="flex items-center gap-2"><Palette size={15} />{t('settings.appearance')}</span>}>
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-ink">{t('settings.theme')}</span>
            <div className="w-40 shrink-0">
              <Select value={theme} onChange={(e) => setTheme(e.target.value as 'dark' | 'oled')}>
                <option value="dark">{t('settings.appearance.dark')}</option>
                <option value="oled">{t('settings.appearance.oled')}</option>
              </Select>
            </div>
          </div>
          <Switch
            id="reduce-motion"
            checked={reduceMotion}
            onChange={setReduceMotion}
            label={t('settings.reduceMotion')}
            hint={t('settings.reduceMotionHint')}
          />
        </div>
      </SectionCard>

      <SectionCard title={t('settings.reading')} description={t('settings.readingHint')}>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-ink">{t('settings.defaultMode')}</span>
            <div className="w-40 shrink-0">
              <Select
                value={readerSettings.mode}
                onChange={(e) => updateReaderSettings({ mode: e.target.value as ReaderMode })}
                data-testid="default-mode"
              >
                {READER_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`reader.mode.${mode}`)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <Slider
            label={t('settings.gap')}
            min={0}
            max={32}
            value={readerSettings.gap}
            onChange={(gap) => updateReaderSettings({ gap })}
            format={(v) => `${v}px`}
          />
          <Slider
            label={t('settings.fitScale')}
            min={40}
            max={100}
            value={Math.round(readerSettings.fitScale * 100)}
            onChange={(v) => updateReaderSettings({ fitScale: v / 100 })}
            format={(v) => `${v}%`}
          />
          <div>
            <Switch
              id="auto-panels"
              checked={readerSettings.autoDetectPanels}
              onChange={(autoDetectPanels) => updateReaderSettings({ autoDetectPanels })}
              label={t('settings.autoPanels')}
            />
            <Switch
              id="hide-toolbar"
              checked={readerSettings.hideToolbar}
              onChange={(hideToolbar) => updateReaderSettings({ hideToolbar })}
              label={t('settings.hideToolbar')}
            />
            <div className="max-w-xs">
              <Select
                value={libraryLanguage}
                onChange={(event) => {
                  const value = event.target.value as LibraryLanguage;
                  setLibraryLanguage(value);
                  void setSetting(LANGUAGE_KEY, value);
                }}
                data-testid="setting-language"
              >
                <option value="both">{t('lang.both')}</option>
                <option value="ar">{t('lang.ar')}</option>
                <option value="en">{t('lang.en')}</option>
              </Select>
            </div>
            <Switch
              id="auto-translated"
              checked={autoTranslated}
              onChange={(value) => {
                setAutoTranslated(value);
                void setSetting('sources.autoTranslated', value);
              }}
              label={t('settings.autoTranslated')}
              data-testid="setting-auto-translated"
            />
            <div className="space-y-1">
              <Switch
                id="data-saver"
                checked={dataSaver}
                onChange={(value) => {
                  setDataSaver(value);
                  void setSetting('reader.dataSaver', value);
                }}
                label={t('settings.dataSaver')}
                data-testid="setting-data-saver"
              />
              <p className="text-[11px] leading-5 text-muted">{t('settings.dataSaverHint')}</p>
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title={<span className="flex items-center gap-2"><Database size={15} />{t('settings.backup')}</span>}
        description={t('settings.backupHint')}
      >
        <div className="space-y-3">
          <Switch
            id="include-images"
            checked={includeImages}
            onChange={setIncludeImages}
            label={t('settings.includeImages')}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Download size={15} />} onClick={exportBackup} loading={busy === 'backup'} data-testid="backup-export">
              {t('settings.exportBackup')}
            </Button>
            <Button variant="secondary" icon={<Upload size={15} />} onClick={() => restoreRef.current?.click()}>
              {t('settings.restoreBackup')}
            </Button>
            <input
              ref={restoreRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              data-testid="backup-restore-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void pickRestore(f);
                e.target.value = '';
              }}
            />
          </div>
          {restorePreview && !restorePreview.ok ? (
            <p className="text-xs text-danger">{t('settings.restoreInvalid')} ({restorePreview.reason})</p>
          ) : null}
        </div>
      </SectionCard>

      <SectionCard
        title={<span className="flex items-center gap-2"><HardDrive size={15} />{t('settings.storage')}</span>}
        description={t('settings.storageHint')}
      >
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-bg/40 px-3 py-2">
              <div className="text-[11px] text-muted">{t('settings.used')}</div>
              <div className="text-sm text-ink">{usage ? fmtBytes(usage.used) : '—'}</div>
            </div>
            <div className="rounded-xl border border-line bg-bg/40 px-3 py-2">
              <div className="text-[11px] text-muted">{t('settings.quota')}</div>
              <div className="text-sm text-ink">{usage ? fmtBytes(usage.quota) : '—'}</div>
            </div>
          </div>
          <Button variant="secondary" icon={<Trash2 size={14} />} onClick={clearThumbs}>
            {t('settings.clearImages')}
          </Button>
        </div>
      </SectionCard>

      <SectionCard
        title={<span className="flex items-center gap-2"><ShieldCheck size={15} />{t('settings.privacy')}</span>}
      >
        <p className="flex items-start gap-2 text-[13px] leading-6 text-muted">
          <Lock size={15} className="mt-1 shrink-0 text-primaryLight" />
          {t('settings.privacyText')}
        </p>
        <div className="mt-3">
          {offlineReady === null ? null : offlineReady ? (
            <Badge tone="ok">{t('settings.offlineReady')}</Badge>
          ) : (
            <Badge tone="warn">{t('settings.offlineNotReady')}</Badge>
          )}
        </div>
      </SectionCard>

      <SectionCard title={t('settings.data')} description={t('settings.deleteDemoHint')}>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => setConfirmClear(true)}>
            {t('settings.clearAll')}
          </Button>
        </div>
      </SectionCard>

      <p className="px-1 text-[11px] text-muted/70">
        {t('settings.version')} {APP_VERSION} · {BUILD_TAG} · {BUILD_ID}
      </p>

      <Modal
        open={!!restorePreview?.ok}
        onClose={() => setRestorePreview(null)}
        title={t('settings.restoreBackup')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRestorePreview(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={applyRestore} loading={busy === 'restore'} data-testid="backup-restore-apply">
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-muted">
          <p>{t('settings.restoreConfirm')}</p>
          {restorePreview?.summary ? (
            <ul className="space-y-1 rounded-xl border border-line bg-bg/40 p-3 text-xs">
              <li>
                {t('home.statWorks')}: {restorePreview.summary.works}
              </li>
              <li>
                {t('home.statChapters')}: {restorePreview.summary.chapters}
              </li>
              <li>
                {t('home.statPages')}: {restorePreview.summary.pages}
              </li>
              <li>images: {restorePreview.summary.images}</li>
            </ul>
          ) : null}
        </div>
      </Modal>


        <SectionCard title={t('hosting.title')} action={<Cloud size={15} className="text-primaryLight" />}>
          <p className="mb-3 text-[11px] leading-5 text-muted">{t('hosting.note')}</p>
          {hosting ? (
            <div className="space-y-3" data-testid="hosting-section">
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={t('hosting.code')} hint={t('hosting.codeHint')}>
                  <input
                    className="h-9 w-full rounded-lg border border-line bg-card px-3 text-[13px] text-ink"
                    value={hosting.activationCode ?? ''}
                    placeholder="XXXX-XXXX-XXXX-XXXX"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setHosting({ ...hosting, activationCode: e.target.value })}
                    data-testid="hosting-code"
                  />
                </Field>
                <Field label={t('hosting.url')}>
                  <input
                    className="h-9 w-full rounded-lg border border-line bg-card px-3 text-[13px] text-ink"
                    value={hosting.baseUrl}
                    placeholder="https://kira-universe.<account>.workers.dev"
                    onChange={(e) => setHosting({ ...hosting, baseUrl: e.target.value })}
                    data-testid="hosting-url"
                  />
                </Field>
                <Field label={t('hosting.token')}>
                  <input
                    className="h-9 w-full rounded-lg border border-line bg-card px-3 text-[13px] text-ink"
                    value={hosting.token}
                    type="password"
                    onChange={(e) => setHosting({ ...hosting, token: e.target.value })}
                    data-testid="hosting-token"
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={hosting.enabled ? 'primary' : 'secondary'}
                  onClick={async () => {
                    setHostingCheck(null);
                    if (hosting.enabled) {
                      const saved = await saveHostingConfig({ enabled: false });
                      setHosting(saved);
                      push(t('hosting.off'), 'success');
                      return;
                    }
                    const result = await enableHosting();
                    setHosting(await getHostingConfig());
                    if (result.ok) {
                      push(t('hosting.ok'), 'success');
                      const index = await hostingIndex();
                      setHostingQuota('quota' in index ? index.quota : null);
                    } else {
                      const message =
                        result.error === 'bad-code'
                          ? t('hosting.badCode')
                          : result.error === 'code-required'
                            ? t('hosting.codeRequired')
                            : result.error === 'already-claimed'
                              ? t('hosting.alreadyClaimed')
                              : (result.error ?? t('hosting.failed'));
                      setHostingCheck(message);
                      push(message, 'error');
                    }
                  }}
                  data-testid="hosting-toggle"
                >
                  {hosting.enabled ? t('hosting.on') : t('hosting.enable')}
                </Button>
                <span className="text-[11px] text-muted">{t('hosting.localAlways')}</span>
              </div>
              {hostingQuota ? (
                <div className="text-[11px] text-muted" data-testid="hosting-quota">
                  {t('hosting.quota')}: {formatBytes(hostingQuota.usedBytes)} / {formatBytes(hostingQuota.limitBytes)}
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.min(100, (hostingQuota.usedBytes / Math.max(1, hostingQuota.limitBytes)) * 100)}%` }}
                    />
                  </div>
                </div>
              ) : null}
              {hosting.lastError || hostingCheck ? (
                <p className="text-[11px] text-danger" data-testid="hosting-error">
                  {hosting.lastError ?? hostingCheck}
                </p>
              ) : null}
            </div>
          ) : null}
        </SectionCard>

      <Modal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title={t('settings.clearAll')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={clearAll}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted">{t('settings.clearAllConfirm')}</p>
      </Modal>
    </div>
  );
}
