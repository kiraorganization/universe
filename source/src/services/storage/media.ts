import { useEffect, useState } from 'react';
import workerSource from './image-worker.js?raw';
import { db, newId } from '../../database/db';
import type { MediaFile, MediaKind, PanelRect } from '../../types';

/* --------------------------------- worker --------------------------------- */

interface Pending {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
}
let workerInstance: Worker | null = null;
let workerFailed = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerInstance) return workerInstance;
  if (workerFailed) return null;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    workerFailed = true;
    return null;
  }
  try {
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = (ev: MessageEvent) => {
      const data = ev.data as { id: number; ok: boolean; error?: string };
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(new Error(data.error || 'worker error'));
    };
    w.onerror = () => {
      workerFailed = true;
      for (const [, entry] of pending) entry.reject(new Error('worker crashed'));
      pending.clear();
    };
    workerInstance = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

function callWorker<T>(msg: Record<string, unknown>): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('no-worker'));
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, ...msg });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('worker timeout'));
      }
    }, 20000);
  });
}

/* ------------------------------- primitives -------------------------------- */

/** Blob bytes, with a FileReader fallback for engines whose Blob lacks arrayBuffer(). */
export async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof (blob as any).arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('blob-read-failed'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blobToArrayBuffer(blob);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) {
    h1 = (h1 ^ bytes[i]) * 0x01000193;
    h2 = (h2 + bytes[i] * (i + 1)) >>> 0;
  }
  return `fnv-${(h1 >>> 0).toString(16)}-${h2.toString(16)}-${bytes.length}`;
}

function imageSizeFromUrl(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('decode-failed'));
    img.src = url;
  });
}

export interface InspectResult {
  ok: boolean;
  width: number;
  height: number;
  reason?: string;
}

export async function inspectImage(blob: Blob): Promise<InspectResult> {
  try {
    const res = await callWorker<InspectResult>({ type: 'inspect', blob });
    return { ok: true, width: res.width, height: res.height };
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const size = await imageSizeFromUrl(url);
      return { ok: true, width: size.width, height: size.height };
    } catch (err) {
      return { ok: false, width: 0, height: 0, reason: 'decode-failed' };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function makeThumb(blob: Blob, maxDim = 480): Promise<Blob | null> {
  try {
    const res = await callWorker<{ blob: Blob }>({ type: 'thumb', blob, maxDim });
    return res.blob ?? null;
  } catch {
    return thumbOnMainThread(blob, maxDim);
  }
}

async function thumbOnMainThread(blob: Blob, maxDim: number): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(blob);
  try {
    const { width, height } = await imageSizeFromUrl(url);
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/webp', 0.82));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface PanelDetection {
  panels: PanelRect[];
  reason: string;
  confidence: number;
  width: number;
  height: number;
}

export async function detectPanels(blob: Blob): Promise<PanelDetection> {
  try {
    const res = await callWorker<PanelDetection>({ type: 'panels', blob });
    const panels = (res.panels || []).map((p, i) => ({ ...p, id: newId('panel'), order: p.order ?? i }));
    return {
      panels,
      reason: res.reason || 'ok',
      confidence: res.confidence || 0,
      width: res.width,
      height: res.height,
    };
  } catch (err) {
    return { panels: [], reason: 'unavailable', confidence: 0, width: 0, height: 0 };
  }
}

/* --------------------------------- storage -------------------------------- */

export async function saveMedia(
  blob: Blob,
  kind: MediaKind,
  name: string,
  width: number,
  height: number,
): Promise<MediaFile> {
  const row: MediaFile = {
    id: newId('media'),
    kind,
    blob,
    mimeType: blob.type || 'application/octet-stream',
    name,
    width,
    height,
    byteSize: blob.size,
    createdAt: Date.now(),
  };
  await db.media_files.put(row);
  return row;
}

/* ------------------------------ object URLs ------------------------------- */

interface UrlEntry {
  url: string;
  refs: number;
}
const urlCache = new Map<string, UrlEntry>();
const missingIds = new Set<string>();

async function acquireUrl(mediaId: string): Promise<string | null> {
  const cached = urlCache.get(mediaId);
  if (cached) {
    cached.refs++;
    return cached.url;
  }
  if (missingIds.has(mediaId)) return null;
  const media = await db.media_files.get(mediaId);
  if (!media) {
    missingIds.add(mediaId);
    return null;
  }
  const url = URL.createObjectURL(media.blob);
  urlCache.set(mediaId, { url, refs: 1 });
  return url;
}

function releaseUrl(mediaId: string): void {
  const entry = urlCache.get(mediaId);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    URL.revokeObjectURL(entry.url);
    urlCache.delete(mediaId);
  }
}

export function useMediaUrl(mediaId?: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let acquired = false;
    if (!mediaId) {
      setUrl(null);
      return;
    }
    acquireUrl(mediaId).then((u) => {
      if (!alive) {
        if (u) releaseUrl(mediaId);
        return;
      }
      acquired = !!u;
      setUrl(u);
    });
    return () => {
      alive = false;
      if (acquired) releaseUrl(mediaId);
    };
  }, [mediaId]);
  return url;
}

export function releaseAllMediaUrls(): void {
  for (const [, entry] of urlCache) URL.revokeObjectURL(entry.url);
  urlCache.clear();
  missingIds.clear();
}
