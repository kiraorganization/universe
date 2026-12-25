import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/database/db';
import { addEpisode, createSeason, deleteSeason, groupBySeason, moveEpisode, renameSeason, seasonsFor } from '../../src/services/library/seasons';
import type { Work } from '../../src/types';

const work: Work = {
  id: 'w1',
  type: 'anime',
  title: 'أنمي',
  status: 'ongoing',
  categoryIds: [],
  libraryStatus: 'watching',
  createdAt: 0,
  updatedAt: 0,
};

describe('seasons', () => {
  beforeEach(async () => {
    await Promise.all([db.works.clear(), db.chapters.clear(), db.seasons.clear()]);
    await db.works.put(work);
  });

  it('creates seasons in order and renames them', async () => {
    const first = await createSeason('w1', 'الموسم الأول');
    const second = await createSeason('w1', '');
    expect(second.number).toBe(2);
    expect(second.title).toBe('الموسم 2');
    await renameSeason(first.id, 'البداية');
    expect((await seasonsFor('w1'))[0].title).toBe('البداية');
  });

  it('numbers episodes inside their own season and keeps a global index', async () => {
    const s1 = await createSeason('w1', 'S1');
    const s2 = await createSeason('w1', 'S2');
    const a = await addEpisode('w1', s1.id, '');
    const b = await addEpisode('w1', s1.id, '');
    const c = await addEpisode('w1', s2.id, '');
    expect([a.number, b.number, c.number]).toEqual([1, 2, 1]);
    expect([a.index, b.index, c.index]).toEqual([0, 1, 2]);
  });

  it('groups episodes by season and keeps unassigned ones separate', async () => {
    const s1 = await createSeason('w1', 'S1');
    await addEpisode('w1', s1.id, 'A');
    await addEpisode('w1', undefined, 'B');
    const groups = groupBySeason(await db.chapters.where('workId').equals('w1').toArray(), await seasonsFor('w1'));
    expect(groups.map((g) => g.season?.title ?? 'none')).toEqual(['S1', 'none']);
  });

  it('moves an episode between seasons', async () => {
    const s1 = await createSeason('w1', 'S1');
    const s2 = await createSeason('w1', 'S2');
    const ep = await addEpisode('w1', s1.id, 'A');
    await moveEpisode(ep.id, s2.id);
    expect((await db.chapters.get(ep.id))?.seasonId).toBe(s2.id);
  });

  it('deleting a season keeps its episodes', async () => {
    const s1 = await createSeason('w1', 'S1');
    await addEpisode('w1', s1.id, 'A');
    await deleteSeason(s1.id);
    const chapters = await db.chapters.where('workId').equals('w1').toArray();
    expect(chapters).toHaveLength(1);
    expect(chapters[0].seasonId).toBeUndefined();
    expect(await db.seasons.count()).toBe(0);
  });
});
