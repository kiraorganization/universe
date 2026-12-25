# KIRA Media Engine — API

Backend for the unified Manga Flash platform (manga, manhwa, anime, movies, series).
It is a **separate Worker with its own D1 database**. It does not touch the site's JSON files,
the existing `kira-universe-sync` / `manflah-api` Workers, or any page under `library/`,
`chapters.json`, `scripts/` or `admin/`.

- Worker: `kira-media-api` → https://kira-media-api.smartalarm-kira.workers.dev
- Database: D1 `kira-media-db` (`88521283-6961-42c3-96af-7bcd5d76bfbc`)

## Layout

```
media-engine/
  src/index.js                    the Worker (router + handlers, no build step)
  migrations/0001_init.sql        25 tables, indexes
  migrations/0002_sections_relations.sql
  scripts/seed.mjs                reads ../universe JSON and fills D1 (read-only on the source)
  scripts/smoke.mjs               hits every endpoint and prints status + timing
  wrangler.toml
```

## Deploy

```bash
export CLOUDFLARE_API_TOKEN=<token with Workers Scripts:Edit + D1:Edit>
export CLOUDFLARE_ACCOUNT_ID=269a09e01f74add64105edfe79a2a638
npx wrangler d1 execute kira-media-db --remote --file=migrations/0001_init.sql
npx wrangler d1 execute kira-media-db --remote --file=migrations/0002_sections_relations.sql
CF_TOKEN=$CLOUDFLARE_API_TOKEN node scripts/seed.mjs
npx wrangler deploy
node scripts/smoke.mjs https://kira-media-api.smartalarm-kira.workers.dev
```

The token is stored in the vault as **Cloudflare media engine API token**.

## Identity rules

1. `source_id + external_work_id` (unique index `work_external_ids`).
2. `isbn13` (unique, when present).
3. `canonical_url` (unique, when present).
4. A normalised title lives in `work_title_keys` and is used **only** to find candidates.
   It is never a constraint and never merges two rows.

Works without a read source get the pseudo-source `local` with the internal id as
`external_work_id`. An anime is registered under `anilist` with its AniList id.

A work that belongs to more than one section is one row plus rows in `work_sections`.
Works that are adaptations or different editions of each other are **not merged**; they are
linked in `work_relations` (`adaptation` / `edition`).

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | counts + latency |
| GET | `/v1/sections` | works per section |
| GET | `/v1/works?section=&q=&page=&limit=&sort=` | `sort`: title, updated, year, rating |
| GET | `/v1/works/:id` | work + sections + external ids + seasons + related |
| GET | `/v1/works/:id/chapters?limit=` | newest first |
| GET | `/v1/works/:id/chapters/:number` | page URLs |
| GET | `/v1/works/:id/episodes` | episodes + registered video sources |
| GET | `/v1/search?q=&limit=` | exact title first, then rating |
| GET | `/v1/home` | recently added / updated / section counts |
| POST | `/v1/identity/resolve` | `{items:[{source_id, external_work_id, isbn13, canonical_url}]}` → existing/new |
| GET/POST | `/v1/progress` | needs `x-visitor-id` |
| GET/POST/DELETE | `/v1/favorites` | needs `x-visitor-id` |
| POST | `/v1/admin/login` | `{username, password}` → 12h session token |
| GET | `/v1/admin/overview` | needs `Authorization: Bearer <token>` |

CORS is open to any origin; there are no secrets in the client.

## Video

No video is hosted or scraped. `media_sources_video` holds only URLs an admin registers and
marks `licensed`. A work with no registered URL reports `availability: metadata-only`.
