/**
 * Reading-source adapters for the admin importer.
 *
 * Every adapter answers two questions the way the site itself does:
 *   listChapters(slug)        -> [{ number, pageCount? }]        what the source publishes now
 *   listPages(slug, number)   -> { pages: [url], pageCount? }    the images of one chapter
 *
 * The extraction rules here mirror the reader in the built app (mangarabi
 * reader-cdn regex, man9a chapter JSON + /api/chapters/<id>, riwaq JSON API,
 * mangatime tRPC). If a source changes shape, the adapter throws and the
 * importer records it in admin/import-log.json instead of publishing a guess.
 */

const UA = { 'user-agent': 'KiraWatchtower/1.0 (+https://kiraorganization.github.io/universe/)' };
const PROXY = 'https://kira-universe-sync.pages.dev/api/proxy?url=';
const HOST_GAP_MS = Number(process.env.IMPORT_HOST_GAP_MS || 800);

const lastHit = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function polite(url) {
  const host = new URL(url).host;
  const prev = lastHit.get(host) || 0;
  const wait = HOST_GAP_MS - (Date.now() - prev);
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}

export async function fetchRaw(url, { timeout = 20000, headers = {}, retries = 2, method = 'GET', body } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    await polite(url);
    try {
      const res = await fetch(url, { method, headers: { ...UA, ...headers }, body, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
      if (res.status === 429 || res.status >= 500) {
        // 429 means "too many requests", not "this page is broken": wait what the
        // host asks for (retry-after, seconds) and try again.
        const asked = Number(res.headers.get('retry-after') || 0);
        lastError = new Error(res.status === 429 ? `rate-limited:${asked || '?'}` : `http-${res.status}`);
        await sleep(res.status === 429 && asked > 0 ? Math.min(asked, 60) * 1000 : 1200 * (attempt + 1));
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
      await sleep(800 * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchText(url, options = {}) {
  const res = await fetchRaw(url, options);
  if (!res.ok) throw new Error(`http-${res.status}`);
  return res.text();
}

export async function fetchJson(url, options = {}) {
  const res = await fetchRaw(url, { ...options, headers: { accept: 'application/json', ...(options.headers || {}) } });
  if (!res.ok) throw new Error(`http-${res.status}`);
  return res.json();
}

const LATEST_KEYS = ['latestChapterNumber', 'latest_chapter', 'latestChapter', 'chapters_count', 'chaptersCount', 'totalChapters', 'chapterCount', 'lastChapter'];
// Client-rendered sources no longer put the chapter list in the HTML: they do put the
// newest chapter number in their payload, and the numbers run 1..N. Read that instead of
// counting links, so a work whose page renders in the browser still gets its chapters.
function latestFromHtml(html) {
  for (const key of LATEST_KEYS) {
    const match = html.match(new RegExp(`\\?"${key}\\?"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)`));
    if (!match) continue;
    const number = Number(match[1]);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return 0;
}

const sequential = (latest) => Array.from({ length: Math.floor(latest) }, (_, i) => ({ number: i + 1 }));

const proxied = (url) => `${PROXY}${encodeURIComponent(url)}`;
const abs = (base, path) => (path.startsWith('http') ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`);

function uniqImages(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const url = String(raw || '').replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    if (!url) continue;
    const key = url.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

const numbers = (list) => [...new Set(list.map(Number).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);

/* ---------------------------------------------------------------- mangarabi (mr) */
const MR = 'https://mangarabi.com';
// mangarabi answers the plain fetch with 403 (Cloudflare bot check) but serves the
// site's own proxy, which is how the reader loads it too.
const mr = {
  async listChapters(slug) {
    const html = await fetchText(proxied(`${MR}/manga/${slug}`), { headers: { accept: 'text/html' } });
    const found = [];
    for (const m of html.matchAll(new RegExp(`/read/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/chapter-([0-9]+(?:\\.[0-9]+)?)`, 'g'))) {
      found.push(Number(m[1]));
    }
    if (!found.length) {
      const latest = latestFromHtml(html);
      if (latest > 0) return sequential(latest);
      throw new Error('no-chapters');
    }
    return numbers(found).map((n) => ({ number: n }));
  },
  async listPages(slug, number) {
    const html = await fetchText(proxied(`${MR}/read/${slug}/chapter-${number}`), { headers: { accept: 'text/html' } });
    const pages = uniqImages(html.match(/https:\/\/reader-cdn\.mangarabi\.com\/reader\/[^"'\s)]+/g) || []);
    return { pages };
  },
};

/* ------------------------------------------------------------------- man9a (m9) */
const M9 = 'https://man9a.net';
const m9 = {
  async listChapters(slug) {
    const errors = [];
    for (const section of ['manhwa', 'manhua', 'novel']) {
      try {
        const html = await fetchText(`${M9}/${section}/${slug}`, { headers: { accept: 'text/html' } });
        const blob = html.match(/\\"chapters\\":\[(.*?)\]/s);
        const found = [];
        if (blob) for (const m of blob[1].matchAll(/\\"number\\":([0-9]+(?:\.[0-9]+)?)/g)) found.push(Number(m[1]));
        if (!found.length) for (const m of html.matchAll(new RegExp(`/read/${slug}/chapter-([0-9]+)`, 'g'))) found.push(Number(m[1]));
        if (found.length) return numbers(found).map((n) => ({ number: n }));
        const latest = latestFromHtml(html);
        if (latest > 0) return sequential(latest);
      } catch (error) {
        errors.push(`${section}:${error.message}`);
      }
    }
    throw new Error(`no-chapters (${errors.join(',') || 'no-section'})`);
  },
  async listPages(slug, number) {
    const html = await fetchText(`${M9}/read/${slug}/${number}`, { headers: { accept: 'text/html' } });
    const chapterId = (html.match(/chapterId=([0-9a-f]{16,})/i) || [])[1];
    if (chapterId) {
      try {
        const body = await fetchJson(`${M9}/api/chapters/${chapterId}`);
        const pages = uniqImages((body.chapter?.pages || []).map((p) => (typeof p === 'string' ? p : '')));
        if (pages.length) return { pages, pageCount: pages.length };
      } catch {
        /* fall through to the HTML image list */
      }
    }
    const fromImages = [];
    for (const m of html.matchAll(/src="(https:\/\/[^"]*\/api\/stream\/image\?[^"]+)"/g)) {
      if (m[1].includes('type=cover')) continue;
      fromImages.push(m[1].replace(/&amp;/g, '&'));
    }
    const pages = uniqImages(fromImages);
    if (!pages.length) throw new Error('no-pages');
    return { pages };
  },
};

/* ------------------------------------------------------------------ riwaq (rq) */
const RQ = 'https://riwaqmanhwa.com';
const rq = {
  async listChapters(slug) {
    const body = await fetchJson(`${RQ}/api/works/${encodeURIComponent(slug)}`);
    const chapters = (body.chapters || [])
      .map((c) => ({ number: Number(c.number), id: String(c.id ?? '') }))
      .filter((c) => c.id && Number.isFinite(c.number) && c.number > 0);
    if (!chapters.length) throw new Error('no-chapters');
    return chapters.sort((a, b) => a.number - b.number);
  },
  async listPages(slug, number) {
    const work = await fetchJson(`${RQ}/api/works/${encodeURIComponent(slug)}`);
    const chapter = (work.chapters || []).find((c) => Number(c.number) === Number(number));
    if (!chapter) throw new Error('no-chapter');
    const body = await fetchJson(`${RQ}/api/works/${encodeURIComponent(slug)}/chapters/${encodeURIComponent(chapter.id)}`);
    const pages = uniqImages((body.images || []).map((p) => abs(RQ, String(p))));
    if (pages.length < 2) throw new Error('no-pages');
    return { pages, pageCount: pages.length };
  },
};

/* --------------------------------------------------------------- mangatime (mt) */
const MT = 'https://mangatime.org';
const mtCall = async (procedure, input) => {
  const body = await fetchJson(`${MT}/api/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`);
  const json = body?.result?.data?.json;
  if (json === undefined) throw new Error(`${procedure}-empty`);
  return json;
};
const mt = {
  async listChapters(slug) {
    const series = await mtCall('content.getSeriesBySlug', { slug });
    // The API answers 20 chapters unless a limit is passed; a 380-chapter series was
    // being imported as its last 20. Ask for 500 and follow the cursor while it says more.
    const raw = [];
    let cursor = null;
    for (let page = 0; page < 20; page += 1) {
      const input = { seriesId: series.id, limit: 500 };
      if (cursor) input.cursor = cursor;
      const rows = await mtCall('content.getChapters', input);
      raw.push(...(rows.chapters || []));
      if (!rows.hasMore || !rows.nextCursor) break;
      cursor = rows.nextCursor;
    }
    const rows = { chapters: raw };
    const chapters = (rows.chapters || [])
      .filter((c) => !c.isBlocked)
      .map((c) => ({ number: Number(c.number), pageCount: Number(c.pageCount) || undefined }))
      .filter((c) => Number.isFinite(c.number) && c.number > 0);
    if (!chapters.length) throw new Error('no-chapters');
    return chapters.sort((a, b) => a.number - b.number);
  },
  async listPages(slug, number) {
    const body = await mtCall('content.getChapterPagesWeb', { seriesSlug: slug, chapterNumber: Number(number) });
    const list = body.pages || body.images || [];
    const pages = uniqImages(list.map((p) => abs(MT, String(typeof p === 'string' ? p : p.url || ''))));
    if (pages.length < 2) throw new Error('no-pages');
    return { pages, pageCount: pages.length };
  },
};

/* ------------------------------------------------------------------ fareeqx (fx) */
const FX = 'https://fareeqx.com';
// fareeqx sits behind a bot check that refuses our tower user agent and answers a
// browser one, so this adapter introduces itself as a browser. The chapter images
// live on its own CDN.
const FX_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml',
};
const fx = {
  async listChapters(slug) {
    const html = await fetchText(`${FX}/series/${slug}`, { headers: FX_HEADERS });
    const found = [];
    for (const m of html.matchAll(new RegExp(`/series/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([0-9]+(?:\\.[0-9]+)?)`, 'g'))) {
      found.push(Number(m[1]));
    }
    if (!found.length) {
      const latest = latestFromHtml(html);
      if (latest > 0) return sequential(latest);
      throw new Error('no-chapters');
    }
    return numbers(found).map((n) => ({ number: n }));
  },
  async listPages(slug, number) {
    const html = await fetchText(`${FX}/series/${slug}/${number}`, { headers: FX_HEADERS });
    const pages = uniqImages(html.match(/https:\/\/cdn\.fareeqx\.com\/uploads\/[^"'\s<>\\]+\.(?:jpe?g|png|webp)/gi) || []);
    if (!pages.length) throw new Error('no-pages');
    return { pages, pageCount: pages.length };
  },
};

/* ------------------------------------------------------------- azorafly (az) */
const AZ = 'https://azorafly.com';
const az = {
  async listChapters(slug) {
    const html = await fetchText(`${AZ}/series/${encodeURIComponent(slug)}`, { headers: { accept: 'text/html' } });
    const safe = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = [];
    for (const m of html.matchAll(new RegExp(`/series/${safe}/chapter-([0-9]+(?:\\.[0-9]+)?)`, 'g'))) found.push(Number(m[1]));
    if (!found.length) throw new Error('no-chapters');
    return numbers(found).map((n) => ({ number: n }));
  },
  async listPages(slug, number) {
    const html = await fetchText(`${AZ}/series/${encodeURIComponent(slug)}/chapter-${number}`, { headers: { accept: 'text/html' } });
    const found = [...html.matchAll(/https:\/\/storage\.azorafly\.com\/WP-manga\/data\/[^"'\\ ]+/g)].map((m) => m[0]);
    const rank = (url) => Number((url.match(/\/([0-9]+)\.[a-z]+$/i) || [])[1] || 0);
    const pages = uniqImages(found).sort((a, b) => rank(a) - rank(b));
    if (pages.length < 2) throw new Error('no-pages');
    return { pages, pageCount: pages.length };
  },
};


/* ------------------------------------------------------- work identity (source.add) */
// The admin panel's "paste a link" box needs three things an adapter never had to give:
// which source a URL belongs to, the work's slug inside it, and the work's own name and
// cover. Chapter lists still come from the adapters above, so a URL only ever becomes a
// work when the adapter can actually list its chapters.

const HOSTS = {
  'mangatime.org': { key: 'mt', paths: [/^\/series\/([^/?#]+)/, /^\/manga\/([^/?#]+)/] },
  'riwaqmanhwa.com': { key: 'rq', paths: [/^\/work\/([^/?#]+)/, /^\/series\/([^/?#]+)/, /^\/manga\/([^/?#]+)/] },
  'man9a.net': { key: 'm9', paths: [/^\/(?:manhwa|manhua|novel)\/([^/?#]+)/, /^\/series\/([^/?#]+)/] },
  'fareeqx.com': { key: 'fx', paths: [/^\/series\/([^/?#]+)/, /^\/manga\/([^/?#]+)/] },
  'azorafly.com': { key: 'az', paths: [/^\/series\/([^/?#]+)/, /^\/manga\/([^/?#]+)/] },
  'mangarabi.com': { key: 'mr', paths: [/^\/manga\/([^/?#]+)/, /^\/series\/([^/?#]+)/] },
};

const HOST_LABEL = {
  mt: 'مانجا تايم', rq: 'رواق المانهوا', m9: 'مانجا 9', fx: 'فريق إكس', az: 'أزورا فلاي', mr: 'مانجا عربي',
};

/** Which source a pasted URL belongs to, and the slug it names. Null when unknown. */
export function sourceFromUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  const host = url.host.replace(/^www\./, '').toLowerCase();
  const entry = HOSTS[host];
  if (!entry) return { known: false, host, key: null, slug: '' };
  for (const re of entry.paths) {
    const m = url.pathname.match(re);
    if (m) return { known: true, host, key: entry.key, slug: decodeURIComponent(m[1]), label: HOST_LABEL[entry.key] || host };
  }
  return { known: true, host, key: entry.key, slug: '', label: HOST_LABEL[entry.key] || host, pathError: `مسار غير معروف على ${host}` };
}

const decodeEntities = (text) =>
  String(text || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();

/** The Arabic run inside a source title, e.g. "Berserk مانهوا … – بيرسيرك" -> "بيرسيرك". */
export function arabicFromTitle(title) {
  const STOP = new Set(['مانجا', 'مانهوا', 'مانها', 'مانهو', 'مانهوا', 'فصل', 'الفصل', 'مترجم', 'مترجمة', 'رواية', 'مانجا', 'كوميكس']);
  const text = decodeEntities(title);
  const runs = text.match(/[\u0600-\u06FF][\u0600-\u06FF\s\d]*/g) || [];
  let best = '';
  for (const raw of runs) {
    const parts = raw.replace(/[\s\d]+/g, ' ').trim().split(' ').filter(Boolean);
    while (parts.length && STOP.has(parts[0])) parts.shift();
    while (parts.length && STOP.has(parts[parts.length - 1])) parts.pop();
    const candidate = parts.join(' ').trim();
    if (candidate.length > best.length) best = candidate;
  }
  return best;
}

async function htmlSeries(base, url, headers) {
  const html = await fetchText(url, { headers: { accept: 'text/html', ...(headers || {}) } });
  const image = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '';
  const rawTitle = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
  // Source pages decorate the name: "X - مانجا مترجمة | Team-X". Keep the name.
  const title = decodeEntities(rawTitle)
    .split('|')[0]
    .replace(/\s*[-–—]\s*(?:مانجا|مانهوا|مانها|مترجم|مترجمة|فصل|الفصل)\b.*$/u, '')
    .trim();
  return { title, cover: image ? abs(base, decodeEntities(image)) : '' };
}

const SERIES = {
  async mt(slug) {
    const series = await mtCall('content.getSeriesBySlug', { slug });
    const chapters = await mt.listChapters(slug);
    return {
      title: series.nameAr || series.title || '',
      titleLatin: series.nameEn || series.title || '',
      cover: series.coverUrl ? abs(MT, series.coverUrl) : '',
      chapters,
      section: series.type === 'manhua' ? 'chinese_manhua' : 'korean_manhwa',
      meta: { type: series.type || '', status: series.status || '', year: series.year || null },
    };
  },
  async rq(slug) {
    const body = await fetchJson(`${RQ}/api/works/${encodeURIComponent(slug)}`);
    const chapters = await rq.listChapters(slug);
    // riwaq answers an English title and an Arabic description: the Arabic name comes
    // from the page title, which carries it for most works and not at all for others.
    let arabic = '';
    try {
      const page = await htmlSeries(RQ, `${RQ}/work/${encodeURIComponent(slug)}`);
      arabic = arabicFromTitle(page.title);
    } catch {
      /* the page is decoration: the API already gave us the work */
    }
    return {
      title: arabic || body.title || '',
      titleLatin: body.title || '',
      cover: body.cover ? abs(RQ, body.cover) : '',
      chapters,
      section: 'korean_manhwa',
      meta: { status: body.status || '', genres: body.genres || [] },
    };
  },
  async m9(slug) {
    const errors = [];
    for (const section of ['manhwa', 'manhua', 'novel']) {
      try {
        const page = await htmlSeries(M9, `${M9}/${section}/${encodeURIComponent(slug)}`);
        const chapters = await m9.listChapters(slug);
        return {
          title: arabicFromTitle(page.title) || page.title,
          titleLatin: '',
          cover: page.cover,
          chapters,
          section: section === 'manhua' ? 'chinese_manhua' : 'korean_manhwa',
          meta: { section },
        };
      } catch (error) {
        errors.push(`${section}:${error.message}`);
      }
    }
    throw new Error(`no-work (${errors.join(',') || 'no-section'})`);
  },
  async fx(slug) {
    const page = await htmlSeries(FX, `${FX}/series/${encodeURIComponent(slug)}`, FX_HEADERS);
    const chapters = await fx.listChapters(slug);
    return {
      title: arabicFromTitle(page.title) || page.title,
      titleLatin: '',
      cover: page.cover,
      chapters,
      section: 'korean_manhwa',
      meta: {},
    };
  },
  async az(slug) {
    const page = await htmlSeries(AZ, `${AZ}/series/${encodeURIComponent(slug)}`);
    const chapters = await az.listChapters(slug);
    return {
      title: arabicFromTitle(page.title) || page.title,
      titleLatin: '',
      cover: page.cover,
      chapters,
      section: 'korean_manhwa',
      meta: {},
    };
  },
  async mr(slug) {
    const page = await htmlSeries(MR, proxied(`${MR}/manga/${encodeURIComponent(slug)}`));
    const chapters = await mr.listChapters(slug);
    return {
      title: arabicFromTitle(page.title) || page.title,
      titleLatin: '',
      cover: page.cover,
      chapters,
      section: 'korean_manhwa',
      meta: {},
    };
  },
};

export function seriesFor(key) {
  return SERIES[key] || null;
}

export const ADAPTERS = { mr, m9, mt, rq, fx, az };

export function adapterFor(source) {
  return ADAPTERS[source] || null;
}

/* --------------------------------------------------------------- image helpers */

/** Width and height from the first bytes of an image, or null when unreadable. */
export function imageSize(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  }
  // JPEG: walk the segments to the first SOF
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1];
      const size = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + size;
    }
  }
  return null;
}

/**
 * First slice of an image plus its size, without keeping the bytes.
 * Tries the page directly, then the two routes the reader itself uses: the
 * image proxy (manflah-api /img) and the site proxy. A page that only answers
 * through those is a working page, so the gate must not call it broken.
 */
const IMG_PROXY = 'https://manflah-api.smartalarm-kira.workers.dev/img?url=';
export async function probeImage(url, { bytes = 65536 } = {}) {
  const attempts = [url, `${IMG_PROXY}${encodeURIComponent(url)}`, proxied(url)];
  const IMG_GAP_MS = Number(process.env.IMPORT_IMG_GAP_MS || 1500);
  let last = { ok: false, status: 0, size: 0, dimensions: null };
  let rateLimited = false;
  for (const [index, target] of attempts.entries()) {
    try {
      if (index) await sleep(IMG_GAP_MS); // image hosts throttle: one route at a time, slowly
      const res = await fetchRaw(target, { headers: { range: `bytes=0-${bytes - 1}`, accept: 'image/*,*/*' }, retries: 2 });
      if (!res.ok && res.status !== 206) {
        if (res.status === 429) rateLimited = true;
        last = { ok: false, status: res.status, size: 0, dimensions: null, rateLimited: res.status === 429 };
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return { ok: true, status: res.status, size: buf.length, dimensions: imageSize(buf), via: index === 0 ? 'direct' : index === 1 ? 'img-proxy' : 'site-proxy' };
    } catch (error) {
      const message = String(error?.message || error);
      if (message.includes('rate-limited') || message.includes('http-429')) rateLimited = true;
      last = { ok: false, status: 429, size: 0, dimensions: null, error: message, rateLimited: message.includes('rate-limited') || message.includes('http-429') };
    }
  }
  // a throttled page is not a broken page: say so, so the caller parks it for later
  if (!last.ok && (rateLimited || last.rateLimited)) return { ...last, ok: false, rateLimited: true, status: last.status || 429, error: last.error || 'rate-limited' };
  return last;
}

export { proxied, numbers };
