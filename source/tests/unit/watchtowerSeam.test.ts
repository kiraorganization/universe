import { describe, expect, it, beforeEach } from 'vitest';
import {
  DEFAULT_WATCHTOWER_CONFIG,
  WATCHTOWER_MODULE_READY,
  clearAdapters,
  dedupeKeyFor,
  listAdapters,
  registerAdapter,
  type SourceAdapter,
} from '../../src/services/watchtower';
import { db } from '../../src/database/db';

const adapter: SourceAdapter = {
  id: 'test-feed',
  name: 'Test feed',
  capabilities: { feed: true, api: false, linkOnly: false },
  licenceNote: 'test only',
  works: ['manga'],
  listItems: async () => [],
};

describe('watchtower seam', () => {
  beforeEach(() => clearAdapters());

  it('is present and enabled for phase 1', () => {
    expect(WATCHTOWER_MODULE_READY).toBe(true);
  });

  it('registers adapters once and rejects duplicates', () => {
    registerAdapter(adapter);
    expect(listAdapters().map((a) => a.id)).toEqual(['test-feed']);
    expect(() => registerAdapter(adapter)).toThrow();
  });

  it('builds a deterministic dedupe key from the source id, not the chapter number', () => {
    expect(dedupeKeyFor('tracked-1', 'ch-abc')).toBe('tracked-1::ch-abc');
    expect(dedupeKeyFor('tracked-1', 'ch-abc')).not.toBe(dedupeKeyFor('tracked-1', 'ch-abd'));
  });

  it('exposes the tables the module will use', () => {
    expect(db.tracked_works).toBeDefined();
    expect(db.detected_updates).toBeDefined();
    expect(db.monitoring_logs).toBeDefined();
    expect(db.notifications).toBeDefined();
  });

  it('rejects a duplicate detected update through the unique dedupe index', async () => {
    const base = {
      trackedWorkId: 'tw1',
      sourceId: 's1',
      externalId: 'ch1',
      dedupeKey: 'tw1::ch1',
      label: 'Chapter 1',
      detectedAt: Date.now(),
      status: 'new' as const,
    };
    await db.detected_updates.put({ id: 'u1', ...base });
    await expect(db.detected_updates.put({ id: 'u2', ...base })).rejects.toBeTruthy();
    await db.detected_updates.clear();
  });

  it('ships a config with bounded runs', () => {
    expect(DEFAULT_WATCHTOWER_CONFIG.maxItemsPerRun).toBeGreaterThan(0);
    expect(DEFAULT_WATCHTOWER_CONFIG.requestTimeoutMs).toBeGreaterThan(0);
  });
});
