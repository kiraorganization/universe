// Phase 2 — synchronisation. One cron every 6 hours decides which job kinds are due.
// Request budget is hard-capped per run; every job is locked in D1 and logged, and a
// failing source never stops the others.
//
// Source note: AniList answers my machine but returns 403 to a Cloudflare Worker, so the
// Worker uses Kitsu (free, no key) for episodes and metadata, and the AniList id -> MAL id
// mapping is filled once from outside the Worker (scripts/fill-mal-ids.mjs).

const KITSU = 'https://kitsu.io/api/edge';
const TVMAZE = 'https://api.tvmaze.com';

const CADENCE_HOURS = { metadata: 24, episodes: 6, covers: 24, availability: 24, repo_state: 6 };
// The order work is done in, which is not the order it is declared in: the run has
// one small request budget, so the job that feeds the dashboard goes first and the
// cosmetic one (covers) goes last and only ever gets a handful of tries.
const RUN_ORDER = ['repo_state', 'metadata', 'episodes', 'availability', 'covers'];
const BATCH = { metadata: 10, episodes: 15, covers: 5, availability: 20 };

// A cron that fires a few seconds before a job's due time must not skip the whole
// cycle: a job counts as due when it is within this window of its due time.
const DUE_GRACE_MS = 15 * 60 * 1000;

const REQUEST_BUDGET = 14;
const MANUAL_BUDGET = 60;

const nowIso = () => new Date().toISOString();
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

export async function log(env, level, message, extra = {}) {
  await env.DB.prepare(
    'INSERT INTO sync_logs (job_id, level, source_id, work_id, message) VALUES (?,?,?,?,?)'
  ).bind(extra.job_id ?? null, level, extra.source_id ?? null, extra.work_id ?? null, String(message).slice(0, 900)).run();
}

function budget(limit = REQUEST_BUDGET) {
  let used = 0;
  return {
    async fetch(url, init) {
      if (used >= limit) throw new Error('request budget reached');
      used++;
      return fetch(url, init);
    },
    get used() { return used; },
  };
}

async function dueKinds(env) {
  const due = [];
  for (const kind of RUN_ORDER) {
    const hours = CADENCE_HOURS[kind];
    const last = await env.DB.prepare(
      "SELECT finished_at FROM sync_jobs WHERE kind = ? AND status = 'done' ORDER BY finished_at DESC LIMIT 1"
    ).bind(kind).first();
    const dueAt = last?.finished_at ? new Date(last.finished_at).getTime() + hours * 3600 * 1000 : 0;
    if (!last?.finished_at || dueAt - DUE_GRACE_MS <= Date.now()) due.push(kind);
  }
  return due;
}

async function releaseStaleLocks(env) {
  await env.DB.prepare(
    "UPDATE sync_jobs SET status = 'failed', error = 'stale lock released' WHERE status = 'running' AND started_at < ?"
  ).bind(hoursAgo(1 / 6)).run();
}

async function acquire(env, kind) {
  const running = await env.DB.prepare("SELECT id FROM sync_jobs WHERE status = 'running' LIMIT 1").first();
  if (running) return null;
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sync_jobs (id, kind, status, started_at) VALUES (?, ?, 'running', ?)")
    .bind(id, kind, nowIso()).run();
  return id;
}

async function finish(env, id, processed, failed, error = null) {
  await env.DB.prepare(
    'UPDATE sync_jobs SET status = ?, finished_at = ?, processed = ?, failed = ?, error = ? WHERE id = ?'
  ).bind(error ? 'failed' : 'done', nowIso(), processed, failed, error, id).run();
}

async function kitsuGet(net, path) {
  const res = await net.fetch(path.startsWith('http') ? path : `${KITSU}${path}`, {
    headers: { accept: 'application/vnd.api+json' },
  });
  if (res.status === 429) throw new Error('kitsu rate limited');
  if (!res.ok) throw new Error(`kitsu ${res.status}`);
  return res.json();
}

async function kitsuIdFor(net, malId) {
  const body = await kitsuGet(
    net,
    `/mappings?filter[externalSite]=myanimelist%2Fanime&filter[externalId]=${malId}&include=item&page[limit]=1`
  );
  const item = body.included?.find((i) => i.type === 'anime');
  return item?.id ?? null;
}

const normTitle = (v) =>
  String(v || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// Only an exact title match (after normalisation) is accepted; anything looser is logged and skipped.
async function kitsuIdByTitle(net, title) {
  const want = normTitle(title);
  if (want.length < 4) return null;
  const body = await kitsuGet(net, `/anime?filter[text]=${encodeURIComponent(title)}&page[limit]=5`);
  for (const item of body.data || []) {
    const a = item.attributes || {};
    const cands = [a.canonicalTitle, a.titles?.en, a.titles?.en_jp, a.titles?.ja_jp].filter(Boolean).map(normTitle);
    if (cands.includes(want)) return { id: item.id, matched: a.canonicalTitle };
  }
  return null;
}

async function writeEpisodes(env, work, list, totalCount) {
  const seasonId = `${work.id}:s1`;
  const byNumber = new Map();
  for (const ep of list) {
    const attrs = ep.attributes || {};
    const n = Number(attrs.number);
    if (!Number.isFinite(n) || n <= 0) continue;
    byNumber.set(n, {
      title: attrs.canonicalTitle || null,
      air: attrs.airdate || null,
      length: attrs.length || null,
      thumb: attrs.thumbnail?.original || null,
    });
  }
  const total = Math.max(totalCount || 0, ...[...byNumber.keys()], 0);
  if (!total) return 0;

  await env.DB.prepare('INSERT OR REPLACE INTO seasons (id, work_id, number, title, episodes_count) VALUES (?,?,?,?,?)')
    .bind(seasonId, work.id, 1, null, total).run();

  let written = 0;
  for (const [n, ep] of byNumber) {
    await env.DB.prepare(
      'INSERT OR REPLACE INTO episodes (id, work_id, season_id, number, title, air_date, duration, thumb_url) VALUES (?,?,?,?,?,?,?,?)'
    ).bind(`${work.id}:${n}`, work.id, seasonId, n, ep.title ?? null, ep.air ?? null, ep.length ?? null, ep.thumb ?? null).run();
    written++;
  }
  await env.DB.prepare('UPDATE works SET episodes_count = ?, updated_at = ? WHERE id = ?').bind(total, nowIso(), work.id).run();
  return written;
}

async function jobEpisodes(env, jobId, net) {
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.mal_id, w.kitsu_id, w.episodes_count, w.title_en, w.title_ar,
            (SELECT COUNT(*) FROM episodes e WHERE e.work_id = w.id) AS have,
            (SELECT COALESCE(MAX(number), 0) FROM episodes e WHERE e.work_id = w.id) AS max_no
     FROM works w
     WHERE w.section = 'anime' AND w.mal_id IS NOT NULL
       AND COALESCE(w.episodes_source, '') <> 'none'
       AND (SELECT COUNT(*) FROM episodes e WHERE e.work_id = w.id) < COALESCE(NULLIF(w.episodes_count, 0), 1)
     ORDER BY have ASC, w.updated_at ASC LIMIT ?`
  ).bind(BATCH.episodes).all();
  if (!results.length) return { processed: 0, failed: 0, episodes: 0 };

  let processed = 0;
  let failed = 0;
  let episodes = 0;
  for (const work of results) {
    try {
      let kitsu = work.kitsu_id;
      if (!kitsu) {
        kitsu = await kitsuIdFor(net, work.mal_id);
        if (kitsu) {
          await env.DB.prepare('UPDATE works SET kitsu_id = ? WHERE id = ?').bind(String(kitsu), work.id).run();
        } else {
          const byTitle = await kitsuIdByTitle(net, work.title_en || work.title_ar);
          if (!byTitle) {
            await env.DB.prepare("UPDATE works SET episodes_source = 'none' WHERE id = ?").bind(work.id).run();
            throw new Error('no kitsu mapping');
          }
          kitsu = byTitle.id;
          await env.DB.prepare('UPDATE works SET kitsu_id = ? WHERE id = ?').bind(String(kitsu), work.id).run();
          await log(env, 'warn', `title match: ${work.id} = kitsu ${kitsu} (${byTitle.matched})`, { job_id: jobId, work_id: work.id, source_id: 'kitsu' });
        }
      }
      const offset = Math.floor((work.max_no || 0) / 20) * 20;
      let body = await kitsuGet(net, `/anime/${kitsu}/episodes?page[limit]=20&page[offset]=${offset}`);
      const list = [...(body.data || [])];
      for (let page = 0; page < 2 && body.links?.next; page++) {
        body = await kitsuGet(net, body.links.next);
        list.push(...(body.data || []));
      }
      const added = await writeEpisodes(env, work, list, work.episodes_count);
      episodes += added;
      await env.DB.prepare("UPDATE works SET episodes_source = 'kitsu' WHERE id = ?").bind(work.id).run();
      if (added === 0) {
        // The source has no more episodes than we already hold; stop revisiting it.
        await env.DB.prepare(
          'UPDATE works SET episodes_count = (SELECT COUNT(*) FROM episodes e WHERE e.work_id = ?) WHERE id = ?'
        ).bind(work.id, work.id).run();
      }
      processed++;
    } catch (e) {
      failed++;
      await log(env, 'error', `episodes for ${work.id}: ${String(e.message).slice(0, 120)}`, { job_id: jobId, work_id: work.id, source_id: 'kitsu' });
    }
  }
  await log(env, 'info', `episodes: ${processed} works, ${episodes} episodes, ${failed} failed`, { job_id: jobId, source_id: 'kitsu' });
  return { processed, failed, episodes };
}

async function jobMetadata(env, jobId, net) {
  const { results } = await env.DB.prepare(
    "SELECT id, kitsu_id FROM works WHERE section = 'anime' AND kitsu_id IS NOT NULL ORDER BY updated_at ASC LIMIT ?"
  ).bind(BATCH.metadata).all();
  let processed = 0;
  let failed = 0;
  for (const work of results) {
    try {
      const body = await kitsuGet(net, `/anime/${work.kitsu_id}`);
      const a = body.data?.attributes || {};
      const poster = a.posterImage?.large || a.posterImage?.original || null;
      const rating = a.averageRating ? Number(a.averageRating) / 10 : null;
      await env.DB.prepare(
        `UPDATE works SET rating = COALESCE(?, rating), cover_url = COALESCE(?, cover_url),
          status = COALESCE(?, status), updated_at = ? WHERE id = ?`
      ).bind(rating, poster, a.status || null, nowIso(), work.id).run();
      processed++;
    } catch (e) {
      failed++;
      await log(env, 'error', `metadata for ${work.id}: ${String(e.message).slice(0, 120)}`, { job_id: jobId, work_id: work.id, source_id: 'kitsu' });
    }
  }
  await log(env, 'info', `metadata: ${processed} works, ${failed} failed`, { job_id: jobId, source_id: 'kitsu' });
  return { processed, failed };
}

async function jobCovers(env, jobId, net) {
  const { results } = await env.DB.prepare(
    `SELECT id, cover_url FROM works
     WHERE cover_url IS NOT NULL AND cover_url <> '' AND (cover_checked_at IS NULL OR cover_checked_at < ?)
     ORDER BY cover_checked_at IS NOT NULL, cover_checked_at LIMIT ?`
  ).bind(hoursAgo(24 * 7), BATCH.covers).all();
  let processed = 0;
  let failed = 0;
  for (const row of results) {
    try {
      const head = await net.fetch(row.cover_url, { method: 'HEAD' });
      if (!head.ok) throw new Error(String(head.status));
      processed++;
    } catch (e) {
      failed++;
      await log(env, 'warn', `cover ${String(e.message).slice(0, 60)}`, { job_id: jobId, work_id: row.id });
    }
    await env.DB.prepare('UPDATE works SET cover_checked_at = ? WHERE id = ?').bind(nowIso(), row.id).run();
  }
  return { processed, failed };
}

async function jobAvailability(env, jobId, net) {
  const { results } = await env.DB.prepare(
    "SELECT id, url FROM media_sources_video WHERE status <> 'broken' AND (verified_at IS NULL OR verified_at < ?) LIMIT ?"
  ).bind(hoursAgo(24), BATCH.availability).all();
  let processed = 0;
  let failed = 0;
  for (const row of results) {
    try {
      const head = await net.fetch(row.url, { method: 'HEAD' });
      if (!head.ok) failed++;
      await env.DB.prepare('UPDATE media_sources_video SET status = ?, verified_at = ? WHERE id = ?')
        .bind(head.ok ? 'ok' : 'broken', nowIso(), row.id).run();
      processed++;
    } catch {
      failed++;
      await env.DB.prepare("UPDATE media_sources_video SET status = 'unknown', verified_at = ? WHERE id = ?")
        .bind(nowIso(), row.id).run();
    }
  }
  return { processed, failed };
}

// TV series are not in the library yet; this stays dormant until the section has rows.
async function jobSeries(env, jobId, net) {
  const { results } = await env.DB.prepare(
    "SELECT id, title_en FROM works WHERE section = 'series' ORDER BY updated_at ASC LIMIT 5"
  ).all();
  let processed = 0;
  let failed = 0;
  for (const row of results) {
    try {
      const search = await net.fetch(`${TVMAZE}/singlesearch/shows?q=${encodeURIComponent(row.title_en || '')}`);
      if (!search.ok) throw new Error(`tvmaze ${search.status}`);
      const show = await search.json();
      const eps = await net.fetch(`${TVMAZE}/shows/${show.id}/episodes`);
      const list = await eps.json();
      // TVMaze numbers episodes inside their season, so each season needs its own row.
      const bySeason = new Map();
      for (const ep of list) {
        const sn = ep.season || 1;
        if (!bySeason.has(sn)) bySeason.set(sn, []);
        bySeason.get(sn).push(ep);
      }
      for (const [sn, epsOfSeason] of bySeason) {
        const seasonId = `${row.id}:s${sn}`;
        await env.DB.prepare('INSERT OR REPLACE INTO seasons (id, work_id, number, title, episodes_count) VALUES (?,?,?,?,?)')
          .bind(seasonId, row.id, sn, sn === 1 ? show.name : null, epsOfSeason.length).run();
        for (const ep of epsOfSeason) {
          await env.DB.prepare(
            'INSERT OR REPLACE INTO episodes (id, work_id, season_id, number, title, description, air_date, duration, thumb_url) VALUES (?,?,?,?,?,?,?,?,?)'
          ).bind(`${row.id}:s${sn}:${ep.number}`, row.id, seasonId, ep.number, ep.name, ep.summary || null, ep.airdate || null, ep.runtime || null, ep.image?.medium || null).run();
        }
      }
      await env.DB.prepare('UPDATE works SET episodes_count = ?, updated_at = ? WHERE id = ?').bind(list.length, nowIso(), row.id).run();
      processed++;
    } catch (e) {
      failed++;
      await log(env, 'error', `series ${row.id}: ${String(e.message).slice(0, 120)}`, { job_id: jobId, source_id: 'tvmaze', work_id: row.id });
    }
  }
  return { processed, failed };
}

const RAW = 'https://raw.githubusercontent.com/kiraorganization/universe/main';

// Reads the site's own files (read-only) and records what the importer has pulled.
// No source is contacted here: the importer owns that.
async function jobRepoState(env, jobId, net) {
  const [logRes, chRes] = await Promise.all([net.fetch(`${RAW}/admin/import-log.json`), net.fetch(`${RAW}/chapters.json`)]);
  if (!logRes.ok) throw new Error(`import-log ${logRes.status}`);
  if (!chRes.ok) throw new Error(`chapters.json ${chRes.status}`);
  const importLog = await logRes.json();
  const chapters = await chRes.json();

  const runs = Array.isArray(importLog.runs) ? importLog.runs.filter((r) => !r.dryRun) : [];
  const lastRun = runs[runs.length - 1] || null;

  // newest number the importer pulled per key, from recent runs
  const sourceLatest = new Map();
  const sourceName = new Map();
  const addedAt = new Map();
  for (const run of runs.slice(-20)) {
    for (const c of run.chapters || []) {
      for (const a of c.added || []) {
        const n = Number(a.n);
        if (!Number.isFinite(n)) continue;
        if (!sourceLatest.has(c.key) || n > sourceLatest.get(c.key)) {
          sourceLatest.set(c.key, n);
          sourceName.set(c.key, a.source || null);
          addedAt.set(c.key, run.at || null);
        }
      }
    }
  }

  const known = new Map();
  const { results: extRows } = await env.DB.prepare('SELECT external_work_id, work_id FROM work_external_ids').all();
  for (const r of extRows) known.set(String(r.external_work_id), r.work_id);
  const { results: idRows } = await env.DB.prepare('SELECT id FROM works').all();
  for (const r of idRows) if (!known.has(r.id)) known.set(r.id, r.id);

  const rows = [];
  let total = 0;
  for (const [key, entry] of Object.entries(chapters)) {
    const nums = Array.isArray(entry.chapters) ? entry.chapters : [];
    let latest = 0;
    for (const n of nums) {
      const v = Number(n);
      if (Number.isFinite(v) && v > latest) latest = v;
    }
    rows.push({ key, workId: known.get(key) || known.get(String(entry.slug || '')) || null, latest, count: nums.length });
    total += nums.length;
  }

  const stmts = rows.map((r) =>
    `INSERT OR REPLACE INTO repo_state (work_key, work_id, ours_latest, ours_count, source_latest, source_name, last_added_at, updated_at) VALUES (` +
    [
      q(r.key), q(r.workId), q(r.latest), q(r.count),
      q(sourceLatest.get(r.key) ?? null),
      q(sourceName.get(r.key) || null), q(addedAt.get(r.key) || null), q(nowIso()),
    ].join(',') + ')'
  );
  for (let i = 0; i < stmts.length; i += 20) {
    await env.DB.prepare(stmts.slice(i, i + 20).join(';\n')).run();
  }

  const meta = {
    import_log_updated_at: importLog.updatedAt || null,
    last_run_at: lastRun?.at || null,
    last_run_chapters_added: String(lastRun?.chaptersAdded ?? 0),
    last_run_source_failures: String(lastRun?.sourceFailures ?? 0),
    last_run_errors: String((importLog.errors || []).length),
    chapters_keys: String(rows.length),
    chapters_total: String(total),
  };
  const metaStmts = Object.entries(meta).map(
    ([k, v]) => `INSERT OR REPLACE INTO repo_meta (key, value) VALUES (${q(k)}, ${q(v)})`
  );
  await env.DB.prepare(metaStmts.join(';\n')).run();

  await log(env, 'info', `repo_state: ${rows.length} keys, ${total} chapters, last run ${meta.last_run_at || 'none'}`, { job_id: jobId, source_id: 'repo' });
  return { processed: rows.length, failed: 0, chapters: total };
}

const JOBS = { metadata: jobMetadata, episodes: jobEpisodes, covers: jobCovers, availability: jobAvailability, series: jobSeries, repo_state: jobRepoState };

export async function runDueJobs(env, forced = null, manual = false) {
  await releaseStaleLocks(env);
  const paused = await env.DB.prepare("SELECT id FROM sync_jobs WHERE status = 'paused' LIMIT 1").first();
  if (paused) return { skipped: 'paused' };

  const kinds = forced ? [forced] : await dueKinds(env);
  const net = budget(manual ? MANUAL_BUDGET : REQUEST_BUDGET);
  const report = [];
  for (const kind of kinds) {
    const fn = JOBS[kind];
    if (!fn) continue;
    const jobId = await acquire(env, kind);
    if (!jobId) { report.push({ kind, skipped: 'locked' }); continue; }
    const t0 = Date.now();
    try {
      const r = await fn(env, jobId, net);
      await finish(env, jobId, r.processed ?? 0, r.failed ?? 0);
      report.push({ kind, ...r, ms: Date.now() - t0 });
    } catch (e) {
      const msg = String(e.message).slice(0, 300);
      await finish(env, jobId, 0, 0, msg);
      await log(env, 'error', `${kind} failed: ${msg.slice(0, 200)}`, { job_id: jobId });
      report.push({ kind, error: msg, ms: Date.now() - t0 });
    }
  }
  return { ran: report, requests: net.used };
}
