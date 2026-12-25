import { useEffect, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select, Textarea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Rating } from '../../components/ui/Rating';
import { CoverImage } from '../../components/ui/CoverImage';
import { useCategories } from '../../hooks/useLibrary';
import { db, newId } from '../../database/db';
import { inspectImage, saveMedia } from '../../services/storage/media';
import { checkFile } from '../../services/security/validateFile';
import { useI18n } from '../../app/i18n';
import { useToast } from '../../components/ui/Toast';
import type { LibraryStatus, Work, WorkStatus, WorkType } from '../../types';

export interface WorkFormValues {
  title: string;
  titleEn: string;
  authorName: string;
  description: string;
  status: WorkStatus;
  type: WorkType;
  libraryStatus: LibraryStatus;
  rating: number;
  categoryIds: string[];
  coverMediaId?: string;
}

const empty = (type: WorkType): WorkFormValues => ({
  title: '',
  titleEn: '',
  authorName: '',
  description: '',
  status: 'ongoing',
  type,
  libraryStatus: type === 'anime' ? 'plan_to_watch' : 'plan_to_read',
  rating: 0,
  categoryIds: [],
});

export function WorkFormModal({
  open,
  onClose,
  work,
  defaultType = 'manga',
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  work?: Work;
  defaultType?: WorkType;
  onSaved?: (id: string) => void;
}) {
  const { t } = useI18n();
  const { push } = useToast();
  const categories = useCategories() ?? [];
  const [values, setValues] = useState<WorkFormValues>(empty(defaultType));
  const [newCategory, setNewCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (work) {
      setValues({
        title: work.title,
        titleEn: work.titleEn ?? '',
        authorName: work.authorName ?? '',
        description: work.description ?? '',
        status: work.status,
        type: work.type,
        libraryStatus: work.libraryStatus,
        rating: work.rating ?? 0,
        categoryIds: work.categoryIds ?? [],
        coverMediaId: work.coverMediaId,
      });
    } else {
      setValues(empty(defaultType));
    }
  }, [open, work, defaultType]);

  const set = <K extends keyof WorkFormValues>(key: K, value: WorkFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  async function addCategory() {
    const name = newCategory.trim();
    if (!name) return;
    const existing = categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!values.categoryIds.includes(existing.id)) set('categoryIds', [...values.categoryIds, existing.id]);
      setNewCategory('');
      return;
    }
    const id = newId('cat');
    await db.categories.put({ id, name, nameEn: name });
    set('categoryIds', [...values.categoryIds, id]);
    setNewCategory('');
  }

  async function pickCover(file: File) {
    const check = await checkFile(file, 'image');
    if (!check.ok) {
      setError(t('import.warningCorrupt'));
      return;
    }
    const size = await inspectImage(file);
    if (!size.ok) {
      setError(t('import.warningCorrupt'));
      return;
    }
    const media = await saveMedia(file, 'cover', file.name, size.width, size.height);
    set('coverMediaId', media.id);
  }

  async function save() {
    if (!values.title.trim()) {
      setError(t('common.required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const now = Date.now();
      if (work) {
        // Editing metadata never changes the id and never touches chapters or pages.
        await db.works.update(work.id, {
          title: values.title.trim(),
          titleEn: values.titleEn.trim() || undefined,
          authorName: values.authorName.trim() || undefined,
          description: values.description.trim() || undefined,
          status: values.status,
          libraryStatus: values.libraryStatus,
          rating: values.rating || undefined,
          categoryIds: values.categoryIds,
          coverMediaId: values.coverMediaId,
          updatedAt: now,
        });
        push(t('toast.saved'), 'success');
        onSaved?.(work.id);
      } else {
        const id = newId('work');
        await db.works.put({
          id,
          type: values.type,
          title: values.title.trim(),
          titleEn: values.titleEn.trim() || undefined,
          authorName: values.authorName.trim() || undefined,
          description: values.description.trim() || undefined,
          status: values.status,
          categoryIds: values.categoryIds,
          rating: values.rating || undefined,
          libraryStatus: values.libraryStatus,
          coverMediaId: values.coverMediaId,
          createdAt: now,
          updatedAt: now,
        });
        push(t('toast.saved'), 'success');
        onSaved?.(id);
      }
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={work ? t('work.edit') : t('manga.addWork')}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={save} loading={busy} data-testid="work-save">
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
        <div className="space-y-2">
          <CoverImage mediaId={values.coverMediaId} title={values.title || '—'} className="aspect-[2/3] w-full" />
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<ImagePlus size={14} />} onClick={() => fileRef.current?.click()}>
              {t('common.add')}
            </Button>
            {values.coverMediaId ? (
              <Button size="sm" variant="ghost" icon={<X size={14} />} onClick={() => set('coverMediaId', undefined)}>
                {t('common.remove')}
              </Button>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pickCover(f);
              e.target.value = '';
            }}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('work.details')} className="sm:col-span-2">
            <Input
              value={values.title}
              onChange={(e) => set('title', e.target.value)}
              placeholder="اسم العمل"
              data-testid="work-title"
            />
          </Field>
          <Field label="English title">
            <Input value={values.titleEn} onChange={(e) => set('titleEn', e.target.value)} dir="ltr" />
          </Field>
          <Field label={t('work.author')}>
            <Input value={values.authorName} onChange={(e) => set('authorName', e.target.value)} />
          </Field>
          <Field label={t('search.type')}>
            <Select value={values.type} onChange={(e) => set('type', e.target.value as WorkType)} disabled={!!work}>
              <option value="manga">Manga / Manhwa</option>
              <option value="anime">Anime</option>
              <option value="novel">Novel</option>
              <option value="book">Book</option>
            </Select>
          </Field>
          <Field label={t('work.status')}>
            <Select value={values.status} onChange={(e) => set('status', e.target.value as WorkStatus)}>
              <option value="ongoing">{t('work.status.ongoing')}</option>
              <option value="completed">{t('work.status.completed')}</option>
              <option value="hiatus">{t('work.status.hiatus')}</option>
              <option value="planned">{t('work.status.planned')}</option>
            </Select>
          </Field>
          <Field label={t('work.libraryStatus')}>
            <Select
              value={values.libraryStatus}
              onChange={(e) => set('libraryStatus', e.target.value as LibraryStatus)}
            >
              <option value="reading">{t('library.reading')}</option>
              <option value="watching">{t('library.watching')}</option>
              <option value="completed">{t('library.completed')}</option>
              <option value="paused">{t('library.paused')}</option>
              <option value="plan_to_read">{t('library.planToRead')}</option>
              <option value="plan_to_watch">{t('library.planToWatch')}</option>
              <option value="none">{t('common.none')}</option>
            </Select>
          </Field>
          <Field label={t('work.rate')}>
            <Rating value={values.rating} onChange={(v) => set('rating', v)} label={t('work.rate')} />
          </Field>
          <Field label={t('work.description')} className="sm:col-span-2">
            <Textarea value={values.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
          <Field label={t('work.categories')} className="sm:col-span-2">
            <div className="flex flex-wrap gap-1.5">
              {categories.map((c) => {
                const active = values.categoryIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      set(
                        'categoryIds',
                        active ? values.categoryIds.filter((id) => id !== c.id) : [...values.categoryIds, c.id],
                      )
                    }
                    className={
                      active
                        ? 'rounded-full border border-primary/40 bg-primary/15 px-2.5 py-1 text-[12px] text-primaryLight'
                        : 'rounded-full border border-line bg-card px-2.5 py-1 text-[12px] text-muted'
                    }
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-2">
              <Input
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="تصنيف جديد"
                className="h-9"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void addCategory();
                  }
                }}
              />
              <Button size="sm" onClick={addCategory}>
                {t('common.add')}
              </Button>
            </div>
          </Field>
          {error ? <p className="text-xs text-danger sm:col-span-2">{error}</p> : null}
        </div>
      </div>
    </Modal>
  );
}
