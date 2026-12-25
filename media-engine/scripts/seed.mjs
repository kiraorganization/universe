// Seed kira-media-db from the site's existing JSON (read-only source).
// Reads /workspace/universe/library/*.json and chapters.json, writes to D1 over the HTTP API.
import { readFileSync } from 'node:fs';

const ACCT = '269a09e01f74add64105edfe79a2a638';
const DB = '88521283-6961-42c3-96af-7bcd5d76bfbc';
const TOKEN = process.env.CF_TOKEN;
const SITE = '/workspace/universe';

const SECTIONS = [
  ['korean_manhwa', 'manhwa'],
  ['chinese_manhua', 'manhua'],
  ['comics', 'comic'],
  ['books', 'book'],
  ['light_novels', 'light_novel'],
  ['novels', 'novel'],
  ['web_novels', 'web_novel'],
  ['anime', 'anime'],
];

const SOURCE_NAMES = {
  mr: 'mangarabi', mt: 'mangatime', fx: 'fareeqx', m9: 'manja9', rq: 'riwaq',
  novel: 'novel-source', local: 'local',
};

const q = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
};

const fold = (v) =>
  String(v || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

async function run(sql, label) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sql }),
  });
  const body = await res.json();
  if (!body.success) {
    console.error(`FAIL ${label}:`, JSON.stringify(body.errors).slice(0, 500));
    throw new Error('d1 query failed: ' + label);
  }
  return body.result;
}

async function batch(statements, label) {
  const CHUNK = 40;
  for (let i = 0; i < statements.length; i += CHUNK) {
    await run(statements.slice(i, i + CHUNK).join(';\n'), `${label}[${i}]`);
  }
  return statements.length;
}

const stats = { works: 0, sections: 0, relations: 0, external: 0, titles: 0, chapters: 0, pages: 0, genres: 0, people: 0, studios: 0 };

async function main() {
  const workStatements = [];
  const sectionStatements = [];
  const externalStatements = [];
  const titleStatements = [];
  const genreStatements = [];
  const workGenreStatements = [];
  const peopleStatements = [];
  const workPeopleStatements = [];
  const studioStatements = [];
  const workStudioStatements = [];
  const relationStatements = [];

  const genreIds = new Set();
  const peopleIds = new Set();
  const studioIds = new Set();
  const seen = new Map();            // library id -> { workId, section, kind }
  const collisions = [];             // { base, first: {workId, section}, second: {workId, section} }
  const bySlug = new Map();          // read_source slug -> workId
  const byTitle = new Map();         // folded title -> workId
  const usedExternal = new Set();    // "source|external" already claimed
  const extConflicts = [];

  for (const [section, kind] of SECTIONS) {
    let rows;
    try {
      rows = JSON.parse(readFileSync(`${SITE}/library/${section}.json`, 'utf8'));
    } catch {
      continue;
    }
    for (const w of rows) {
      if (!w?.id) continue;

      let workId = w.id;
      if (seen.has(w.id)) {
        // same library id in a second section: a separate work, not a copy
        workId = `${section}:${w.id}`;
        collisions.push({ base: w.id, first: seen.get(w.id), second: { workId, section, kind } });
      }
      seen.set(w.id, { workId, section, kind });

      const rs = w.read_source || null;
      const rsKind = rs?.kind ? SOURCE_NAMES[rs.kind] || rs.kind : null;
      const availability =
        rs && (rs.chapters?.length || rs.slug) ? (kind === 'anime' ? 'metadata-only' : 'readable') : 'metadata-only';

      const genres = Array.isArray(w.genres) ? w.genres.filter(Boolean) : [];
      const authors = Array.isArray(w.author) ? w.author.filter(Boolean) : w.author ? [w.author] : [];
      const studio = Array.isArray(w.studio) ? w.studio.filter(Boolean) : w.studio ? [w.studio] : [];

      workStatements.push(
        `INSERT OR REPLACE INTO works (id, section, kind, title_ar, title_en, title_original, description_ar, cover_url, cover_color, year, status, country, language, rating, rating_source, rating_count, chapters_count, episodes_count, runtime_minutes, format, studio, genres_json, authors_json, source_url, availability, read_source_json, updated_at) VALUES (` +
        [
          q(workId), q(section), q(kind), q(w.title_arabic), q(w.title_english), q(w.title_original),
          q(w.description_arabic), q(w.cover_url), q(w.cover_color), q(w.year ?? w.season_year ?? null),
          q(w.status), q(w.country), q(w.language), q(w.rating), q(w.rating_source), q(w.rating_count),
          q(typeof w.chapters === 'number' ? w.chapters : null), q(typeof w.episodes === 'number' ? w.episodes : null),
          q(w.runtime ?? null), q(w.format), q(studio[0] ?? null),
          q(genres.length ? JSON.stringify(genres) : null), q(authors.length ? JSON.stringify(authors) : null),
          q(w.source_url), q(availability), q(rs ? JSON.stringify(rs) : null),
          q(new Date().toISOString()),
        ].join(',') + ')'
      );
      stats.works++;

      sectionStatements.push(`INSERT OR REPLACE INTO work_sections (work_id, section) VALUES (${[q(workId), q(section)].join(',')})`);
      stats.sections++;

      const sourceId = kind === 'anime' ? 'anilist' : rsKind || 'local';
      const externalId = kind === 'anime' ? String(w.anilist_id || w.id) : rs?.slug || rs?.id || w.id;
      const extKey = `${sourceId}|${externalId}`;
      let finalSourceId = sourceId;
      let finalExternalId = String(externalId);
      if (usedExternal.has(extKey)) {
        // two different works claim the same source id: keep the first, record the second as local
        extConflicts.push({ workId, sourceId, externalId });
        finalSourceId = 'local';
        finalExternalId = workId;
      } else {
        usedExternal.add(extKey);
      }
      externalStatements.push(
        `INSERT OR REPLACE INTO work_external_ids (work_id, source_id, external_work_id, url, confidence) VALUES (` +
        [q(workId), q(finalSourceId), q(finalExternalId), q(rs?.url || w.source_url || null), q(finalSourceId === sourceId ? 'exact' : 'conflict')].join(',') + ')'
      );
      stats.external++;
      if (rs?.slug) bySlug.set(String(rs.slug), workId);
      for (const t of [w.title_arabic, w.title_english, w.title_original]) {
        const tk = fold(t);
        if (tk) byTitle.set(tk, workId);
      }

      for (const [name, lang] of [[w.title_arabic, 'ar'], [w.title_english, 'en'], [w.title_original, 'orig']]) {
        const key = fold(name);
        if (!key) continue;
        titleStatements.push(
          `INSERT OR IGNORE INTO work_title_keys (work_id, key, lang) VALUES (${[q(workId), q(key), q(lang)].join(',')})`
        );
        stats.titles++;
      }

      for (const g of genres) {
        const gid = 'g-' + fold(g).replace(/\s+/g, '-');
        if (!genreIds.has(gid)) {
          genreIds.add(gid);
          genreStatements.push(`INSERT OR IGNORE INTO genres (id, name_ar) VALUES (${[q(gid), q(g)].join(',')})`);
          stats.genres++;
        }
        workGenreStatements.push(`INSERT OR IGNORE INTO work_genres (work_id, genre_id) VALUES (${[q(workId), q(gid)].join(',')})`);
      }

      for (const a of authors) {
        const pid = 'p-' + fold(a).replace(/\s+/g, '-');
        if (!peopleIds.has(pid)) {
          peopleIds.add(pid);
          peopleStatements.push(`INSERT OR IGNORE INTO people (id, name) VALUES (${[q(pid), q(a)].join(',')})`);
          stats.people++;
        }
        workPeopleStatements.push(`INSERT OR IGNORE INTO work_people (work_id, person_id, role) VALUES (${[q(workId), q(pid), q('author')].join(',')})`);
      }

      for (const s of studio) {
        const sid = 's-' + fold(s).replace(/\s+/g, '-');
        if (!studioIds.has(sid)) {
          studioIds.add(sid);
          studioStatements.push(`INSERT OR IGNORE INTO studios (id, name) VALUES (${[q(sid), q(s)]})`);
          stats.studios++;
        }
        workStudioStatements.push(`INSERT OR IGNORE INTO work_studios (work_id, studio_id) VALUES (${[q(workId), q(sid)].join(',')})`);
      }
    }
  }

  // Related, never merged: an adaptation or a different edition is its own work.
  for (const c of collisions) {
    const kind = c.first.kind === 'anime' || c.second.kind === 'anime' ? 'adaptation' : 'edition';
    const note = kind === 'adaptation' ? 'عمل مقتبس في قسم تاني' : 'إصدار مختلف في قسم تاني';
    for (const [a, b] of [[c.first.workId, c.second.workId], [c.second.workId, c.first.workId]]) {
      relationStatements.push(
        `INSERT OR REPLACE INTO work_relations (work_id, related_work_id, kind, note) VALUES (` +
        [q(a), q(b), q(kind), q(note)].join(',') + ')'
      );
      stats.relations++;
    }
  }

  console.log('works collected', stats.works, 'collisions', collisions.length, 'external conflicts', extConflicts.length, extConflicts.slice(0, 5));
  await batch(workStatements, 'works');
  await batch(sectionStatements, 'work_sections');
  await batch(relationStatements, 'work_relations');
  await batch(externalStatements, 'external');
  await batch(genreStatements, 'genres');
  await batch(workGenreStatements, 'work_genres');
  await batch(peopleStatements, 'people');
  await batch(workPeopleStatements, 'work_people');
  await batch(studioStatements, 'studios');
  await batch(workStudioStatements, 'work_studios');
  await batch(titleStatements, 'title_keys');

  // chapters + pages
  const chs = JSON.parse(readFileSync(`${SITE}/chapters.json`, 'utf8'));
  const chapterStatements = [];
  const pageStatements = [];
  const unmapped = [];
  const chapterMerge = new Map();    // `${workId}:${number}` -> { list, sourceId }
  for (const [key, entry] of Object.entries(chs)) {
    let workId = seen.get(key)?.workId || bySlug.get(key) || bySlug.get(String(entry.slug || '')) || byTitle.get(fold(entry.title)) || null;
    if (!workId && key.startsWith('the-')) workId = seen.get(key.slice(4))?.workId || bySlug.get(key.slice(4)) || null;
    if (!workId) { unmapped.push(key); continue; }

    const numbers = Array.isArray(entry.chapters) ? entry.chapters : [];
    const pages = entry.pages || {};
    const sourceId = SOURCE_NAMES[entry.source] || entry.source || 'local';
    for (const n of numbers) {
      const id = `${workId}:${n}`;
      const list = Array.isArray(pages[String(n)]) ? pages[String(n)] : null;
      const prev = chapterMerge.get(id);
      if (!prev) {
        chapterMerge.set(id, { workId, n, list, sourceId });
      } else if ((!prev.list || !prev.list.length) && list && list.length) {
        chapterMerge.set(id, { workId, n, list, sourceId });
      }
    }
  }
  for (const [id, c] of chapterMerge) {
    const availability = c.list?.length ? 'ok' : 'numbers-only';
    chapterStatements.push(
      `INSERT OR REPLACE INTO chapters (id, work_id, number, page_count, source_id, availability) VALUES (` +
      [q(id), q(c.workId), q(Number(c.n)), q(c.list ? c.list.length : null), q(c.sourceId), q(availability)].join(',') + ')'
    );
    stats.chapters++;
    if (c.list) {
      c.list.forEach((url, i) => {
        pageStatements.push(
          `INSERT OR REPLACE INTO pages (chapter_id, idx, url) VALUES (${[q(id), q(i), q(url)].join(',')})`
        );
        stats.pages++;
      });
    }
  }
  console.log('chapters collected', stats.chapters, 'pages', stats.pages, 'unmapped chapter entries', unmapped.length, unmapped.slice(0, 5));
  await batch(chapterStatements, 'chapters');
  await batch(pageStatements, 'pages');

  const sources = [
    ['mangarabi', 'chapters', 'مانجا عربي', 'https://mangarabi.com', 1, 'unknown'],
    ['mangatime', 'chapters', 'مانجا تايم', 'https://mangatime.org', 1, 'unknown'],
    ['manja9', 'chapters', 'مانجا ٩', 'https://man9a.net', 1, 'unknown'],
    ['fareeqx', 'chapters', 'فريق إكس', 'https://fareeqx.com', 1, 'unknown'],
    ['riwaq', 'chapters', 'رواق', null, 1, 'unknown'],
    ['anilist', 'metadata', 'AniList', 'https://graphql.anilist.co', 1, 'unknown'],
    ['tvmaze', 'metadata', 'TVMaze', 'https://api.tvmaze.com', 1, 'unknown'],
    ['local', 'metadata', 'مكتبة الموقع', null, 1, 'ok'],
  ].map(([id, kind, name, base, enabled, health]) =>
    `INSERT OR REPLACE INTO media_sources (id, kind, name, base_url, enabled, health) VALUES (` +
    [q(id), q(kind), q(name), q(base), q(enabled), q(health)].join(',') + ')'
  );
  await batch(sources, 'sources');

  console.log('SEEDED', JSON.stringify(stats));
}

main().catch((e) => { console.error(e); process.exit(1); });
