/**
 * Why a chapter did not open.
 *
 * The reader's own error is a code from the source adapter ('no-pages',
 * 'at-home 404', a thrown fetch error…). Showing one generic line for all of
 * them hides whether the source refused, is down, or has no pages for this
 * chapter, so the code is turned into the cause it actually names. Nothing is
 * guessed: an unrecognised code is shown as it is.
 */
export interface ChapterErrorText {
  title: string;
  body: string;
}

export function explainChapterError(error: string | null): ChapterErrorText {
  const code = String(error ?? '').trim();
  if (!code) return { title: 'الفصل مش راد', body: 'المصدر مرجّعش صفحات للفصل ده.' };

  if (/^(no-pages|empty-chapter|cover-only|bad-chapter)$/i.test(code)) {
    if (code === 'bad-chapter') return { title: 'رقم الفصل مش صحيح', body: 'الرابط فيه رقم فصل مش رقم.' };
    return {
      title: 'المصدر مارجّعش صفحات',
      body: 'المصدر رد، بس مفيش صور صفحات للفصل ده عنده — مش مشكلة اتصال.',
    };
  }

  const status = code.match(/\b([45]\d\d)\b/);
  if (status) {
    const n = status[1];
    if (n === '404' || n === '410') return { title: `المصدر رد ${n}`, body: 'الفصل مش موجود عند المصدر (اتشال أو اتقفل).' };
    if (n === '403' || n === '401') return { title: `المصدر رد ${n}`, body: 'المصدر بيرفض الطلب — حماية أو صلاحية.' };
    if (n === '429') return { title: 'المصدر رد 429', body: 'المصدر بيحدد عدد الطلبات — استنى شوية وجرّب تاني.' };
    if (n.startsWith('5')) return { title: `المصدر رد ${n}`, body: 'المصدر عنده عطل من ناحيته.' };
  }

  if (/fetch|network|timeout|abort|failed to load|load failed/i.test(code)) {
    return { title: 'المصدر مش راد', body: 'الطلب للمصدر مارجعش خالص (شبكة أو مهلة). جرّب تاني.' };
  }

  return { title: 'الفصل مش راد', body: `المصدر رجّع خطأ: ${code}` };
}
