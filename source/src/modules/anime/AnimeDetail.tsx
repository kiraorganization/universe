import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronLeft, Film, Play, Plus, Star, Trash2 } from 'lucide-react';
import { db, newId } from '../../database/db';
import { useI18n } from '../../app/i18n';
import { useChapters, useWork } from '../../hooks/useLibrary';
import { saveMedia } from '../../services/storage/media';
import { addEpisode as addEpisodeTo, createSeason, deleteSeason, groupBySeason, moveEpisode, renameSeason, seasonsFor } from '../../services/library/seasons';
import type { Season } from '../../types';
import { Button } from '../../components/ui/Button';
import { Card, SectionCard } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Input, Select } from '../../components/ui/Field';
import { Rating } from '../../components/ui/Rating';
import { useToast } from '../../components/ui/Toast';

const watchedKey = (workId: string) => `anime.watched.${workId}`;
const posKey = (chapterId: string) => `anime.pos.${chapterId}`;

/** Episodes, watched state, rating, notes and local video playback for one anime work. */
export function AnimeDetail() {
  const { workId } = useParams();
  const { t } = useI18n();
  const { push } = useToast();
  const work = useWork(workId);
  const chapters = useChapters(workId) ?? [];
  const [watched, setWatched] = useState<string[]>([]);
  const [noteText, setNoteText] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState<string>('');
  const [seasonTitle, setSeasonTitle] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const notes = useLiveQuery(async () => (workId ? db.notes.where('workId').equals(workId).toArray() : []), [workId]);
  const video = useLiveQuery(async () => {
    if (!playing) return undefined;
    const page = (await db.pages.where('chapterId').equals(playing).toArray())[0];
    if (!page) return undefined;
    const media = await db.media_files.get(page.mediaId);
    return media ? { url: URL.createObjectURL(media.blob), mime: media.mimeType } : undefined;
  }, [playing]);

  useEffect(() => {
    if (!workId) return;
    db.app_settings.get(watchedKey(workId)).then((row) => setWatched(((row?.value as string[]) ?? []).slice()));
    void seasonsFor(workId).then(setSeasons);
  }, [workId]);

  async function toggleWatched(chapterId: string) {
    if (!workId) return;
    const next = watched.includes(chapterId) ? watched.filter((id) => id !== chapterId) : [...watched, chapterId];
    setWatched(next);
    await db.app_settings.put({ key: watchedKey(workId), value: next });
    if (next.length === chapters.length && chapters.length) {
      await db.works.update(workId, { libraryStatus: 'completed', updatedAt: Date.now() });
    }
  }

  async function addEpisode() {
    if (!workId || !episodeTitle.trim()) return;
    await addEpisodeTo(workId, seasonId || undefined, episodeTitle);
    setEpisodeTitle('');
    push(t('anime.episodeAdded'), 'success');
  }

  async function addSeason() {
    if (!workId) return;
    const season = await createSeason(workId, seasonTitle);
    setSeasonTitle('');
    setSeasons(await seasonsFor(workId));
    setSeasonId(season.id);
    push(t('anime.seasonAdded'), 'success');
  }

  async function attachVideo(file: File) {
    if (!workId) return;
    const chapterId = playing ?? chapters[0]?.id;
    if (!chapterId) {
      push(t('anime.addEpisodeFirst'), 'error');
      return;
    }
    const media = await saveMedia(file, 'page', file.name, 0, 0);
    const existing = (await db.pages.where('chapterId').equals(chapterId).toArray())[0];
    if (existing) await db.pages.delete(existing.id);
    await db.pages.put({
      id: newId('page'),
      chapterId,
      workId,
      index: 0,
      mediaId: media.id,
      width: 0,
      height: 0,
      byteSize: file.size,
      checksum: '',
      status: 'ok',
      sourceName: file.name,
    });
    await db.chapters.update(chapterId, { pageCount: 1 });
    setPlaying(chapterId);
    push(t('anime.videoAttached'), 'success');
  }

  async function saveNote() {
    if (!workId || !noteText.trim()) return;
    await db.notes.put({ id: newId('note'), workId, text: noteText.trim(), createdAt: Date.now() });
    setNoteText('');
  }

  if (!work) return <div className="p-6 text-sm text-muted">{t('doc.loading')}</div>;

  return (
    <div className="space-y-4" data-testid="anime-detail">
      <header className="flex items-center gap-2">
        <Link to="/anime" className="text-muted hover:text-ink" aria-label={t('common.back')}>
          <ChevronLeft size={18} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-ink">{work.title}</h1>
          <p className="text-[11px] text-muted">
            {chapters.length} {t('anime.episodes')} · {watched.length} {t('anime.watched')}
          </p>
        </div>
        <Badge tone={watched.length && watched.length === chapters.length ? 'ok' : 'neutral'}>
          {watched.length && watched.length === chapters.length ? t('anime.finished') : t('anime.watching')}
        </Badge>
      </header>

      <Card className="flex flex-wrap items-center gap-3 p-3">
        <Rating value={work.rating} onChange={(value) => void db.works.update(work.id, { rating: value || undefined, updatedAt: Date.now() })} label={t('work.rate')} />
        <div className="flex flex-1 gap-2">
          <Input value={episodeTitle} onChange={(e) => setEpisodeTitle(e.target.value)} placeholder={t('anime.episodeName')} className="h-9" data-testid="anime-episode-input" />
          <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => void addEpisode()} data-testid="anime-add-episode">
            {t('anime.addEpisode')}
          </Button>
        </div>
      </Card>

      <SectionCard title={t('anime.seasons')} action={<Film size={15} className="text-primaryLight" />}>
        <div className="flex flex-wrap items-center gap-2">
          <Input value={seasonTitle} onChange={(e) => setSeasonTitle(e.target.value)} placeholder={t('anime.seasonName')} className="h-9 max-w-[220px]" data-testid="anime-season-input" />
          <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => void addSeason()} data-testid="anime-add-season">
            {t('anime.addSeason')}
          </Button>
          <Select value={seasonId} onChange={(e) => setSeasonId(e.target.value)} className="h-9 w-auto min-w-[160px]" data-testid="anime-season-select">
            <option value="">{t('anime.noSeason')}</option>
            {seasons.map((season) => (
              <option key={season.id} value={season.id}>
                {season.number}. {season.title}
              </option>
            ))}
          </Select>
        </div>
        <ul className="mt-2 space-y-1 text-[12px]" data-testid="anime-season-list">
          {seasons.map((season) => (
            <li key={season.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {season.number}. {season.title}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const next = window.prompt(t('anime.seasonName'), season.title);
                  if (next) void renameSeason(season.id, next).then(() => seasonsFor(workId!).then(setSeasons));
                }}
                data-testid="anime-rename-season"
              >
                {t('common.edit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 size={12} />}
                onClick={() => void deleteSeason(season.id).then(() => seasonsFor(workId!).then(setSeasons))}
                aria-label={t('common.delete')}
              />
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard title={t('anime.episodes')} action={<Film size={15} className="text-primaryLight" />}>
        {chapters.length ? (
          <div className="space-y-3">
            {groupBySeason(chapters, seasons).map((group) => (
              <div key={group.season?.id ?? 'none'}>
                <h3 className="mb-1 text-[12px] font-semibold text-primaryLight">
                  {group.season ? `${group.season.number}. ${group.season.title}` : t('anime.noSeason')}
                </h3>
                <ul className="divide-y divide-line/70">
                  {group.chapters.map((chapter) => {
              const isWatched = watched.includes(chapter.id);
              return (
                <li key={chapter.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="anime-episode-row">
                  <span className="w-6 text-[11px] text-muted">{chapter.index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{chapter.title}</span>
                  <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => setPlaying(chapter.id)} data-testid="anime-play">
                    {t('anime.play')}
                  </Button>
                  <Button
                    size="sm"
                    variant={isWatched ? 'primary' : 'secondary'}
                    icon={<Check size={13} />}
                    onClick={() => void toggleWatched(chapter.id)}
                    data-testid="anime-watched-toggle"
                  >
                    {isWatched ? t('anime.watched') : t('anime.markWatched')}
                  </Button>
                  <Select
                    value={chapter.seasonId ?? ''}
                    onChange={(e) => void moveEpisode(chapter.id, e.target.value || undefined)}
                    className="h-8 w-auto min-w-[120px]"
                    aria-label={t('anime.moveToSeason')}
                  >
                    <option value="">{t('anime.noSeason')}</option>
                    {seasons.map((season) => (
                      <option key={season.id} value={season.id}>
                        {season.number}
                      </option>
                    ))}
                  </Select>
                </li>
              );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-4 text-center text-xs text-muted">{t('anime.noEpisodes')}</p>
        )}
      </SectionCard>

      <SectionCard title={t('anime.player')} action={<Star size={15} className="text-primaryLight" />}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept="video/*" className="hidden" data-testid="anime-video-input" onChange={(e) => e.target.files?.[0] && void attachVideo(e.target.files[0])} />
            <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} data-testid="anime-pick-video">
              {t('anime.chooseVideo')}
            </Button>
            <span className="text-[11px] text-muted">{t('anime.videoNote')}</span>
          </div>
          {video ? (
            <video
              ref={videoRef}
              src={video.url}
              controls
              className="w-full rounded-lg bg-black"
              data-testid="anime-video"
              onLoadedMetadata={async (e) => {
                // Capture the element before awaiting: the synthetic event is gone by then.
                const el = e.currentTarget;
                const duration = el.duration;
                if (!playing || !Number.isFinite(duration)) return;
                const row = await db.app_settings.get(posKey(playing));
                const at = (row?.value as number) ?? 0;
                if (at > 0 && at < duration - 3) el.currentTime = at;
              }}
              onTimeUpdate={(e) => {
                if (playing) void db.app_settings.put({ key: posKey(playing), value: Math.floor(e.currentTarget.currentTime) });
              }}
            />
          ) : (
            <p className="py-3 text-center text-xs text-muted">{t('anime.noVideo')}</p>
          )}
        </div>
      </SectionCard>

      <SectionCard title={t('doc.notes')} action={<Trash2 size={0} />}>
        <div className="flex gap-2">
          <Input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder={t('anime.notePlaceholder')} className="h-9" data-testid="anime-note-input" />
          <Button size="sm" variant="primary" onClick={() => void saveNote()} data-testid="anime-note-save">
            {t('common.save')}
          </Button>
        </div>
        <ul className="mt-2 space-y-1 text-[12px] text-muted">
          {(notes ?? []).map((row) => (
            <li key={row.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{row.text}</span>
              <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => void db.notes.delete(row.id)} aria-label={t('common.delete')} />
            </li>
          ))}
        </ul>
      </SectionCard>
    </div>
  );
}
