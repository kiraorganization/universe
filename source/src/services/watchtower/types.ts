/**
 * KIRA Watchtower — foundation only (phase 0 of that module).
 *
 * These are the contracts the later module plugs into. Nothing here runs a check,
 * fetches a source or writes a notification yet: the shapes, the adapter boundary
 * and the tables exist so the module can be added without rebuilding the app.
 */

export type MonitoringStatus = 'active' | 'paused' | 'error' | 'archived';

/** How a discovered update is handled once detected. */
export type UpdateHandling = 'auto' | 'ask';

export type CheckInterval = 15 | 30 | 60 | 360 | 1440 | 0; // minutes; 0 = manual only

export interface WatchtowerConfig {
  /** default cadence for new tracked works */
  defaultInterval: CheckInterval;
  defaultHandling: UpdateHandling;
  /** hard ceiling per run, so a slow source cannot stall the library (§14) */
  maxItemsPerRun: number;
  requestTimeoutMs: number;
  /** exponential backoff base in ms */
  retryBaseMs: number;
  maxRetries: number;
  notificationsEnabled: boolean;
}

export const DEFAULT_WATCHTOWER_CONFIG: WatchtowerConfig = {
  defaultInterval: 60,
  defaultHandling: 'ask',
  maxItemsPerRun: 50,
  requestTimeoutMs: 15000,
  retryBaseMs: 1000,
  maxRetries: 3,
  notificationsEnabled: true,
};

/** A source the app is allowed to talk to. One adapter per source kind. */
export interface SourceRecord {
  id: string;
  name: string;
  /** which adapter serves this source */
  adapterId: string;
  /** 'import' sources feed the importer, 'monitor' sources feed Watchtower */
  kind: 'import' | 'monitor';
  /** the source's own terms, recorded so the app never forgets them */
  licenceNote: string;
  enabled: boolean;
  /** adapter-specific settings, validated by the adapter */
  settings?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface TrackedWork {
  id: string;
  /** the local work this tracker feeds; null when tracking starts before import */
  workId?: string;
  title: string;
  type: 'manga' | 'anime' | 'novel';
  sourceId: string;
  /** the source's own identifier for the work */
  sourceRef: string;
  url?: string;
  status: MonitoringStatus;
  interval: CheckInterval;
  handling: UpdateHandling;
  /** the stable identifier of the newest chapter we know about */
  lastKnownItemId?: string;
  lastKnownItemLabel?: string;
  /** the last chapter the person actually read */
  lastReadItemId?: string;
  lastCheckedAt?: number;
  nextCheckAt?: number;
  consecutiveFailures: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export type DetectedUpdateStatus = 'new' | 'seen' | 'imported' | 'ignored' | 'failed';

export interface DetectedUpdate {
  id: string;
  trackedWorkId: string;
  sourceId: string;
  /** stable id from the source — the primary dedupe signal */
  externalId: string;
  /** dedupeKey = trackedWorkId + externalId; unique index blocks duplicates */
  dedupeKey: string;
  label: string;
  number?: number;
  url?: string;
  publishedAt?: number;
  detectedAt: number;
  status: DetectedUpdateStatus;
  importJobId?: string;
  note?: string;
}

export type LogLevel = 'info' | 'warn' | 'error';

export interface MonitoringLog {
  id: string;
  runId: string;
  trackedWorkId?: string;
  sourceId?: string;
  level: LogLevel;
  message: string;
  detail?: string;
  createdAt: number;
}

export type NotificationStatus = 'unread' | 'read' | 'dismissed';

export interface WatchtowerNotification {
  id: string;
  trackedWorkId: string;
  updateId: string;
  dedupeKey: string;
  title: string;
  chapterLabel: string;
  sourceName: string;
  coverMediaId?: string;
  detectedAt: number;
  status: NotificationStatus;
  createdAt: number;
}

/* ------------------------------- adapters -------------------------------- */

export interface SourceCapabilities {
  /** the source publishes a feed the app may read */
  feed: boolean;
  /** the source documents an API */
  api: boolean;
  /** the source only permits linking out, never content extraction */
  linkOnly: boolean;
}

export interface RemoteWork {
  externalId: string;
  title: string;
  description?: string;
  year?: number;
  status?: string;
  type: 'manga' | 'anime' | 'novel';
  url?: string;
}

export interface RemoteItem {
  /** stable identifier from the source; never the chapter number alone */
  externalId: string;
  label: string;
  number?: number;
  publishedAt?: number;
  url?: string;
}

export interface SourceAdapter {
  id: string;
  name: string;
  capabilities: SourceCapabilities;
  /** the source's terms, in the app's own words */
  licenceNote: string;
  /** what kinds of work this adapter can serve */
  works: Array<'manga' | 'anime' | 'novel'>;
  /** search the source's public catalogue (used to add works from a source) */
  search?(source: SourceRecord, query: string, signal?: AbortSignal): Promise<RemoteWork[]>;
  /** throws a typed error instead of returning junk */
  listItems(source: SourceRecord, tracked: TrackedWork, signal?: AbortSignal): Promise<RemoteItem[]>;
  /** optional: the work's own metadata, when the source exposes it */
  describeWork?(source: SourceRecord, ref: string, signal?: AbortSignal): Promise<{ title: string; url?: string }>;
}

export class AdapterError extends Error {
  constructor(
    message: string,
    readonly code: 'unavailable' | 'forbidden' | 'shape' | 'timeout' | 'rate-limited' | 'unknown',
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'AdapterError';
  }
}

/* -------------------------------- engine --------------------------------- */

/**
 * The seam the module will implement. Defined now so the UI and services can be
 * written against it; not implemented in this phase.
 */
export interface UpdateDetectionEngine {
  register(adapter: SourceAdapter): void;
  adapters(): SourceAdapter[];
  check(trackedWorkId: string, signal?: AbortSignal): Promise<{ found: number; added: number }>;
}
