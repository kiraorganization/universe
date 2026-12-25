import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Sparkles } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { proxiedUrl } from '../../services/discovery/arabicChapters';
import { recommendFor, setLike, type RecommendItem } from '../../services/api/community';

const LIKES_KEY = 'kira:likes';

const readLikes = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(LIKES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return [];
  }
};

const writeLikes = (ids: string[]) => {
  try {
    localStorage.setItem(LIKES_KEY, JSON.stringify(ids));
  } catch {
    /* private mode: likes stay for this session only */
  }
};

/** The works this device liked, newest first. */
export function likedWorkIds(): string[] {
  return readLikes();
}

/** A heart on a work. The device remembers it, and the service is told too. */
export function LikeButton({ workId }: { workId: string }) {
  const { t } = useI18n();
  const [liked, setLiked] = useState<boolean>(() => readLikes().includes(workId));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLiked(readLikes().includes(workId));
  }, [workId]);

  const toggle = async () => {
    const next = !liked;
    setLiked(next);
    setFailed(false);
    const ids = readLikes().filter((id) => id !== workId);
    writeLikes(next ? [workId, ...ids] : ids);
    try {
      await setLike(workId, next);
    } catch {
      // The local choice stands; the service is told again on the next like.
      setFailed(true);
    }
  };

  return (
    <Button
      variant={liked ? 'primary' : 'secondary'}
      size="sm"
      icon={<Heart size={14} />}
      onClick={() => void toggle()}
      data-testid="like-button"
      title={failed ? t('community.likePending') : undefined}
    >
      {liked ? t('community.liked') : t('community.like')}
    </Button>
  );
}

/** Similar works for a work, with the reason the service gives. */
interface LibraryEntry {
  cover?: string | null;
  section?: string | null;
  chapters?: number | null;
}

let coverMapPromise: Promise<Record<string, LibraryEntry>> | null = null;
const covers = () => {
  coverMapPromise ??= fetch(`${import.meta.env.BASE_URL}covers.json`)
    .then((res) => (res.ok ? res.json() : {}))
    .then((raw: Record<string, string | LibraryEntry | null>) => {
      // The file carries both shapes: a bare URL, and an object that also names
      // the section and the chapter count. Both are read as the same thing.
      const out: Record<string, LibraryEntry> = {};
      for (const [id, value] of Object.entries(raw ?? {})) {
        if (!value) continue;
        out[id] = typeof value === 'string' ? { cover: value } : value;
      }
      return out;
    })
    .catch(() => ({}));
  return coverMapPromise;
};

export function RecommendStrip({ workId, title, genres }: { workId: string; title?: string; genres?: string[] | null }) {
  const { t } = useI18n();
  const [items, setItems] = useState<RecommendItem[] | null>(null);
  const [error, setError] = useState(false);
  const [coverById, setCoverById] = useState<Record<string, LibraryEntry>>({});

  useEffect(() => {
    let alive = true;
    setItems(null);
    recommendFor(workId, genres)
      .then((data) => alive && setItems(data.items))
      .catch(() => alive && setError(true));
    covers().then((map) => alive && setCoverById(map));
    return () => {
      alive = false;
    };
  }, [workId]);

  if (error) return null;
  if (items === null) return null;

  // A suggestion is only worth showing when it is the same kind of work, has its
  // own artwork and actually has chapters: a Japanese light novel offered to
  // someone reading a Korean manhwa is noise, and a card with a letter on it is
  // worse than no card.
  const ownSection = coverById[workId]?.section ?? null;
  const shown = items
    .filter((item) => {
      const entry = coverById[item.id];
      const section = item.section ?? entry?.section ?? null;
      if (ownSection && section && section !== ownSection) return false;
      const cover = item.cover ?? entry?.cover ?? null;
      const chapters = entry?.chapters ?? null;
      return Boolean(cover) && (chapters === null || chapters > 0);
    })
    .slice(0, 6);
  // Nothing suitable came back from the service: the shelf itself is the next
  // best source, and it is the same medium by construction.
  const local: RecommendItem[] = ownSection
    ? Object.entries(coverById)
        .filter(([id, entry]) => id !== workId && entry.section === ownSection && entry.cover && (entry.chapters ?? 0) > 0)
        .sort((a, b) => (b[1].chapters ?? 0) - (a[1].chapters ?? 0))
        .slice(0, Math.max(0, 6 - shown.length))
        .map(([id, entry]) => ({ id, title: id, cover: entry.cover, section: entry.section ?? undefined }))
    : [];
  const finalItems = [...shown, ...local];
  if (!finalItems.length) return null;

  return (
    <section className="space-y-2" data-testid="recommend-strip">
      <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        <Sparkles size={14} className="text-primaryLight" />
        {title ?? t('community.similar')}
      </h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {finalItems.map((item) => (
          <Link
            key={item.id}
            to={item.section ? `/sections/${item.section}/${item.id}` : `/manga/${item.id}`}
            className="overflow-hidden rounded-xl2 border border-line/70 bg-surface"
            data-testid={`recommend-${item.id}`}
          >
            <span className="block aspect-[2/3] w-full overflow-hidden bg-line/40">
              {item.cover || coverById[item.id]?.cover ? (
                <img src={proxiedUrl(item.cover ?? coverById[item.id]?.cover ?? '')} alt="" loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-muted">
                  {item.title.slice(0, 1)}
                </span>
              )}
            </span>
            <span className="block px-1.5 py-1">
              <span className="line-clamp-2 block text-[10px] leading-4 text-ink">{item.title}</span>
              {item.reason ? <span className="block text-[9px] text-muted">{item.reason}</span> : null}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
