/**
 * KIRA Universe admin API — a Cloudflare Worker.
 *
 * Reads the library straight from the published repo, and never writes anything
 * itself: a write is a command handed to the GitHub workflow, which applies it
 * with its own token. The only GitHub credential here can do exactly one thing,
 * trigger that workflow (fine-grained token, Actions: write, this repo only).
 *
 *   POST /api/login            {key}                     -> {token}  (12 hours)
 *   GET  /api/health
 *   GET  /api/stats
 *   GET  /api/works            ?q=&section=&status=&limit=&offset=
 *   GET  /api/works/:id
 *   GET  /api/quality
 *   GET  /api/import/log
 *   GET  /api/export
 *   POST /api/command          {command, payload}         -> dispatches the workflow
 *
 * Secrets: ADMIN_KEY (the admin key), GH_TOKEN (Actions: write on this repo).
 * Vars:    REPO, BRANCH, ALLOWED_ORIGIN.
 */

const RAW = 'https://raw.githubusercontent.com';
const API = 'https://api.github.com';
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const CACHE_SECONDS = 60;

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
};

async function issueToken(env) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const sig = await hmac(env.ADMIN_KEY, `kira-universe-admin:${exp}`);
  return `${exp}.${b64url(sig)}`;
}

async function verifyToken(env, token) {
  const [exp, sig] = String(token || '').split('.');
  if (!exp || !sig) return false;
  if (Number(exp) * 1000 < Date.now()) return false;
  const expected = await hmac(env.ADMIN_KEY, `kira-universe-admin:${exp}`);
  return sameBytes(expected, fromB64url(sig));
}

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });

const cors = (env) => ({
  'access-control-allow-origin': env.ALLOWED_ORIGIN || 'https://kiraorganization.github.io',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-max-age': '86400',
});

/* ------------------------------------------------------------------ repo reads */
async function readRepoFile(env, path) {
  const url = `${RAW}/${env.REPO}/${env.BRANCH || 'main'}/${path}`;
  const cache = caches.default;
  const cacheKey = new Request(url, { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return hit.json();
  const res = await fetch(url, { headers: { 'user-agent': 'kira-universe-admin' }, cf: { cacheTtl: CACHE_SECONDS } });
  if (!res.ok) throw new Error(`${path}: http-${res.status}`);
  const body = await res.text();
  await cache.put(cacheKey, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${CACHE_SECONDS}` } }));
  return JSON.parse(body);
}

async function loadLibrary(env) {
  const out = {};
  await Promise.all(
    SECTIONS.map(async (section) => {
      try {
        out[section] = await readRepoFile(env, `library/${section}.json`);
      } catch {
        out[section] = [];
      }
    }),
  );
  return out;
}

const norm = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();

function filterWorks(library, { q, section, status }) {
  const needle = norm(q);
  const rows = [];
  for (const [name, works] of Object.entries(library)) {
    if (section && section !== name) continue;
    for (const work of works) {
      if (status && String(work.status || '') !== status) continue;
      if (needle) {
        const haystack = norm([work.title_arabic, work.title_english, work.title_original, work.id].filter(Boolean).join(' '));
        if (!haystack.includes(needle)) continue;
      }
      rows.push({
        id: work.id,
        section: name,
        title_arabic: work.title_arabic || null,
        title_english: work.title_english || null,
        cover_url: work.cover_url || null,
        status: work.status || null,
        chapters: work.chapters || 0,
        latest_chapter: work.latest_chapter || 0,
        read_source: work.read_source || null,
      });
    }
  }
  return rows;
}

/* ---------------------------------------------------------------- the command */
async function dispatchCommand(env, command) {
  // an empty command means "run the importer": the workflow's sync job is the
  // one that runs when no command is supplied
  const inputs = command === null ? { command: '' } : { command: JSON.stringify(command) };
  const url = `${API}/repos/${env.REPO}/actions/workflows/admin-import.yml/dispatches`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': 'kira-universe-admin',
    },
    body: JSON.stringify({ ref: env.BRANCH || 'main', inputs }),
  });
  if (res.status === 204) return { ok: true, queued: true, run: `https://github.com/${env.REPO}/actions/workflows/admin-import.yml` };
  const text = await res.text();
  return { ok: false, status: res.status, error: text.slice(0, 400) };
}


/* --------------------------------------------------------- identity guard */
const normTitle = (value) =>
  String(value || '')
    .normalize('NFKC')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * A write must not create a second row for a work we already have.
 * Checked here, in the server, so every client (panel, agents, cron) is covered.
 */
async function identityConflict(env, command) {
  const name = String(command?.command || '');
  if (!['work.add', 'work.source'].includes(name)) return null;
  const library = await loadLibrary(env);
  const incoming = name === 'work.add' ? command.payload?.work || {} : {};
  const incomingSlug = String(incoming.read_source?.slug || command.payload?.slug || '');
  const incomingId = String(incoming.id || command.payload?.id || '');
  const incomingTitle = normTitle(incoming.title_arabic || incoming.title_english || incoming.title_original);

  for (const [section, works] of Object.entries(library)) {
    for (const work of works) {
      const slug = String(work.read_source?.slug || '');
      const aliases = (work.aliases || []).map((a) => String(a).toLowerCase());
      if (incomingId && String(work.id) === incomingId) {
        return { status: 409, existing: work.id, section, reason: 'id-exists' };
      }
      if (incomingSlug && (slug === incomingSlug || aliases.includes(incomingSlug.toLowerCase()))) {
        return { status: 409, existing: work.id, section, reason: 'slug-exists' };
      }
      if (incomingTitle && normTitle(work.title_arabic || work.title_english || work.title_original) === incomingTitle) {
        return { status: 409, existing: work.id, section, reason: 'title-exists' };
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------- the router */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const headers = cors(env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    try {
      if (path === '/api/health') return json({ ok: true, at: new Date().toISOString() }, 200, headers);

      if (path === '/api/login' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const given = String(body.key || '');
        if (!env.ADMIN_KEY || !given) return json({ error: 'key-required' }, 400, headers);
        const ok = sameBytes(await hmac(env.ADMIN_KEY, 'compare'), await hmac(given, 'compare'));
        if (!ok) return json({ error: 'bad-key' }, 401, headers);
        return json({ token: await issueToken(env), expiresIn: TOKEN_TTL_SECONDS }, 200, headers);
      }

      const auth = request.headers.get('authorization') || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!(await verifyToken(env, token))) return json({ error: 'unauthorised' }, 401, headers);

      if (path === '/api/stats') {
        const [index, chapters] = await Promise.all([readRepoFile(env, 'library/index.json').catch(() => ({})), readRepoFile(env, 'chapters.json').catch(() => ({}))]);
        return json({ index, chapterEntries: Object.keys(chapters).length }, 200, headers);
      }

      if (path === '/api/works') {
        const library = await loadLibrary(env);
        const all = filterWorks(library, {
          q: url.searchParams.get('q') || '',
          section: url.searchParams.get('section') || '',
          status: url.searchParams.get('status') || '',
        });
        const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200);
        const offset = Number(url.searchParams.get('offset') || 0);
        return json({ total: all.length, limit, offset, works: all.slice(offset, offset + limit) }, 200, headers);
      }

      if (path.startsWith('/api/works/')) {
        const id = decodeURIComponent(path.slice('/api/works/'.length));
        const [library, chapters] = await Promise.all([loadLibrary(env), readRepoFile(env, 'chapters.json').catch(() => ({}))]);
        for (const [section, works] of Object.entries(library)) {
          const work = works.find((w) => String(w.id) === id);
          if (!work) continue;
          const slug = work.read_source?.slug;
          return json({ work: { ...work, section }, chapters: slug ? chapters[slug] || null : null }, 200, headers);
        }
        return json({ error: 'not-found' }, 404, headers);
      }

      if (path === '/api/quality') return json(await readRepoFile(env, 'admin/quality.json').catch(() => ({ totals: {}, items: [] })), 200, headers);
      if (path === '/api/import/log') return json(await readRepoFile(env, 'admin/import-log.json').catch(() => ({ runs: [], errors: [] })), 200, headers);

      if (path === '/api/export') {
        const [library, chapters] = await Promise.all([loadLibrary(env), readRepoFile(env, 'chapters.json').catch(() => ({}))]);
        return json({ app: 'kira-universe', exportedAt: new Date().toISOString(), library, chapters }, 200, {
          ...headers,
          'content-disposition': `attachment; filename="kira-universe-export-${new Date().toISOString().slice(0, 10)}.json"`,
        });
      }

      if (path === '/api/command' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body?.command) return json({ error: 'command-required' }, 400, headers);
        const conflict = await identityConflict(env, body);
        if (conflict) return json({ error: 'duplicate', ...conflict }, 409, headers);
        const result = await dispatchCommand(env, { command: body.command, payload: body.payload || {} });
        return json(result, result.ok ? 202 : 502, headers);
      }

      return json({ error: 'not-found', path }, 404, headers);
    } catch (error) {
      return json({ error: 'server-error', message: String(error?.message || error) }, 500, headers);
    }
  },

  /**
   * Cron trigger: nothing to dispatch.
   *
   * This used to call dispatchCommand(env, null), which sent the workflow an empty
   * command and so ran a normal 20-work importer pass on every cron pulse. Those
   * passes queued behind the same concurrency group as the real admin commands and
   * made a real run look like a silent no-op, so the pulse now does nothing.
   */
  async scheduled() {
    return { ok: true, skipped: true, reason: 'cron-noop' };
  },
};
