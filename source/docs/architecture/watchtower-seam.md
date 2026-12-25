# KIRA Watchtower — the seam shipped with phase 0-3

The Watchtower module (monitoring works, detecting new chapters/episodes, notifying,
importing) is **not built** in this phase. What exists now is the boundary it will
plug into, so adding it needs no rebuild of the library or the reader.

## What exists

| Piece | File | What it does today |
| --- | --- | --- |
| Domain types | `src/services/watchtower/types.ts` | `TrackedWork`, `SourceRecord`, `DetectedUpdate`, `MonitoringLog`, `WatchtowerNotification`, `WatchtowerConfig`, `SourceAdapter`, `AdapterError`, `UpdateDetectionEngine` |
| Adapter registry | `src/services/watchtower/registry.ts` | register / look up adapters, `dedupeKeyFor(trackedWorkId, externalId)` |
| Public seam | `src/services/watchtower/index.ts` | re-exports, `WATCHTOWER_MODULE_READY = false` |
| Tables | `src/database/db.ts` (Dexie v2) | `tracked_works`, `detected_updates`, `monitoring_logs`, `notifications` + the existing `sources` table typed as `SourceRecord` |

## Rules the seam already encodes

- **Stable identity first.** `DetectedUpdate.externalId` comes from the source; the
  chapter number, title and date are only hints. `dedupeKey` is
  `trackedWorkId::externalId` and carries a **unique** index, so the same chapter
  cannot be stored twice, whatever its label says.
- **Adapters are isolated.** `SourceAdapter.listItems` is the only way a source is
  read. A failing adapter throws `AdapterError` with a code and `retryable`, so one
  dead source cannot stop the rest.
- **Licence is recorded, not assumed.** Every `SourceRecord` carries `licenceNote`
  and `SourceCapabilities.linkOnly`, so a link-only source can be surfaced as a link
  instead of being scraped.
- **Bounded runs.** `WatchtowerConfig.maxItemsPerRun`, `requestTimeoutMs`,
  `retryBaseMs`, `maxRetries` exist so the later engine cannot starve the reader.
- **No browser timer pretending to be a scheduler.** `CheckInterval` is data on the
  tracked work; how a run is triggered is a platform decision, not a `setInterval`.

## What the module still has to add

1. Concrete adapters (RSS, documented APIs) in their own files, registered through
   `registerAdapter` — never inside the engine.
2. `UpdateDetectionEngine` implementation (fetch → normalise → dedupe → write).
3. Screens: Watchtower dashboard, tracked works, new updates, monitoring log,
   sources, monitoring settings, and the “Add to Watchtower” dialog on a work page.
4. Notification centre reading `notifications`.
5. Tests for the 16 cases in the module spec.

Nothing in the current app reads these tables, so the library and reader are
unaffected until the module lands.
