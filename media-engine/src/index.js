// KIRA Media Engine — API (Phase 1)
// Read-only public endpoints over D1, plus progress/favorites and an admin surface.
// Nothing here writes to the site's JSON files; D1 is the only store.

import { runDueJobs } from './sync.js';
import adminHtml from './admin.html';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': 'content-type,x-visitor-id,authorization',
  'access-control-max-age': '86400',
};

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...CORS, ...extra } });

const err = (status, code, message) => json({ ok: false, error: { code, message } }, status);

const nowIso = () => new Date().toISOString();

function rowToWork(r) {
  if (!r) return null;
  return {
    id: r.id,
    section: r.section,
    kind: r.kind,
    title: r.title_ar || r.title_en || r.title_original,
    title_ar: r.title_ar,
    title_en: r.title_en,
    title_original: r.title_original,
    description: r.description_ar,
    cover: r.cover_url,
    cover_color: r.cover_color,
    year: r.year,
    status: r.status,
    country: r.country,
    language: r.language,
    rating: r.rating,
    rating_source: r.rating_source,
    chapters: r.chapters_count,
    episodes: r.episodes_count,
    runtime_minutes: r.runtime_minutes,
    format: r.format,
    studio: r.studio,
    genres: r.genres_json ? safeParse(r.genres_json) : [],
    availability: r.availability,
    updated_at: r.updated_at,
  };
}

const safeParse = (s) => { try { return JSON.parse(s); } catch { return null; } };

const clampInt = (v, def, min, max) => {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- handlers -------------------------------------------------------------

async function health(env) {
  const t0 = Date.now();
  const r = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM works) AS works, (SELECT COUNT(*) FROM chapters) AS chapters, (SELECT COUNT(*) FROM pages) AS pages, (SELECT COUNT(*) FROM episodes) AS episodes"
  ).first();
  return json({ ok: true, service: 'kira-media-api', version: '0.1.0', env: env.ENVIRONMENT, db: r, ms: Date.now() - t0 });
}

async function sections(env) {
  const { results } = await env.DB.prepare(
    'SELECT section, COUNT(*) AS works FROM work_sections GROUP BY section ORDER BY works DESC'
  ).all();
  return json({ ok: true, sections: results });
}

async function listWorks(env, url) {
  const section = url.searchParams.get('section');
  const q = (url.searchParams.get('q') || '').trim();
  const sort = url.searchParams.get('sort') || 'title';
  const page = clampInt(url.searchParams.get('page'), 1, 1, 100000);
  const limit = clampInt(url.searchParams.get('limit'), 24, 1, 100);
  const offset = (page - 1) * limit;

  const where = [];
  const args = [];
  const from = section
    ? 'FROM works w JOIN work_sections ws ON ws.work_id = w.id'
    : 'FROM works w';
  if (section) { where.push('ws.section = ?'); args.push(section); }
  if (q) {
    where.push('(w.title_ar LIKE ? OR w.title_en LIKE ? OR w.title_original LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql =
    sort === 'updated' ? 'ORDER BY w.updated_at DESC' :
    sort === 'year' ? 'ORDER BY w.year DESC NULLS LAST' :
    sort === 'rating' ? 'ORDER BY w.rating DESC NULLS LAST' :
    'ORDER BY COALESCE(w.title_ar, w.title_en, w.title_original) ASC';

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n ${from} ${whereSql}`).bind(...args).first();
  const { results } = await env.DB.prepare(
    `SELECT w.* ${from} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
  ).bind(...args, limit, offset).all();

  return json({
    ok: true,
    page, limit, total: total.n, pages: Math.ceil(total.n / limit),
    items: results.map(rowToWork),
  });
}

async function getWork(env, id) {
  const work = await env.DB.prepare('SELECT * FROM works WHERE id = ?').bind(id).first();
  if (!work) return err(404, 'not_found', 'no such work');
  const [ext, seasons, chapters, episodes, sections, related] = await Promise.all([
    env.DB.prepare('SELECT source_id, external_work_id, url, confidence FROM work_external_ids WHERE work_id = ?').bind(id).all(),
    env.DB.prepare('SELECT id, number, title, year, episodes_count FROM seasons WHERE work_id = ? ORDER BY number').bind(id).all(),
    env.DB.prepare('SELECT COUNT(*) AS n, MAX(number) AS latest FROM chapters WHERE work_id = ?').bind(id).first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM episodes WHERE work_id = ?').bind(id).first(),
    env.DB.prepare('SELECT section FROM work_sections WHERE work_id = ?').bind(id).all(),
    env.DB.prepare(
      'SELECT r.related_work_id, r.kind, r.note, w.title_ar, w.title_en, w.section FROM work_relations r JOIN works w ON w.id = r.related_work_id WHERE r.work_id = ?'
    ).bind(id).all(),
  ]);
  return json({
    ok: true,
    work: rowToWork(work),
    sections: sections.results.map((s) => s.section),
    external_ids: ext.results,
    seasons: seasons.results,
    chapter_stats: chapters,
    episode_stats: episodes,
    related: related.results,
  });
}

async function workChapters(env, id, url) {
  const limit = clampInt(url.searchParams.get('limit'), 500, 1, 2000);
  const { results } = await env.DB.prepare(
    'SELECT number, title, page_count, source_id, availability, updated_at FROM chapters WHERE work_id = ? ORDER BY number DESC LIMIT ?'
  ).bind(id, limit).all();
  return json({ ok: true, work_id: id, count: results.length, chapters: results });
}

async function chapterPages(env, id, number) {
  const ch = await env.DB.prepare('SELECT id, number, page_count, availability FROM chapters WHERE work_id = ? AND number = ?').bind(id, number).first();
  if (!ch) return err(404, 'not_found', 'no such chapter');
  const { results } = await env.DB.prepare('SELECT idx, url FROM pages WHERE chapter_id = ? ORDER BY idx').bind(ch.id).all();
  return json({ ok: true, chapter: ch, pages: results });
}

async function workEpisodes(env, id) {
  const { results } = await env.DB.prepare(
    'SELECT id, season_id, number, title, description, air_date, duration, thumb_url FROM episodes WHERE work_id = ? ORDER BY number LIMIT 2000'
  ).bind(id).all();
  const vids = await env.DB.prepare(
    'SELECT episode_id, provider, url, type, quality, licensed, status FROM media_sources_video WHERE work_id = ?'
  ).bind(id).all();
  return json({ ok: true, work_id: id, count: results.length, episodes: results, video_sources: vids.results });
}

async function search(env, url) {
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) return err(400, 'bad_request', 'q is required');
  const limit = clampInt(url.searchParams.get('limit'), 20, 1, 50);
  const like = `%${q}%`;
  const { results } = await env.DB.prepare(
    `SELECT * FROM works
     WHERE title_ar LIKE ? OR title_en LIKE ? OR title_original LIKE ?
     ORDER BY (CASE WHEN title_ar = ? THEN 0 WHEN title_en = ? THEN 1 ELSE 2 END), rating DESC NULLS LAST
     LIMIT ?`
  ).bind(like, like, like, q, q, limit).all();
  return json({ ok: true, q, count: results.length, items: results.map(rowToWork) });
}

async function home(env) {
  const [recent, updated, bySection] = await Promise.all([
    env.DB.prepare('SELECT * FROM works ORDER BY created_at DESC LIMIT 12').all(),
    env.DB.prepare('SELECT * FROM works ORDER BY updated_at DESC LIMIT 12').all(),
    env.DB.prepare('SELECT section, COUNT(*) AS n FROM work_sections GROUP BY section').all(),
  ]);
  return json({
    ok: true,
    recently_added: recent.results.map(rowToWork),
    recently_updated: updated.results.map(rowToWork),
    sections: bySection.results,
  });
}

// Identity resolution: source_id + external_work_id first, then ISBN, then canonical URL.
async function identityResolve(env, body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length) return err(400, 'bad_request', 'items[] required');
  if (items.length > 500) return err(400, 'too_many', 'max 500 per call');
  const out = [];
  for (const it of items) {
    let hit = null;
    let matched_by = null;
    if (it.source_id && it.external_work_id) {
      hit = await env.DB.prepare(
        'SELECT work_id FROM work_external_ids WHERE source_id = ? AND external_work_id = ?'
      ).bind(it.source_id, it.external_work_id).first();
      if (hit) matched_by = 'source_id+external_work_id';
    }
    if (!hit && it.isbn13) {
      hit = await env.DB.prepare('SELECT id AS work_id FROM works WHERE isbn13 = ?').bind(it.isbn13).first();
      if (hit) matched_by = 'isbn13';
    }
    if (!hit && it.canonical_url) {
      hit = await env.DB.prepare('SELECT id AS work_id FROM works WHERE canonical_url = ?').bind(it.canonical_url).first();
      if (hit) matched_by = 'canonical_url';
    }
    out.push({ ...it, decision: hit ? 'existing' : 'new', work_id: hit?.work_id ?? null, matched_by });
  }
  return json({ ok: true, resolved: out });
}

const visitor = (req) => (req.headers.get('x-visitor-id') || '').slice(0, 64) || null;

async function progress(env, req, url) {
  const v = visitor(req);
  if (!v) return err(400, 'bad_request', 'x-visitor-id header required');
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT work_id, kind, chapter_no, episode_no, position, updated_at FROM user_progress WHERE visitor_id = ? ORDER BY updated_at DESC LIMIT 100'
    ).bind(v).all();
    return json({ ok: true, items: results });
  }
  const b = await req.json().catch(() => null);
  if (!b?.work_id) return err(400, 'bad_request', 'work_id required');
  await env.DB.prepare(
    `INSERT INTO user_progress (visitor_id, work_id, kind, chapter_no, episode_no, position, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(visitor_id, work_id) DO UPDATE SET
       kind=excluded.kind, chapter_no=excluded.chapter_no, episode_no=excluded.episode_no,
       position=excluded.position, updated_at=excluded.updated_at`
  ).bind(v, b.work_id, b.kind || 'read', b.chapter_no ?? null, b.episode_no ?? null, b.position ?? 0, nowIso()).run();
  return json({ ok: true, saved: true });
}

async function favorites(env, req) {
  const v = visitor(req);
  if (!v) return err(400, 'bad_request', 'x-visitor-id header required');
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT f.work_id, f.created_at, w.title_ar, w.title_en, w.cover_url, w.section
       FROM favorites f JOIN works w ON w.id = f.work_id WHERE f.visitor_id = ? ORDER BY f.created_at DESC`
    ).bind(v).all();
    return json({ ok: true, items: results });
  }
  const b = await req.json().catch(() => null);
  if (!b?.work_id) return err(400, 'bad_request', 'work_id required');
  if (req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM favorites WHERE visitor_id = ? AND work_id = ?').bind(v, b.work_id).run();
    return json({ ok: true, removed: true });
  }
  await env.DB.prepare('INSERT OR IGNORE INTO favorites (visitor_id, work_id) VALUES (?, ?)').bind(v, b.work_id).run();
  return json({ ok: true, added: true });
}

async function adminLogin(env, req) {
  const b = await req.json().catch(() => null);
  if (!b?.username || !b?.password) return err(400, 'bad_request', 'username and password required');
  const u = await env.DB.prepare('SELECT * FROM admin_users WHERE username = ?').bind(b.username).first();
  if (!u) return err(401, 'unauthorized', 'bad credentials');
  const hash = await sha256Hex(`${u.salt}:${b.password}`);
  if (hash !== u.password_hash) return err(401, 'unauthorized', 'bad credentials');
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const exp = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  await env.DB.prepare('INSERT INTO sessions (id, admin_id, expires_at) VALUES (?, ?, ?)').bind(token, u.id, exp).run();
  await env.DB.prepare('UPDATE admin_users SET last_login = ? WHERE id = ?').bind(nowIso(), u.id).run();
  return json({ ok: true, token, expires_at: exp });
}

async function requireAdmin(env, req) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(token).first();
  if (!s) return null;
  if (new Date(s.expires_at).getTime() < Date.now()) return null;
  return s;
}

async function adminOverview(env, req) {
  const s = await requireAdmin(env, req);
  if (!s) return err(401, 'unauthorized', 'admin session required');
  const one = async (sql) => (await env.DB.prepare(sql).first())?.n ?? 0;
  return json({
    ok: true,
    totals: {
      works: await one('SELECT COUNT(*) AS n FROM works'),
      anime: await one("SELECT COUNT(*) AS n FROM works WHERE section = 'anime'"),
      movies: await one("SELECT COUNT(*) AS n FROM works WHERE section = 'movies'"),
      series: await one("SELECT COUNT(*) AS n FROM works WHERE section = 'series'"),
      episodes: await one('SELECT COUNT(*) AS n FROM episodes'),
      chapters: await one('SELECT COUNT(*) AS n FROM chapters'),
      pages: await one('SELECT COUNT(*) AS n FROM pages'),
      missing_covers: await one("SELECT COUNT(*) AS n FROM works WHERE cover_url IS NULL OR cover_url = ''"),
      missing_metadata: await one('SELECT COUNT(*) AS n FROM works WHERE title_ar IS NULL'),
      failed_jobs: await one("SELECT COUNT(*) AS n FROM sync_jobs WHERE status = 'failed'"),
    },
    sources: (await env.DB.prepare('SELECT id, kind, name, enabled, health, last_ok_at FROM media_sources').all()).results,
    recent_jobs: (await env.DB.prepare('SELECT id, kind, status, started_at, finished_at, processed, failed FROM sync_jobs ORDER BY created_at DESC LIMIT 10').all()).results,
  });
}

// ---- router ---------------------------------------------------------------

async function adminWorks(env, req, url) {
  const s = await requireAdmin(env, req);
  if (!s) return err(401, 'unauthorized', 'admin session required');
  const q = (url.searchParams.get('q') || '').trim();
  const filter = url.searchParams.get('filter') || '';
  const limit = clampInt(url.searchParams.get('limit'), 100, 1, 500);

  const where = [];
  const args = [];
  if (q) {
    where.push('(w.title_ar LIKE ? OR w.title_en LIKE ? OR w.id LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like);
  }
  const inner = `
    SELECT w.id, w.section, COALESCE(w.title_ar, w.title_en, w.id) AS title,
           w.chapters_count AS declared, w.updated_at, w.cover_url, w.episodes_source,
           (SELECT COALESCE(MAX(c.number), 0) FROM chapters c WHERE c.work_id = w.id) AS latest_chapter,
           (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id) AS chapters,
           (SELECT COUNT(*) FROM episodes e WHERE e.work_id = w.id) AS episodes
    FROM works w
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;

  const outer = [];
  if (filter === 'drift') outer.push('latest_chapter < COALESCE(declared, 0)');
  if (filter === 'missing_eps') outer.push("section = 'anime' AND episodes = 0");
  if (filter === 'no_source') outer.push("COALESCE(episodes_source, '') = 'none'");
  if (filter === 'no_cover') outer.push("(cover_url IS NULL OR cover_url = '')");
  const outerSql = outer.length ? 'WHERE ' + outer.join(' AND ') : '';

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${inner}) t ${outerSql}`).bind(...args).first();
  const { results } = await env.DB.prepare(
    `SELECT * FROM (${inner}) t ${outerSql}
     ORDER BY (COALESCE(declared,0) - latest_chapter) DESC, episodes ASC, title ASC LIMIT ?`
  ).bind(...args, limit).all();

  const items = results.map((r) => {
    const drift = (r.declared ?? 0) - (r.latest_chapter ?? 0);
    let status = 'ok';
    if ((r.section === 'anime' && r.episodes === 0) || (r.declared && !r.latest_chapter)) status = 'missing';
    else if (drift > 0) status = 'review';
    return { ...r, drift, status };
  });
  return json({ ok: true, total: total.n, count: items.length, items });
}

async function adminSourceDiff(env, req, url) {
  const s = await requireAdmin(env, req);
  if (!s) return err(401, 'unauthorized', 'admin session required');
  const filter = url.searchParams.get('filter') || 'has_source';
  const q = (url.searchParams.get('q') || '').trim();
  const limit = clampInt(url.searchParams.get('limit'), 200, 1, 500);

  const where = [];
  const args = [];
  if (q) {
    where.push('(w.title_ar LIKE ? OR w.title_en LIKE ? OR w.id LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like);
  }
  if (filter === 'has_source') where.push("w.read_source_json IS NOT NULL AND w.read_source_json <> 'null'");
  if (filter === 'no_source') where.push("(w.read_source_json IS NULL OR w.read_source_json = 'null')");

  const inner = `
    SELECT w.id, w.section, COALESCE(w.title_ar, w.title_en, w.id) AS title,
           w.chapters_count AS declared, w.read_source_json,
           COALESCE((SELECT MAX(c.number) FROM chapters c WHERE c.work_id = w.id), r.ours_latest) AS ours_latest,
           r.ours_latest AS importer_latest,
           r.source_latest, r.source_name, r.last_added_at,
           (SELECT COUNT(*) FROM episodes e WHERE e.work_id = w.id) AS episodes
    FROM works w LEFT JOIN repo_state r ON r.work_id = w.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${inner}) t`).bind(...args).first();
  const { results } = await env.DB.prepare(
    `SELECT * FROM (${inner}) t
     ORDER BY (COALESCE(declared,0) - COALESCE(ours_latest,0)) DESC, title ASC LIMIT ?`
  ).bind(...args, limit).all();

  const items = results.map((r) => {
    const hasSource = !!r.read_source_json && r.read_source_json !== 'null';
    const gap = (r.declared ?? 0) - (r.ours_latest ?? 0);
    let status = 'ok';
    if (!hasSource) status = 'no-source';
    else if (r.ours_latest == null) status = 'missing';
    else if (gap > 0) status = 'behind';
    return { ...r, has_source: hasSource, gap, status };
  });

  const { results: metaRows } = await env.DB.prepare('SELECT key, value FROM repo_meta').all();
  const meta = Object.fromEntries(metaRows.map((m) => [m.key, m.value]));
  const behind = items.filter((i) => i.status === 'behind').length;
  return json({ ok: true, total: total.n, count: items.length, behind_in_page: behind, meta, items });
}

async function adminSync(env, req, url) {
  const s = await requireAdmin(env, req);
  if (!s) return err(401, 'unauthorized', 'admin session required');
  const action = url.pathname.split('/').pop();

  if (action === 'run' && req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    const allowed = ['metadata', 'episodes', 'covers', 'availability', 'series', 'repo_state'];
    const kind = body?.kind;
    if (kind && !allowed.includes(kind)) return err(400, 'bad_request', `kind must be one of ${allowed.join(', ')}`);
    const result = await runDueJobs(env, kind || null, true);
    return json({ ok: true, ...result });
  }
  if (action === 'pause' && req.method === 'POST') {
    await env.DB.prepare("INSERT INTO sync_jobs (id, kind, status) VALUES (?, 'manual', 'paused')").bind(crypto.randomUUID()).run();
    return json({ ok: true, paused: true });
  }
  if (action === 'resume' && req.method === 'POST') {
    await env.DB.prepare("DELETE FROM sync_jobs WHERE status = 'paused'").run();
    return json({ ok: true, paused: false });
  }
  if (action === 'jobs') {
    const { results } = await env.DB.prepare(
      'SELECT id, kind, status, started_at, finished_at, processed, failed, error FROM sync_jobs ORDER BY created_at DESC LIMIT 30'
    ).all();
    return json({ ok: true, jobs: results });
  }
  if (action === 'logs') {
    const { results } = await env.DB.prepare(
      'SELECT ts, level, source_id, work_id, message FROM sync_logs ORDER BY id DESC LIMIT 100'
    ).all();
    return json({ ok: true, logs: results });
  }
  return err(404, 'not_found', 'unknown sync action');
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDueJobs(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    try {
      if (p === '/health') return health(env);
      if (p === '/v1/sections') return sections(env);
      if (p === '/v1/works') return listWorks(env, url);
      if (p === '/v1/search') return search(env, url);
      if (p === '/v1/home') return home(env);
      if (p === '/v1/progress') return progress(env, req, url);
      if (p === '/v1/favorites') return favorites(env, req);
      if (p === '/v1/admin/login' && req.method === 'POST') return adminLogin(env, req);
      if (p === '/admin' || p === '/admin/' || p === '/admin/index.html') {
        return new Response(adminHtml, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-frame-options': 'DENY',
            'referrer-policy': 'no-referrer',
          },
        });
      }
      if (p === '/v1/admin/works') return adminWorks(env, req, url);
      if (p === '/v1/admin/source-diff') return adminSourceDiff(env, req, url);
      if (p === '/v1/admin/overview') return adminOverview(env, req);
      if (p.startsWith('/v1/admin/sync/')) return adminSync(env, req, url);
      if (p === '/v1/identity/resolve' && req.method === 'POST') {
        return identityResolve(env, await req.json().catch(() => null));
      }

      let m = p.match(/^\/v1\/works\/([^/]+)$/);
      if (m) return getWork(env, decodeURIComponent(m[1]));
      m = p.match(/^\/v1\/works\/([^/]+)\/chapters$/);
      if (m) return workChapters(env, decodeURIComponent(m[1]), url);
      m = p.match(/^\/v1\/works\/([^/]+)\/chapters\/([0-9.]+)$/);
      if (m) return chapterPages(env, decodeURIComponent(m[1]), parseFloat(m[2]));
      m = p.match(/^\/v1\/works\/([^/]+)\/episodes$/);
      if (m) return workEpisodes(env, decodeURIComponent(m[1]));

      return err(404, 'not_found', `no route for ${p}`);
    } catch (e) {
      return err(500, 'internal', String(e && e.message ? e.message : e));
    }
  },
};
