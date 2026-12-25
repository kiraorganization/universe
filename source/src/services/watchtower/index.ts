/**
 * Public seam of the KIRA Watchtower module.
 *
 * Implemented: domain types, the Source Adapter contract, the adapter registry,
 * the database tables, three real adapters (MangaDex, AniList, Jikan) and the
 * detection engine that runs one check per tracked work.
 *
 * Not implemented yet: scheduled background runs (a browser cannot promise them),
 * automatic chapter download, and the notification centre UI beyond the list.
 */
export * from './types';
export { registerAdapter, getAdapter, listAdapters, clearAdapters, dedupeKeyFor } from './registry';
export { ensureSources, adapterFor, BUILTIN_ADAPTERS } from './sources';
export {
  addTrackedWork,
  addWorkFromSource,
  checkAllNow,
  checkTrackedWork,
  publishDetectedUpdate,
  getConfig,
  markUpdateStatus,
  removeTrackedWork,
  runDueChecks,
  saveConfig,
  searchSource,
  setTrackedInterval,
  setTrackedStatus,
} from './engine';

export const WATCHTOWER_MODULE_READY = true;
