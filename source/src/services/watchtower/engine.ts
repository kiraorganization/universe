import { db, newId } from '../../database/db';
import type { Chapter, Work } from '../../types';
import { DEFAULT_WATCHTOWER_CONFIG, type CheckInterval, type RemoteWork, type SourceRecord, type TrackedWork, type UpdateHandling, type WatchtowerConfig } from './types';
import { dedupeKeyFor, getAdapter } from './registry';
import { ensureSources } from './sources';

export const WATCHTOWER_CONFIG_KEY = 'watchtower.config';

export async function getConfig(): Promise<WatchtowerConfig> {
  const row = await db.app_settings.get(WATCHTOWER_CONFIG_KEY);
  return { ...DEFAULT_WATCHTOWER_CONFIG, ...((row?.value as Partial<WatchtowerConfig>) ?? {}) };
}

export async function saveConfig(patch: Partial<WatchtowerConfig>): Promise<WatchtowerConfig> {
  const next = { ...(await getConfig()), ...patch };
  await db.app_settings.put({ key: WATCHTOWER_CONFIG_KEY, value: next });
  return next;
}

function nextCheckFrom(interval: CheckInterval, from = Date.now()): number | undefined {
  return interval > 0 ? from + interval * 60_000 : undefined;
}

export interface CheckResult {
  trackedWorkId: string;
  title: string;
  found: number;
  added: number;
  error?: string;
}

async function log(
  runId: string,
  level: 'info' | 'warn' | 'error',
  message: string,
  extra: { trackedWorkId?: string; sourceId?: string; detail?: string } = {},
) {
  await db.monitoring_logs.put({
    id: newId('log'),
    runId,
    level,
    message,
    trackedWorkId: extra.trackedWorkId,
    sourceId: extra.sourceId,
    detail: extra.detail,
    createdAt: Date.now(),
  });
}

/** One tracked work, one adapter call, isolated from every other work. */
export async function checkTrackedWork(trackedWorkId: string, runId = newId('run')): Promise<CheckResult> {
  const tracked = await db.tracked_works.get(trackedWorkId);
  if (!tracked) return { trackedWorkId, title: trackedWorkId, found: 0, added: 0, error: 'not-found' };
  const config = await getConfig();
  const source = await db.sources.get(tracked.sourceId);
  const adapter = getAdapter(tracked.sourceId.replace(/^src_/, ''));

  if (!source || !source.enabled) {
    await log(runId, 'warn', 'source missing or disabled', { trackedWorkId, sourceId: tracked.sourceId });
    return { trackedWorkId, title: tracked.title, found: 0, added: 0, error: 'source-disabled' };
  }
  if (!adapter) {
    await log(runId, 'error', 'no adapter for this source', { trackedWorkId, sourceId: tracked.sourceId });
    return { trackedWorkId, title: tracked.title, found: 0, added: 0, error: 'no-adapter' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const items = await adapter.listItems(source, tracked, controller.signal);
    const bounded = items.slice(0, config.maxItemsPerRun);
    let added = 0;

    for (const item of bounded) {
      const dedupeKey = dedupeKeyFor(tracked.id, item.externalId);
      const exists = await db.detected_updates.where('dedupeKey').equals(dedupeKey).count();
      if (exists) continue;
      const updateId = newId('upd');
      await db.detected_updates.put({
        id: updateId,
        trackedWorkId: tracked.id,
        sourceId: tracked.sourceId,
        externalId: item.externalId,
        dedupeKey,
        label: item.label,
        number: item.number,
        url: item.url,
        publishedAt: item.publishedAt,
        detectedAt: Date.now(),
        status: 'new',
      });
      added++;
      if (tracked.handling === 'auto' && tracked.workId) {
        // The work's own setting says "add it to my library automatically".
        await publishDetectedUpdate(updateId);
      }
      if (config.notificationsEnabled) {
        await db.notifications.put({
          id: newId('ntf'),
          trackedWorkId: tracked.id,
          updateId,
          dedupeKey: `ntf::${dedupeKey}`,
          title: tracked.title,
          chapterLabel: item.label,
          sourceName: source.name,
          detectedAt: Date.now(),
          status: 'unread',
          createdAt: Date.now(),
        });
      }
    }

    const newest = bounded[0];
    await db.tracked_works.update(tracked.id, {
      lastCheckedAt: Date.now(),
      nextCheckAt: nextCheckFrom(tracked.interval),
      consecutiveFailures: 0,
      lastError: undefined,
      lastKnownItemId: newest?.externalId ?? tracked.lastKnownItemId,
      lastKnownItemLabel: newest?.label ?? tracked.lastKnownItemLabel,
      updatedAt: Date.now(),
    });
    await log(runId, 'info', `checked: ${items.length} items, ${added} new`, {
      trackedWorkId: tracked.id,
      sourceId: tracked.sourceId,
    });
    return { trackedWorkId: tracked.id, title: tracked.title, found: items.length, added };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.tracked_works.update(tracked.id, {
      lastCheckedAt: Date.now(),
      nextCheckAt: nextCheckFrom(tracked.interval),
      consecutiveFailures: tracked.consecutiveFailures + 1,
      lastError: message,
      updatedAt: Date.now(),
    });
    await log(runId, 'error', 'check failed', { trackedWorkId: tracked.id, sourceId: tracked.sourceId, detail: message });
    return { trackedWorkId: tracked.id, title: tracked.title, found: 0, added: 0, error: message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Puts a detected update into the library at its place: a new chapter on the
 * tracked work, keyed by the source's own stable id so it can never be added twice.
 * Nothing is published anywhere public here — this only fills the local library.
 */
export async function publishDetectedUpdate(updateId: string): Promise<{ chapterId?: string; error?: string }> {
  const update = await db.detected_updates.get(updateId);
  if (!update) return { error: 'update-not-found' };
  const tracked = await db.tracked_works.get(update.trackedWorkId);
  if (!tracked) return { error: 'tracked-work-not-found' };
  if (!tracked.workId) return { error: 'no-library-work' };

  const existing = await db.chapters.where('workId').equals(tracked.workId).toArray();
  const duplicate = existing.find((c) => c.sourceRef === update.externalId && c.sourceId === update.sourceId);
  if (duplicate) {
    await db.detected_updates.update(updateId, { status: 'imported' });
    return { chapterId: duplicate.id };
  }

  const index = existing.length ? Math.max(...existing.map((c) => c.index)) + 1 : 0;
  const chapter: Chapter = {
    id: newId('chapter'),
    workId: tracked.workId,
    index,
    title: update.label,
    number: update.number,
    pageCount: 0,
    createdAt: Date.now(),
    origin: 'import',
    sourceId: update.sourceId,
    sourceRef: update.externalId,
  };
  await db.chapters.put(chapter);
  await db.detected_updates.update(updateId, { status: 'imported' });
  const notification = await db.notifications.where('updateId').equals(updateId).toArray();
  for (const row of notification) await db.notifications.update(row.id, { status: 'read' });
  await db.works.update(tracked.workId, { updatedAt: Date.now() });
  return { chapterId: chapter.id };
}

/** Runs every work that is due. One failure never stops the rest. */
export async function runDueChecks(now = Date.now()): Promise<CheckResult[]> {
  await ensureSources();
  const works = await db.tracked_works.toArray();
  const due = works.filter((w) => w.status === 'active' && (w.nextCheckAt ?? 0) <= now);
  const runId = newId('run');
  await log(runId, 'info', `run started: ${due.length} due`);
  const results: CheckResult[] = [];
  for (const work of due) results.push(await checkTrackedWork(work.id, runId));
  await log(runId, 'info', `run finished: ${results.filter((r) => !r.error).length}/${results.length} ok`);
  return results;
}

export async function checkAllNow(): Promise<CheckResult[]> {
  await ensureSources();
  const works = await db.tracked_works.where('status').equals('active').toArray();
  const runId = newId('run');
  await log(runId, 'info', `manual run: ${works.length} works`);
  const results: CheckResult[] = [];
  for (const work of works) results.push(await checkTrackedWork(work.id, runId));
  return results;
}

/* ------------------------------- mutations -------------------------------- */

export interface AddTrackedInput {
  workId?: string;
  title: string;
  type: TrackedWork['type'];
  sourceId: string;
  sourceRef: string;
  url?: string;
  interval?: CheckInterval;
  handling?: UpdateHandling;
}

export async function addTrackedWork(input: AddTrackedInput): Promise<TrackedWork> {
  await ensureSources();
  const config = await getConfig();
  const existing = await db.tracked_works.where('sourceId').equals(input.sourceId).toArray();
  const duplicate = existing.find((row) => row.sourceRef === input.sourceRef);
  if (duplicate) return duplicate;

  const now = Date.now();
  const tracked: TrackedWork = {
    id: newId('tracked'),
    workId: input.workId,
    title: input.title,
    type: input.type,
    sourceId: input.sourceId,
    sourceRef: input.sourceRef,
    url: input.url,
    status: 'active',
    interval: input.interval ?? config.defaultInterval,
    handling: input.handling ?? config.defaultHandling,
    consecutiveFailures: 0,
    nextCheckAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await db.tracked_works.put(tracked);
  return tracked;
}

/** Creates the library work for a remote work, then tracks it. */
export async function addWorkFromSource(
  remote: RemoteWork,
  sourceId: string,
  interval?: CheckInterval,
): Promise<{ work: Work; tracked: TrackedWork }> {
  const now = Date.now();
  const work: Work = {
    id: newId('work'),
    type: remote.type === 'novel' ? 'novel' : remote.type === 'anime' ? 'anime' : 'manga',
    title: remote.title,
    description: remote.description,
    status: remote.status === 'FINISHED' || remote.status === 'completed' ? 'completed' : 'ongoing',
    categoryIds: [],
    libraryStatus: remote.type === 'anime' ? 'plan_to_watch' : 'plan_to_read',
    createdAt: now,
    updatedAt: now,
  };
  await db.works.put(work);
  const tracked = await addTrackedWork({
    workId: work.id,
    title: remote.title,
    type: remote.type,
    sourceId,
    sourceRef: remote.externalId,
    url: remote.url,
    interval,
  });
  return { work, tracked };
}

export async function setTrackedStatus(id: string, status: TrackedWork['status']): Promise<void> {
  await db.tracked_works.update(id, {
    status,
    nextCheckAt: status === 'active' ? Date.now() : undefined,
    updatedAt: Date.now(),
  });
}

export async function setTrackedInterval(id: string, interval: CheckInterval): Promise<void> {
  await db.tracked_works.update(id, { interval, nextCheckAt: nextCheckFrom(interval), updatedAt: Date.now() });
}

export async function removeTrackedWork(id: string): Promise<void> {
  await db.tracked_works.delete(id);
  const updates = await db.detected_updates.where('trackedWorkId').equals(id).toArray();
  await db.detected_updates.bulkDelete(updates.map((u) => u.id));
  const notifications = await db.notifications.where('trackedWorkId').equals(id).toArray();
  await db.notifications.bulkDelete(notifications.map((n) => n.id));
}

export async function searchSource(sourceId: string, query: string): Promise<RemoteWork[]> {
  await ensureSources();
  const adapter = getAdapter(sourceId.replace(/^src_/, ''));
  const source = await db.sources.get(sourceId);
  if (!adapter?.search || !source) return [];
  return adapter.search(source, query);
}

export async function markUpdateStatus(updateId: string, status: 'seen' | 'imported' | 'ignored' | 'failed'): Promise<void> {
  await db.detected_updates.update(updateId, { status });
  const notes = await db.notifications.where('updateId').equals(updateId).toArray();
  for (const note of notes) await db.notifications.update(note.id, { status: status === 'seen' ? 'read' : 'dismissed' });
}

export type { SourceRecord };
