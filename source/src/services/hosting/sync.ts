import { db } from '../../database/db';
import type { Work } from '../../types';

/**
 * Optional hosted copy of a work. Local storage is always the source of truth and
 * always works; this only mirrors one work at a time to the user's own worker.
 * Every failure is reported to the caller — nothing fails silently.
 */

export const HOSTING_KEY = 'hosting.config';
export const HOSTING_ERROR_KEY = 'hosting.lastError';

export interface HostingConfig {
  enabled: boolean;
  baseUrl: string;
  token: string;
  activationCode?: string;
  lastCheckedAt?: number;
  lastError?: string;
}

export const HOSTING_BASE_URL = 'https://kira-universe-sync.pages.dev';
export const DEFAULT_HOSTING: HostingConfig = { enabled: false, baseUrl: HOSTING_BASE_URL, token: '' };

/**
 * First-time setup with no manual steps: the worker hands out its token once,
 * to the first client that asks. The token then lives only in this device's
 * IndexedDB — nothing secret ships in the public bundle.
 */
export async function claimHosting(
  baseUrl = HOSTING_BASE_URL,
  activationCode = '',
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!activationCode.trim()) return { ok: false, error: 'code-required' };
  try {
    const response = await fetch(`${normaliseBase(baseUrl)}/api/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: activationCode.trim() }),
    });
    if (response.status === 401) return { ok: false, error: 'bad-code' };
    if (response.status === 403) return { ok: false, error: 'already-claimed' };
    if (response.status === 503) return { ok: false, error: 'not-configured' };
    if (!response.ok) return { ok: false, error: `http-${response.status}` };
    const body = (await response.json()) as { token?: string };
    if (!body.token) return { ok: false, error: 'no-token' };
    await saveHostingConfig({ baseUrl, token: body.token });
    return { ok: true, token: body.token };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Turns hosting on, claiming a token on first use. */
export async function enableHosting(): Promise<{ ok: boolean; error?: string }> {
  const config = await getHostingConfig();
  if (!config.token) {
    const claim = await claimHosting(config.baseUrl || HOSTING_BASE_URL, config.activationCode ?? '');
    if (!claim.ok) return { ok: false, error: claim.error };
  }
  const saved = await saveHostingConfig({ enabled: true });
  const check = await checkHosting(saved);
  return check.ok ? { ok: true } : { ok: false, error: check.error };
}

export interface Quota {
  usedBytes: number;
  limitBytes: number;
}

export async function getHostingConfig(): Promise<HostingConfig> {
  const row = await db.app_settings.get(HOSTING_KEY);
  return { ...DEFAULT_HOSTING, ...((row?.value as Partial<HostingConfig>) ?? {}) };
}

export async function saveHostingConfig(patch: Partial<HostingConfig>): Promise<HostingConfig> {
  const next = { ...(await getHostingConfig()), ...patch };
  await db.app_settings.put({ key: HOSTING_KEY, value: next });
  return next;
}

async function recordError(message: string | undefined) {
  await db.app_settings.put({ key: HOSTING_ERROR_KEY, value: { message: message ?? '', at: Date.now() } });
}

function normaliseBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

async function call<T>(config: HostingConfig, path: string, init: RequestInit = {}): Promise<T> {
  const base = normaliseBase(config.baseUrl);
  if (!base) throw new Error('missing-url');
  if (!config.token) throw new Error('missing-token');
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${config.token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (response.status === 401) throw new Error('unauthorised');
  if (response.status === 507) {
    const body = (await response.json().catch(() => ({}))) as { usedBytes?: number; limitBytes?: number };
    throw new Error(`quota-exceeded:${body.usedBytes ?? 0}/${body.limitBytes ?? 0}`);
  }
  if (!response.ok) throw new Error(`http-${response.status}`);
  return (await response.json()) as T;
}

export async function checkHosting(config: HostingConfig): Promise<{ ok: boolean; quota?: Quota; error?: string }> {
  try {
    const result = await call<{ items: unknown[]; quota: Quota }>(config, '/api/index');
    await recordError(undefined);
    await saveHostingConfig({ lastCheckedAt: Date.now(), lastError: undefined });
    return { ok: true, quota: result.quota };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordError(message);
    await saveHostingConfig({ lastError: message });
    return { ok: false, error: message };
  }
}

export interface PublishResult {
  ok: boolean;
  bytes?: number;
  quota?: Quota;
  skipped?: string[];
  error?: string;
}

const TEXT_LIMIT = 400_000; // a chapter of text this large is not a book page
const IMAGE_LIMIT = 900_000; // keep each mirrored image under ~1 MB (KV value limits)

async function blobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('blob-read-failed'));
    reader.readAsText(blob);
  });
}

async function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('blob-read-failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = '';
  const view = new Uint8Array(bytes);
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Builds the payload for one work: metadata, chapters and their readable content. */
export async function buildWorkPayload(work: Work): Promise<{ payload: unknown; skipped: string[] }> {
  const chapters = (await db.chapters.where('workId').equals(work.id).toArray()).sort((a, b) => a.index - b.index);
  const skipped: string[] = [];
  const out = [];

  for (const chapter of chapters) {
    const pages = (await db.pages.where('chapterId').equals(chapter.id).toArray()).sort((a, b) => a.index - b.index);
    const items = [];
    for (const page of pages) {
      const media = await db.media_files.get(page.mediaId);
      if (!media) continue;
      const isText = media.mimeType.startsWith('text/');
      if (isText) {
        const text = await blobText(media.blob);
        if (text.length > TEXT_LIMIT) {
          skipped.push(`${chapter.title}: نص أكبر من الحد`);
          continue;
        }
        items.push({ index: page.index, kind: 'text', mime: media.mimeType, content: text });
      } else if (media.mimeType.startsWith('image/')) {
        if (media.byteSize > IMAGE_LIMIT) {
          skipped.push(`${chapter.title}: صورة أكبر من الحد`);
          continue;
        }
        items.push({ index: page.index, kind: 'image', mime: media.mimeType, base64: toBase64(await blobBytes(media.blob)) });
      } else {
        skipped.push(`${chapter.title}: نوع غير مدعوم (${media.mimeType})`);
      }
    }
    out.push({ index: chapter.index, title: chapter.title, number: chapter.number, items });
  }

  return {
    payload: { work, chapters: out, exportedAt: Date.now(), app: 'kira-universe' },
    skipped,
  };
}

/** Mirrors one work to the user's worker. Local data is never changed by this. */
export async function publishWork(workId: string): Promise<PublishResult> {
  const config = await getHostingConfig();
  if (!config.enabled) return { ok: false, error: 'hosting-disabled' };
  const work = await db.works.get(workId);
  if (!work) return { ok: false, error: 'work-not-found' };

  try {
    const { payload, skipped } = await buildWorkPayload(work);
    const body = JSON.stringify(payload);
    const result = await call<{ ok: boolean; quota: Quota }>(config, `/api/item/${encodeURIComponent(work.id)}`, {
      method: 'PUT',
      body,
    });
    await recordError(undefined);
    await saveHostingConfig({ lastError: undefined });
    return { ok: true, bytes: new TextEncoder().encode(body).length, quota: result.quota, skipped };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordError(message);
    await saveHostingConfig({ lastError: message });
    return { ok: false, error: message };
  }
}

export async function unpublishWork(workId: string): Promise<PublishResult> {
  const config = await getHostingConfig();
  try {
    const result = await call<{ quota: Quota }>(config, `/api/item/${encodeURIComponent(workId)}`, { method: 'DELETE' });
    return { ok: true, quota: result.quota };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordError(message);
    return { ok: false, error: message };
  }
}

export async function hostingIndex(): Promise<{ items: Array<{ id: string; title: string; bytes: number; updatedAt: number }>; quota: Quota } | { error: string }> {
  const config = await getHostingConfig();
  try {
    return await call(config, '/api/index');
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
