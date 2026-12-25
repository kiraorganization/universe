import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import type { EngineWork } from './api';
import { coverUrl } from './api';

const number = (value: number | null | undefined) => (typeof value === 'number' ? value : null);

/** The work's own first letter stands in when there is no artwork to show. */
function Initials({ name }: { name: string }) {
  const letter = (name.trim()[0] ?? '؟').toUpperCase();
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-primary/25 via-card to-bg">
      <span className="text-2xl font-semibold text-ink/70">{letter}</span>
    </div>
  );
}

/**
 * One work as the engine knows it: artwork, name, and what it carries.
 *
 * The artwork is loaded eagerly and shown whole: a card that waits for a scroll
 * to fetch its cover reads as a broken card, and a frame with nothing in it
 * reads as a missing work.
 */
export function WorkTile({ work, progress }: { work: EngineWork; progress?: string | null }) {
  const name = work.title || work.title_en || work.title_original || work.id;
  const chapters = number(work.chapters);
  const episodes = number(work.episodes);
  const src = coverUrl(work.cover);
  const [failed, setFailed] = useState(false);
  const showArt = Boolean(src) && !failed;
  return (
    <Link to={`/engine/work/${encodeURIComponent(work.id)}`} className="group block" aria-label={name}>
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl2 border border-line bg-card transition-colors group-hover:border-primaryLight/50">
        {showArt ? (
          <img
            src={src as string}
            alt={name}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <Initials name={name} />
        )}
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
