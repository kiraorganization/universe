import { db } from '../../database/db';
import type { SourceRecord } from './types';
import { mangadexAdapter } from './adapters/mangadex';
import { anilistAdapter } from './adapters/anilist';
import { jikanAdapter } from './adapters/jikan';
import { listAdapters, registerAdapter } from './registry';

export const BUILTIN_ADAPTERS = [mangadexAdapter, anilistAdapter, jikanAdapter];

let booted = false;

/**
 * Registers the built-in adapters and records their sources once. Sources are data,
 * so a source can be disabled without touching code, and a failing one is isolated.
 */
export async function ensureSources(): Promise<SourceRecord[]> {
  if (!booted) {
    for (const adapter of BUILTIN_ADAPTERS) {
      try {
        registerAdapter(adapter);
      } catch {
        // already registered
      }
    }
    booted = true;
  }

  const existing = await db.sources.toArray();
  const byAdapter = new Map(existing.map((row) => [row.adapterId, row]));
  const now = Date.now();
  const rows: SourceRecord[] = [];

  for (const adapter of BUILTIN_ADAPTERS) {
    const current = byAdapter.get(adapter.id);
    if (current) {
      rows.push(current);
      continue;
    }
    // A source only starts switched on once it has answered a real request from a
    // browser. Jikan failed that check, so it stays recorded but switched off.
    const verified = adapter.id !== 'jikan';
    const row: SourceRecord = {
      id: `src_${adapter.id}`,
      name: adapter.name,
      adapterId: adapter.id,
      kind: 'monitor',
      licenceNote: verified
        ? adapter.licenceNote
        : `${adapter.licenceNote} — لم يتم التحقق من الوصول من المتصفح بعد، فالمصدر موقوف مؤقتًا.`,
      enabled: verified,
      createdAt: now,
      updatedAt: now,
    };
    await db.sources.put(row);
    rows.push(row);
  }
  return rows;
}

export function adapterFor(sourceId: string) {
  const adapterId = sourceId.replace(/^src_/, '');
  return listAdapters().find((adapter) => adapter.id === adapterId);
}
