# Media engine preview frontend

A separate build of the site's frontend that adds the engine area. It is built
from the site's own `source/` tree, with a small overlay, and is never pushed
back into the site's branch.

## What the overlay adds

- `#/engine` — the engine's front page: sections with their counts, what was
  added and updated recently, and where the reader stopped.
- `#/engine/section/:section` — one section, paged from the engine, with a name
  search and a sort order.
- `#/engine/work/:id` — one work: chapters, episodes, related works, and a link
  to the same work on the site.

It also adds a «محرك الوسائط» item to the navigation.

## Build

```bash
UPSTREAM_SOURCE=/path/to/universe/source UPSTREAM_LIBRARY=/path/to/universe/library node build.mjs
```

`build.mjs` copies the upstream `source/` into `.build/`, publishes
`library/*.json` under `public/library`, applies the overlay, type-checks with
`tsc -b`, and runs `vite build`. It fails loudly if an upstream anchor it
patches has moved, so a change upstream is visible instead of silently dropped.

The engine base URL is `VITE_MEDIA_API`, defaulting to
`https://kira-media-api.smartalarm-kira.workers.dev`.

## Not in this increment

Reading inside the engine (the reader still opens the site's own pages) and
video playback, which is phase 5. Chapters and episodes are listed from the
engine exactly as stored: a missing title stays "بدون عنوان", never invented.
