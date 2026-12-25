import { describe, expect, it } from 'vitest';
import { sanitizeBookHtml, splitTextChapters } from '../../src/services/import/documentText';
import { detectDirection } from '../../src/engines/document-reader/DocumentReader';

const mixed = `مقدمة قصيرة

الفصل الأول
نص عربي فيه English words ورقم 2026.

الفصل الثاني
Chapter two body.`;

describe('text chapter splitting', () => {
  it('splits on Arabic and English chapter headings and keeps order', () => {
    const chapters = splitTextChapters(mixed, 'مقدمة');
    expect(chapters.map((c) => c.title)).toEqual(['مقدمة', 'الفصل الأول', 'الفصل الثاني']);
    expect(chapters[1].text).toContain('English words');
  });

  it('keeps a file with no headings as one chapter', () => {
    const chapters = splitTextChapters('سطر واحد\nوسطر تاني');
    expect(chapters).toHaveLength(1);
    expect(chapters[0].html).toContain('<p>');
  });

  it('escapes HTML in the source text instead of trusting it', () => {
    const chapters = splitTextChapters('نص فيه <script>alert(1)</script> ونهاية');
    expect(chapters[0].html).not.toContain('<script>');
    expect(chapters[0].html).toContain('&lt;script&gt;');
  });

  it('strips scripts, styles and remote images from book HTML', () => {
    const html = sanitizeBookHtml('<p onclick="x()">hi</p><script>bad()</script><img src="http://x/y.png"><style>p{}</style>');
    expect(html).toContain('hi');
    expect(html).not.toMatch(/script|onclick|<img|style>/i);
  });

  it('detects direction from the dominant script', () => {
    expect(detectDirection('نص عربي كتير English')).toBe('rtl');
    expect(detectDirection('English text with 2 Arabic حروف')).toBe('ltr');
  });
});
