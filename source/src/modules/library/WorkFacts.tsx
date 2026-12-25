import { useEffect, useState } from 'react';
import { Card } from '../../components/ui/Card';
import { arabicName, findSectionWork, loadAllSections, sectionLabel, type SectionWork } from '../../services/library/sections';

/**
 * The extra facts the expanded library carries for a work. It sits at the bottom
 * of the work page as its own block, so nothing above it changes; a work the
 * dataset does not know simply shows nothing.
 */
export function WorkFacts({ titles }: { titles: Array<string | undefined | null> }) {
  const [match, setMatch] = useState<SectionWork | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    loadAllSections()
      .then((rows) => {
        if (!alive) return;
        setMatch(findSectionWork(rows, titles) ?? null);
        setChecked(true);
      })
      .catch(() => alive && setChecked(true));
    return () => {
      alive = false;
    };
    // The titles decide the match; they arrive with the work itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titles.join('|')]);

  if (!checked || !match) return null;

  const unknown = 'غير معروف';
  const rows: Array<[string, string]> = [
    ['الاسم الأصلي', match.title_original || unknown],
    ['الاسم العربي', arabicName(match) ?? unknown],
    ['الاسم الإنجليزي', match.title_english || unknown],
    ['المؤلف', (match.author ?? []).join('، ') || unknown],
    ['الرسام', (match.artist ?? []).join('، ') || unknown],
    ['التصنيف', (match.genres ?? []).join('، ') || unknown],
    ['بلد المنشأ', match.country || unknown],
    ['سنة النشر', match.year ? String(match.year) : unknown],
    ['الحالة', match.status || unknown],
    ['عدد الفصول', match.chapters ? String(match.chapters) : unknown],
    ['عدد المجلدات', match.volumes ? String(match.volumes) : unknown],
    ['التقييم', match.rating != null ? `${match.rating} (${match.rating_source ?? unknown})` : unknown],
    ['اللغة', match.language || unknown],
    ['القسم', sectionLabel(match.section)],
  ];

  return (
    <Card className="mt-4 p-4" data-testid="work-facts">
      <h2 className="mb-3 text-sm font-semibold text-ink">بيانات العمل</h2>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 border-b border-line/50 pb-1">
            <dt className="text-[11px] text-muted">{label}</dt>
            <dd className="text-[12px] text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {match.description_arabic ? (
        <p className="mt-3 text-[12px] leading-6 text-muted">{match.description_arabic}</p>
      ) : null}
      {match.source_url ? (
        <a
          href={match.source_url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block text-[11px] text-primaryLight hover:underline"
        >
          مصدر البيانات
        </a>
      ) : null}
    </Card>
  );
}
