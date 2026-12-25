import type { Work } from '../../types';

/** Which language a work is actually readable in, from where it came and its name. */
export type WorkLanguage = 'ar' | 'en';

export const workLanguage = (work: Work): WorkLanguage => {
  if (work.sourceId === 'azora' || work.sourceId === 'mangatime') return 'ar';
  if (/[\u0600-\u06FF]/.test(work.title) && work.sourceId !== 'anilist') return 'ar';
  return 'en';
};

export type LibraryLanguage = 'ar' | 'en' | 'both';

export const LANGUAGE_KEY = 'sources.language';
