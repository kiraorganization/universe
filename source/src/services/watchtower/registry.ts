import type { SourceAdapter } from './types';

/**
 * Adapter registry. Adapters are added by the Watchtower module itself; this file
 * only owns the lookup so no adapter logic lives in the core engine.
 */
const adapters = new Map<string, SourceAdapter>();

export function registerAdapter(adapter: SourceAdapter): void {
  if (!adapter?.id) throw new Error('adapter needs an id');
  if (adapters.has(adapter.id)) throw new Error(`adapter ${adapter.id} already registered`);
  adapters.set(adapter.id, adapter);
}

export function getAdapter(id: string): SourceAdapter | undefined {
  return adapters.get(id);
}

export function listAdapters(): SourceAdapter[] {
  return [...adapters.values()];
}

/** Test helper: keeps the registry clean between tests. */
export function clearAdapters(): void {
  adapters.clear();
}

/** Deterministic dedupe key: the source identity plus its stable item id (§ dedupe rules). */
export function dedupeKeyFor(trackedWorkId: string, externalId: string): string {
  return `${trackedWorkId}::${externalId}`;
}
