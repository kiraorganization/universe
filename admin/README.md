# KIRA Universe admin

Everything that writes to this repo runs inside the **Admin — chapter sync** workflow
(`.github/workflows/admin-import.yml`) with the workflow's own `GITHUB_TOKEN`. There is no
personal token anywhere, and the site itself stays a static build: the admin surface only
changes `library/*.json`, `chapters.json`, `admin/*.json` and `novels/<workId>/<n>.json`.

- `scripts/admin/import-chapters.mjs` — the importer (runs on the cron, and as the `sync` job).
- `scripts/admin/apply-command.mjs` — the command layer (the `command` job). One command in, one change out.
- `admin/worker.js` — a Cloudflare Worker that answers reads and forwards commands (below).
- `admin/index.html` — the small admin panel.

## Sending a command

A command is JSON: `{"command": "<name>", "payload": {…}}`. There are two ways in.

### 1. Through the Worker (what the panel uses)

```
POST https://kira-universe-admin.smartalarm-kira.workers.dev/api/login
content-type: application/json

{"key": "<admin key>"}
→ 200 {"token": "1750....AbC…", "expiresIn": 43200}
```

The token is an HMAC of the admin key and lasts 12 hours. Every other call needs it:

```
POST https://kira-universe-admin.smartalarm-kira.workers.dev/api/command
authorization: Bearer <token>
content-type: application/json

{"command": "novel.write", "payload": {"work": "pride-and-prejudice", "chapter": 1, "title": "Chapter I.", "paras": ["…"]}}
```

| status | body | meaning |
| --- | --- | --- |
| 202 | `{"ok":true,"queued":true,"run":"https://github.com/kiraorganization/universe/actions/workflows/admin-import.yml"}` | the workflow was dispatched; the result is in that run |
| 400 | `{"error":"command-required"}` | empty body / no `command` |
| 401 | `{"error":"unauthorised"}` | missing, expired or wrong token |
| 409 | `{"error":"duplicate","existing":"<id>","reason":"id\|slug\|alias\|title-exists"}` | identity guard: the id, slug, alias or normalised title is already taken |
| 502 | `{"ok":false,"status":<github status>,"error":"<first 400 chars>"}` | GitHub refused the dispatch |

Reads (`GET /api/health`, `/api/stats`, `/api/works`, `/api/works/:id`, `/api/quality`,
`/api/import/log`, `/api/export`) use the same Bearer token. The admin key itself lives in the
vault and in the Worker's `ADMIN_KEY` secret; it never goes in a file or a message.

### 2. Straight at GitHub Actions

If you hold a fine-grained token with **Actions: write** on `kiraorganization/universe`
(nothing else), you can skip the Worker:

```
POST https://api.github.com/repos/kiraorganization/universe/actions/workflows/admin-import.yml/dispatches
authorization: Bearer <token>
accept: application/vnd.github+json
content-type: application/json

{"ref": "main", "inputs": {"command": "{\"command\":\"novel.write\",\"payload\":{…}}"}}
→ 204 No Content
```

`inputs.command` is a **string containing the command JSON**, so it has to be escaped once.
A non-empty `command` runs the `command` job; an empty or missing `command` runs the importer.

The dispatch is fire-and-forget: 204 means "queued", not "applied". The outcome is the run's
log plus the commit it makes (`admin: apply command`). A command that changes nothing commits
nothing.

## `novel.write` — one chapter as a repo file

Writes `novels/<work>/<chapter>.json` and updates `novels/<work>/index.json`. Text never goes
to D1 or any database; git holds it and Pages serves it.

Payload:

| field | type | notes |
| --- | --- | --- |
| `work` | string | slug of the work, `^[a-z0-9-]+$` |
| `chapter` | number | positive; `7.5` is allowed and sorts correctly |
| `title` | string | chapter title as it should show in the reader |
| `paras` | string[] | the chapter text, one entry per paragraph |

Real example (the chapter that proved the path, run #12):

```json
{"command":"novel.write","payload":{"work":"pride-and-prejudice","chapter":1,"title":"Chapter I.","paras":["IT is a truth universally acknowledged, that a single man in possession of a good fortune must be in want of a wife.","However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered as the rightful property of some one or other of their daughters."]}}
```

What the run logs and returns:

```json
{"command":"novel.write","dryRun":false,
 "files":["novels/pride-and-prejudice/1.json","novels/pride-and-prejudice/index.json"],
 "result":{"work":"pride-and-prejudice","chapter":1,"paragraphs":39,"chars":4549,"chaptersInIndex":60}}
```

Limits, enforced in `scripts/admin/apply-command.mjs` (the command fails, nothing is written):

- chapter JSON ≤ **200 KB**;
- the work's `index.json` after the update ≤ **200 KB** (roughly 1,000+ chapters);
- a chapter larger than **10×** the work's average is refused (once the work has 3+ other chapters);
- `paras` must be a non-empty array of strings; `work` must be a plain slug;
- writing a chapter that already exists with the same bytes is a no-op (no commit).

How to send 200+ chapters: one chapter (or a `batch` of a few) per dispatch. GitHub caps the
whole `inputs` payload of a dispatch at **65,535 characters**
([workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)),
and the command JSON is escaped inside it, so keep each dispatch's raw command under ~30 KB.
The workflow's concurrency group is `admin-chapter-sync` with `cancel-in-progress: false`, so
commands and importer runs take turns — a bulk import slows the 15-minute sync while it runs.

```json
{"command":"batch","payload":{"commands":[{"command":"novel.write","payload":{…}},{"command":"novel.write","payload":{…}}]}}
```

## `work.source` — pointing a work at a source

`{"command":"work.source","payload":{"id":"fx-gods-contempt","source":"rq","slug":"m_c364ecae7e322443f390b54145765365","source_url":"https://riwaqmanhwa.com/work/m_c364ecae7e322443f390b54145765365","source_label":"رواق مانهوا"}}`

- `read_source` is stored as `{kind, slug, chapter}`; `slug` is the work's slug **on that source**.
- The slug is never built from the work id. If you change `source` and do not pass `slug`, the
  command fails with `slug is required` instead of guessing.
- `chapters.json` follows the slug: the entry this work owned is moved onto the new slug
  (`migratedFrom` in the result), keeping its chapter numbers.
- A slug that equals the work id is accepted only if you pass it explicitly, and it comes back
  with a `warning`, because sources answer 404 for a work id.

## What the importer and the quality report write

- `admin/import-log.json` — one entry per run (`checked`, `worksUpdated`, `chaptersAdded`, `sourceFailures`, per-work chapters) and `errors[]`.
- `admin/import-state.json` — the cursor so the next run continues where this one stopped.
- `admin/quality.json` — `quality.report`: works, missing covers, missing Arabic titles, gaps, `slug_is_work_id`, failing imports.
- `admin/merge-log.json`, `admin/no-chapters.json`, `admin/open-failures.json`, `admin/source-reads.json` — merge history, works with no chapters yet, sources that refused, and which source answered for which work.
