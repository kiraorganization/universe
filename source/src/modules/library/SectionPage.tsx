import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Card } from '../../components/ui/Card';
import { SECTIONS, arabicName, displayTitle, loadSection, sectionLabel, type SectionWork } from '../../services/library/sections';
import { useViews, ViewsBadge } from '../../components/community/ViewsBadge';

/** The seven sections, listed with the number of works each one carries. */
export function SectionsPage() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    // A section counts the works that can actually be read: a section whose
    // works all have zero chapters is hidden rather than shown empty.
    Promise.all(
      SECTIONS.map((section) =>
        loadSection(section.id)
          .then((rows) => [section.id, rows.filter((row) => Boolean(row.cover_url) || (row.chapters ?? 0) > 0 || (row.read_source?.chapters?.length ?? 0) > 0).length] as const)
          .catch(() => [section.id, 0] as const),
      ),
    )
      .then((pairs) => {
        if (alive) setCounts(Object.fromEntries(pairs));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="space-y-5" data-testid="sections-page">
      <header>
        <h1 className="text-lg font-semibold text-ink">الأقسام</h1>
        <p className="mt-1 text-xs text-muted">أقسام المكتبة الجديدة، جانب الأقسام اللي كانت موجودة.</p>
      </header>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.filter((section) => (counts[section.id] ?? 0) > 0 || counts[section.id] === undefined).map((section) => (
          <Link key={section.id} to={`/sections/${section.id}`} className="block" data-testid={`section-${section.id}`}>
            <Card className="flex items-center justify-between p-4 hover:border-primaryLight/50">
              <div>
                <p className="text-sm font-semibold text-ink">{section.label}</p>
                <p className="mt-0.5 text-[11px] text-muted">{section.hint}</p>
              </div>
              <span className="text-sm text-primaryLight">{counts[section.id] ?? '…'}</span>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

const unknown = 'غير معروف';

/** One section's works, with the fields the dataset carries. */
export function SectionPage() {
  const { section } = useParams();
  const { t } = useI18n();
  const [rows, setRows] = useState<SectionWork[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('all');
  const [status, setStatus] = useState('all');
  const [year, setYear] = useState('all');
  const [minRating, setMinRating] = useState('all');
  const [sort, setSort] = useState<'default' | 'rating' | 'year' | 'title'>('default');
  // Anime arrives as two seasons at once: this season and the one coming.
  const [season, setSeason] = useState<'all' | 'current' | 'upcoming'>('all');
  const id = section ?? '';

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError(null);
    loadSection(id)
      .then((list) => alive && setRows(list))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [id]);

  const hasSeasons = useMemo(() => (rows ?? []).some((row) => Boolean(row.season_status)), [rows]);
  const countries = useMemo(() => [...new Set((rows ?? []).map((row) => row.country).filter(Boolean))].sort(), [rows]);
  const years = useMemo(
    () => [...new Set((rows ?? []).map((row) => row.year).filter((value): value is number => typeof value === 'number'))].sort((a, b) => b - a),
    [rows],
  );

  const shown = useMemo(() => {
    if (!rows) return [];
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (q) {
        const hay = [row.title_arabic, row.title_english, row.title_original, (row.author ?? []).join(' ')]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(q));
        if (!hay) return false;
      }
      if (country !== 'all' && row.country !== country) return false;
      if (status !== 'all' && (row.status ?? 'unknown') !== status) return false;
      if (year !== 'all' && String(row.year ?? '') !== year) return false;
      if (minRating !== 'all' && (row.rating ?? 0) < Number(minRating)) return false;
      if (season !== 'all' && row.season_status !== season) return false;
      return true;
    });
    // A work with no chapters or no cover is not listed: a card that leads to
    // nothing is worse than a shorter list.
    // A work whose real chapter count is unknown is still readable when its own
    // read list is published: dropping it would hide a work that opens fine.
    // A work is listed when it has a cover or something to read. A work with no
    // chapters is an index entry, not an empty card: it says "فهرس" instead of
    // disappearing, and a book whose text is here is listed without its cover.
    const readable = (row: SectionWork) =>
      Boolean(row.cover_url) ||
      (row.chapters ?? 0) > 0 ||
      (row.read_source?.chapters?.length ?? 0) > 0;
    const withContent = filtered.filter((row) => readable(row) && Boolean(row.cover_url));
    const seen = new Set<string>();
    const unique = withContent.filter((row) => {
      const key = String(row.title_arabic ?? row.title_english ?? row.title_original ?? row.id)
        .toLowerCase()
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const sorted = unique.slice();
    if (sort === 'rating') sorted.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    if (sort === 'year') sorted.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    if (sort === 'title') sorted.sort((a, b) => (arabicName(a) ?? a.title_english ?? '').localeCompare(arabicName(b) ?? b.title_english ?? '', 'ar'));
    return sorted;
  }, [rows, query, country, status, year, minRating, sort, season]);

  // One request for the whole grid, not one per card.
  const views = useViews(shown.map((row) => row.id));

  return (
    <div className="space-y-4" data-testid="section-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/sections" className="mb-2 inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">
            <ArrowLeft size={14} /> الأقسام
          </Link>
          <h1 className="text-lg font-semibold text-ink">{sectionLabel(id)}</h1>
          <p className="mt-1 text-xs text-muted">
            {rows ? `${shown.length} عمل` : t('common.loading')}
          </p>
        </div>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="دوّر جوه القسم…"
          className="w-full max-w-xs rounded-lg border border-line bg-card px-3 py-2 text-[13px] text-ink"
          data-testid="section-search"
        />
      </header>

      <div className="flex flex-wrap gap-2" data-testid="section-filters">
        <select
          value={country}
          onChange={(event) => setCountry(event.target.value)}
          disabled={countries.length === 0}
          title={countries.length === 0 ? 'بلد المنشأ غير معروف لهذا القسم' : undefined}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink disabled:opacity-50"
          data-testid="filter-country"
        >
          <option value="all">{countries.length === 0 ? 'البلد غير معروف' : 'كل البلدان'}</option>
          {countries.filter((code): code is string => Boolean(code)).map((code) => (
            <option key={code} value={code}>{code}</option>
          ))}
        </select>
        <select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink" data-testid="filter-status">
          <option value="all">كل الحالات</option>
          <option value="completed">مكتمل</option>
          <option value="ongoing">مستمر</option>
          <option value="unknown">غير معروف</option>
        </select>
        <select value={year} onChange={(event) => setYear(event.target.value)} className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink" data-testid="filter-year">
          <option value="all">كل السنين</option>
          {years.slice(0, 40).map((value) => (
            <option key={value} value={String(value)}>{value}</option>
          ))}
        </select>
        <select value={minRating} onChange={(event) => setMinRating(event.target.value)} className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink" data-testid="filter-rating">
          <option value="all">أي تقييم</option>
          <option value="9">9+</option>
          <option value="8">8+</option>
          <option value="7">7+</option>
          <option value="6">6+</option>
        </select>
        {hasSeasons ? (
          <select
            value={season}
            onChange={(event) => setSeason(event.target.value as 'all' | 'current' | 'upcoming')}
            className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink"
            data-testid="filter-season"
          >
            <option value="all">كل المواسم</option>
            <option value="current">الموسم الحالي</option>
            <option value="upcoming">الموسم القادم</option>
          </select>
        ) : null}
        <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink" data-testid="filter-sort">
          <option value="default">الترتيب الافتراضي</option>
          <option value="rating">الأعلى تقييمًا</option>
          <option value="year">الأحدث</option>
          <option value="title">الاسم</option>
        </select>
      </div>

      {error ? (
        <p className="text-[12px] text-danger">القسم مش متاح دلوقتي.</p>
      ) : !rows ? (
        <p className="text-[12px] text-muted">{t('common.loading')}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10" data-testid="section-grid">
          {shown.map((work) => (
            <Card key={work.id} className="overflow-hidden p-0" data-testid="section-work">
              <Link to={`/sections/${work.section}/${work.id}`} className="block" data-testid={`section-work-link-${work.id}`}>
              <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                {work.cover_url ? (
                  <img src={work.cover_url} alt={work.title_arabic ?? work.title_english ?? ''} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-[11px] text-muted">مفيش غلاف</div>
                )}
              </div>
              <div className="space-y-1 p-2">
                <span className="inline-block rounded bg-primary/15 px-1.5 py-0.5 text-[9px] text-primaryLight">{sectionLabel(work.section)}</span>
                <p className="line-clamp-2 text-[12px] font-medium text-ink">{displayTitle(work) ?? unknown}</p>
                {work.title_english ? <p className="line-clamp-1 text-[10px] text-muted">{work.title_english}</p> : null}
                <p className="text-[10px] text-muted">
                  {(work.author ?? []).slice(0, 1).join('') || unknown}
                  {work.year ? ` · ${work.year}` : ''}
                </p>
                <ViewsBadge views={views} workId={work.id} />
                <p className="text-[10px] text-muted">
                  {work.section === 'anime'
                    ? work.episodes == null
                      ? t('facts.episodesUnknown')
                      : `${work.episodes} ${t('facts.episodes')}`
                    : work.chapters
                      ? `${work.chapters} فصل`
                      : work.read_source?.chapters?.length
                        ? `${work.read_source.chapters.length} فصل متاح`
                        : 'فهرس'}
                  {' · '}
                  {work.rating != null ? `${work.rating} ★ ${work.rating_source ?? ''}`.trim() : unknown}
                </p>
              </div>
              </Link>
              {work.source_url ? (
                <a
                  href={work.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block px-2 pb-2 text-[10px] text-primaryLight hover:underline"
                >
                  افتح بيانات المصدر
                </a>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
