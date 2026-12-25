/**
 * Work identity — the one place that decides whether two rows are the same work.
 *
 * The order is fixed and nothing below it may override it:
 *
 *   1. source_id + external_work_id   (the source's own id for the work)
 *   2. isbn                           (books only)
 *   3. canonical_url                  (the source's page for the work, normalised)
 *   4. title_key + type + language     (normalised title)
 *   5. fuzzy similarity               (token + bigram score, review only)
 *
 * A slug is NOT an identity key: the same work carries different slugs on
 * different sources and some of them are prefixed (`fx-...`). Works with no
 * reading source use source_id "local" and their internal id, so the chain
 * still works for them.
 *
 * resolve() never merges anything by itself: it returns
 *   { decision: 'existing' | 'review' | 'new', ... }
 * and the caller (a human-approved command) decides.
 *
 *   node scripts/admin/identity.mjs --report            # duplicate candidates from the data
 *   node scripts/admin/identity.mjs --report --write     # ... written to admin/duplicates.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];

/* --------------------------------------------------------------- normalisation */
const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/g;

export function normalizeTitle(value) {
  let text = String(value || '');
  text = text.normalize('NFKC');
  text = text.replace(ARABIC_DIACRITICS, '');
  text = text.replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) & 0xf));
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[’'`´]/g, '')
    .toLowerCase();
  text = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  text = text.replace(/^(the|a|an|ال)\s+/u, '');
  return text.replace(/\s+/g, ' ');
}

const stripUrl = (url) => {
  try {
    const u = new URL(String(url));
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return '';
  }
};

const isbnOf = (work) => {
  const raw = work.isbn || work.isbn13 || work.isbn10 || work.external_ids?.isbn || null;
  return raw ? String(raw).replace(/[^0-9Xx]/g, '').toUpperCase() || null : null;
};

const externalIdOf = (work) => {
  if (work.external_work_id) return String(work.external_work_id);
  const source = work.read_source || {};
  if (source.slug) return String(source.slug);
  const ref = (work.sources || []).map((s) => s?.url).find(Boolean);
  return ref ? stripUrl(ref).split('/').pop() || null : null;
};

const sourceIdOf = (work) => {
  const kind = work.read_source?.kind;
  if (kind) return String(kind);
  const provider = (work.sources || []).map((s) => s?.provider).find((p) => p && !/classification/i.test(p));
  return provider ? String(provider).toLowerCase().replace(/\s+/g, '-') : 'local';
};

/** The identity record stored on a work. */
export function identityOf(work) {
  const titleKey = normalizeTitle(work.title_arabic || work.title_english || work.title_original || work.title);
  return {
    source_id: sourceIdOf(work),
    external_work_id: externalIdOf(work),
    isbn: isbnOf(work),
    canonical_url: stripUrl(work.source_url || work.read_source?.base || (work.sources || [])[0]?.url || ''),
    title_key: titleKey,
    type: String(work.section || work.kind || '').toLowerCase(),
    language: String(work.language || '').toLowerCase() || null,
  };
}

/* ------------------------------------------------------------------- similarity */
const tokens = (key) => key.split(' ').filter(Boolean);

export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = tokens(a);
  const tb = tokens(b);
  const setB = new Set(tb);
  const shared = ta.filter((t) => setB.has(t)).length;
  const jaccard = shared / (ta.length + tb.length - shared || 1);
  const bigrams = (s) => {
    const out = new Set();
    for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2));
    return out;
  };
  const ba = bigrams(a);
  const bb = bigrams(b);
  let inter = 0;
  for (const g of ba) if (bb.has(g)) inter += 1;
  const dice = (2 * inter) / (ba.size + bb.size || 1);
  return Math.max(jaccard, dice);
}

/* ------------------------------------------------------------------- the index */
export function buildIndex(works) {
  const bySourceId = new Map();
  const byIsbn = new Map();
  const byUrl = new Map();
  const byTitle = new Map();
  const byBlock = new Map(); // first token -> [{ id, key }] for the fuzzy pass

  const add = (map, key, id) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    const list = map.get(key);
    if (!list.includes(id)) list.push(id);
  };

  for (const work of works) {
    const identity = identityOf(work);
    const id = String(work.id);
    if (identity.source_id && identity.external_work_id) add(bySourceId, `${identity.source_id}:${identity.external_work_id}`, id);
    add(byIsbn, identity.isbn, id);
    add(byUrl, identity.canonical_url, id);
    add(byTitle, `${identity.title_key}|${identity.type}|${identity.language || ''}`, id);
    const block = tokens(identity.title_key)[0];
    if (block) {
      if (!byBlock.has(block)) byBlock.set(block, []);
      byBlock.get(block).push({ id, key: identity.title_key });
    }
  }
  return { bySourceId, byIsbn, byUrl, byTitle, byBlock };
}

/**
 * Decide what an incoming work is. Nothing is written here.
 *   existing — a hard key matched; the caller should update that row
 *   review   — a soft match (title/fuzzy); a person decides
 *   new      — no match worth naming
 */
export function resolve(candidate, index, { existingIds = [] } = {}) {
  const identity = identityOf(candidate);
  const id = candidate.id ? String(candidate.id) : null;

  const hard = [
    ['source_id+external_work_id', identity.source_id && identity.external_work_id ? `${identity.source_id}:${identity.external_work_id}` : '', index.bySourceId],
    ['isbn', identity.isbn, index.byIsbn],
    ['canonical_url', identity.canonical_url, index.byUrl],
  ];
  for (const [reason, key, map] of hard) {
    if (!key) continue;
    const hits = (map.get(key) || []).filter((hit) => hit !== id);
    if (hits.length) return { decision: 'existing', reason, matches: hits, identity };
  }

  const titleKey = `${identity.title_key}|${identity.type}|${identity.language || ''}`;
  const titleHits = (index.byTitle.get(titleKey) || []).filter((hit) => hit !== id);
  if (titleHits.length) return { decision: 'review', reason: 'title_key', score: 1, matches: titleHits, identity };

  const block = tokens(identity.title_key)[0];
  const fuzzy = [];
  for (const row of index.byBlock.get(block) || []) {
    if (row.id === id) continue;
    const score = similarity(identity.title_key, row.key);
    if (score >= 0.8) fuzzy.push({ id: row.id, score: Number(score.toFixed(3)) });
  }
  if (fuzzy.length) {
    fuzzy.sort((a, b) => b.score - a.score);
    return { decision: 'review', reason: 'fuzzy', score: fuzzy[0].score, matches: fuzzy.slice(0, 5).map((f) => f.id), identity };
  }

  return { decision: existingIds.includes(id) ? 'existing' : 'new', reason: existingIds.includes(id) ? 'same-id' : 'no-match', matches: [], identity };
}

/* --------------------------------------------------- duplicate candidates report */
export function duplicateCandidates(works, { fuzzyThreshold = 0.9 } = {}) {
  const groups = new Map();
  for (const work of works) {
    const identity = identityOf(work);
    if (!identity.title_key) continue;
    if (!groups.has(identity.title_key)) groups.set(identity.title_key, []);
    groups.get(identity.title_key).push({ id: String(work.id), section: work.section, title: work.title_arabic || work.title_english, type: identity.type, source_id: identity.source_id, external_work_id: identity.external_work_id });
  }
  const exact = [...groups.entries()].filter(([, rows]) => rows.length > 1).map(([key, rows]) => ({ kind: 'exact-title', key, rows }));

  // fuzzy pairs, blocked by first token so this stays linear-ish on 1.7k works
  // same cover image on two different rows is the strongest duplicate signal we have
  const byCover = new Map();
  for (const work of works) {
    const cover = String(work.cover_url || '').trim().toLowerCase().split('?')[0];
    if (!cover) continue;
    if (!byCover.has(cover)) byCover.set(cover, []);
    byCover.get(cover).push({ id: String(work.id), section: work.section, title: work.title_arabic || work.title_english, chapters: Number(work.chapters || 0), source_id: sourceIdOf(work) });
  }
  const covers = [...byCover.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([cover, rows]) => {
      const keys = rows.map((r) => normalizeTitle(r.title));
      const sameTitle = keys.every((k) => similarity(k, keys[0]) >= 0.8);
      // a cover used by many unrelated works is a placeholder, not a duplicate signal
      const placeholder = rows.length > 3 && !sameTitle;
      return { kind: 'same-cover', cover, rows, sameTitle, placeholder, verdict: placeholder ? 'placeholder' : sameTitle ? 'confirmed' : 'check' };
    })
    .filter((group) => group.verdict !== 'placeholder');

  const blocks = new Map();
  for (const [key, rows] of groups) {
    const block = tokens(key)[0];
    if (!block) continue;
    if (!blocks.has(block)) blocks.set(block, []);
    blocks.get(block).push({ key, rows });
  }
  const fuzzy = [];
  for (const entries of blocks.values()) {
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const score = similarity(entries[i].key, entries[j].key);
        if (score >= fuzzyThreshold) fuzzy.push({ kind: 'similar-title', score: Number(score.toFixed(3)), a: entries[i].rows, b: entries[j].rows });
      }
    }
  }
  return {
    exact,
    covers,
    fuzzy,
    counts: {
      exactGroups: exact.length,
      exactWorks: exact.reduce((n, g) => n + g.rows.length, 0),
      coverGroups: covers.length,
      coverWorks: covers.reduce((n, g) => n + g.rows.length, 0),
      coverConfirmed: covers.filter((c) => c.verdict === 'confirmed').length,
      fuzzyPairs: fuzzy.length,
    },
  };
}

/* ------------------------------------------------------------------------- CLI */
if (process.argv[1] && process.argv[1].endsWith('identity.mjs')) {
  const argv = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i === -1 ? fallback : argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[i + 1];
  };
  const ROOT = String(arg('repo-root', '.'));
  const WRITE = argv.includes('--write');
  const works = [];
  for (const section of SECTIONS) {
    try {
      const rows = JSON.parse(readFileSync(join(ROOT, `library/${section}.json`), 'utf8'));
      for (const row of rows) works.push({ ...row, section: row.section || section });
    } catch {
      /* section missing is fine */
    }
  }
  const report = duplicateCandidates(works);
  const payload = { generatedAt: new Date().toISOString(), works: works.length, ...report };
  if (WRITE) {
    writeFileSync(join(ROOT, 'admin/duplicates.json'), JSON.stringify(payload));
    console.log(`wrote admin/duplicates.json — ${report.counts.exactGroups} exact groups (${report.counts.exactWorks} works), ${report.counts.fuzzyPairs} fuzzy pairs`);
  }
  console.log(JSON.stringify({ works: works.length, counts: report.counts, covers: report.covers.slice(0, 12), exact: report.exact.slice(0, 10), fuzzy: report.fuzzy.slice(0, 5) }, null, 2));
}
