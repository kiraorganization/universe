/**
 * Where an anime episode can legally be watched. Only official publishers: a
 * channel run by the studio or the licensed distributor. Nothing here links to a
 * site that re-hosts someone else's episodes.
 *
 * Every entry opens a YouTube search on the channel for the work's title, which
 * is the honest way to offer a source whose catalogue changes weekly; the app
 * never claims a specific episode exists when it has not seen it.
 */
export interface OfficialChannel {
  name: string;
  handle: string;
  /** Why this one is worth trying first, in the person's own language. */
  note: string;
  /** How likely it is to answer from anywhere, best first. */
  reach: 'world' | 'wide' | 'region';
}

export const OFFICIAL_CHANNELS: OfficialChannel[] = [
  {
    name: 'Toei Animation',
    handle: '@ToeiAnimationOfficial',
    note: 'قناة الاستوديو الرسمية (دريجون بول، ديجيمون، ون بيس).',
    reach: 'world',
  },
  {
    name: 'Muse Asia',
    handle: '@MuseAsia',
    note: 'ناشر رسمي بينشر حلقات كاملة، وتوفره بيختلف من بلد لبلد.',
    reach: 'region',
  },
  {
    name: 'Ani-One Asia',
    handle: '@AniOneAsia',
    note: 'ناشر رسمي لحلقات موسمية، وتوفره بيختلف من بلد لبلد.',
    reach: 'region',
  },
  {
    name: 'Crunchyroll',
    handle: '@crunchyroll',
    note: 'مقاطع وتريلرات رسمية؛ الحلقات الكاملة على منصتهم.',
    reach: 'wide',
  },
];

/** A YouTube search inside one official channel for a specific work. */
export function channelSearchUrl(handle: string, title: string): string {
  return `https://www.youtube.com/${handle}/search?query=${encodeURIComponent(title)}`;
}

/**
 * The two platforms that actually carry anime in Egypt. Their episodes are
 * DRM-protected, so the app never embeds them: it opens the platform's own
 * search for the work and lets the platform play it.
 */
export const PLATFORMS: Array<{ name: string; url: (title: string) => string; note: string; prefer: 'en' | 'ar' }> = [
  {
    name: 'Crunchyroll',
    url: (title) => `https://www.crunchyroll.com/search?q=${encodeURIComponent(title)}`,
    note: 'كتالوج كبير، وفيه طبقة مجانية بمقاطع.',
    prefer: 'en',
  },
  {
    name: 'شاهد',
    url: (title) => `https://shahid.mbc.net/search?term=${encodeURIComponent(title)}`,
    note: 'منصة عربية، وفيها أنمي مدبلج ومترجم.',
    prefer: 'ar',
  },
];

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}
