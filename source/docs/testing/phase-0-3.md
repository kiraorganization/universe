# Phase 0-3 test record

Every line below was executed; the machine-readable log is `tests/.artifacts/report.txt`
and the e2e screenshots are `tests/.artifacts/*.png`.

## Unit + integration (`npx vitest run`) — 25 passed

| File | Covers |
| --- | --- |
| `tests/unit/dualSequence.test.ts` | the exact A/B alternation from §4, chapter end, reverse walk, single-page chapter |
| `tests/unit/importOrder.test.ts` | natural sort (10 after 2), Arabic names, page-number extraction, missing-number gaps, JSON/CSV parsing |
| `tests/unit/panelAlgorithm.test.ts` | the shipped detector source: 2×2 page → 4 panels in reading order, splash page → none, blank page → none, text strip never becomes a panel |
| `tests/unit/watchtowerSeam.test.ts` | adapter registry, duplicate rejection, dedupe key, tables present, unique index blocks a duplicate update |
| `tests/integration/library.test.ts` | stable work id after rename, progress save/restore, cascade delete, backup round-trip with images, tampered backup refused |

## Browser end-to-end (Chromium, `node tests/e2e/run.mjs`) — 25 checks

Home with the seeded library, manga library, work detail, the reader in all 8 modes,
dual-pane sequence `[[1,2],[3,2],[3,4],[5,4]]`, panel editor, position restored after a
reload, toolbar hide/restore, search with filters, add/edit/delete a work, import of
6 files (4 valid, 1 duplicate, 1 corrupt) → 4 saved, detected panels driving the dual
panes, backup download + validated restore, mobile viewport, English/LTR switch.

## Not tested here

- Real Android/iOS devices and a real Windows machine (the e2e run is desktop Chromium +
  a 390×844 viewport emulation).
- Long chapters with hundreds of pages (the mount window is implemented, but the run used
  8 pages).
- PDF/EPUB reading (not built yet).
