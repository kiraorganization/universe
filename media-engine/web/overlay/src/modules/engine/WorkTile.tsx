import { Link } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { CoverImage } from '../../components/ui/CoverImage';
import type { EngineWork } from './api';

const number = (value: number | null | undefined) => (typeof value === 'number' ? value : null);

/** One work as the engine knows it: artwork, name, and what it actually carries. */
export function WorkTile({ work, progress }: { work: EngineWork; progress?: string | null }) {
  const name = work.title || work.title_en || work.title_original || work.id;
  const chapters = number(work.chapters);
  const episodes = number(work.episodes);
  return (
    <Link to={`/engine/work/${encodeURIComponent(work.id)}`} className="group block" aria-label={name}>
      <div className="relative overflow-hidden rounded-xl2 border border-line transition-colors group-hover:border-primaryLight/50">
        <CoverImage src={work.cover} title={name} className="aspect-[2/3] w-full" />
      </div>
      <h3 className="mt-2 line-clamp-1 text-[13px] font-medium text-ink group-hover:text-primaryLight">{name}</h3>
      {work.title_en && work.title_en !== name ? (
        <p className="line-clamp-1 text-[11px] text-muted" dir="ltr">{work.title_en}</p>
      ) : null}
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {work.year ? <Badge tone="neutral">{work.year}</Badge> : null}
        {chapters ? <Badge tone="primary">{chapters} فصل</Badge> : null}
        {episodes ? <Badge tone="ok">{episodes} حلقة</Badge> : null}
        {progress ? <Badge tone="warn">{progress}</Badge> : null}
      </div>
    </Link>
  );
}
