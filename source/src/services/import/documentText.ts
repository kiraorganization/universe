/**
 * Turns a plain text / markdown / EPUB file into chapters the reader can show.
 * Nothing here fetches anything: the bytes come from the user's own file.
 */

export interface TextChapter {
  title: string;
  /** sanitised HTML, safe to render with dangerouslySetInnerHTML */
  html: string;
  /** plain text, used for search inside the chapter */
  text: string;
}

const HEADING =
  /^\s*(?:#{1,3}\s*)?(?:الفصل|فصل|الباب|باب|الجزء|chapter|Chapter|CHAPTER|part|Part|PART)(?=[\s:：]|$)[^\n]*$/m;

/** Splits a book-sized text file on chapter headings; one chapter when it has none. */
export function splitTextChapters(raw: string, fallbackTitle = 'النص'): TextChapter[] {
  const text = raw.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const starts: number[] = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    // A heading is short and does not end like a sentence, so a body line that
    // happens to start with "Chapter" is not mistaken for a new chapter.
    if (HEADING.test(line) && trimmed.length <= 60 && !/[.!?،؛:]$/.test(trimmed)) starts.push(index);
  });

  const chunks: Array<{ title: string; body: string }> = [];
  if (!starts.length) {
    chunks.push({ title: fallbackTitle, body: text });
  } else if (starts[0] > 0) {
    // Text before the first heading is the book's intro; it must not be dropped.
    chunks.push({ title: fallbackTitle, body: lines.slice(0, starts[0]).join('\n') });
  }
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : lines.length;
    const title = lines[start].replace(/^#{1,3}\s*/, '').trim();
    chunks.push({ title: title || `${fallbackTitle} ${i + 1}`, body: lines.slice(start + 1, end).join('\n') });
  });

  return chunks
    .map((chunk) => {
      const body = chunk.body.trim();
      return {
        title: chunk.title,
        text: body,
        html: body
          .split(/\n{2,}/)
          .map((para) => `<p>${escapeHtml(para.trim()).replace(/\n/g, '<br />')}</p>`)
          .join(''),
      };
    })
    .filter((chunk) => chunk.text.length > 0 || chunk.title);
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Removes scripts, styles, event handlers and remote resources from book HTML. */
export function sanitizeBookHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, link, img, video, audio, form, input').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || attr.name === 'style' || attr.name === 'src') el.removeAttribute(attr.name);
    }
  });
  return doc.body.innerHTML;
}

/* --------------------------------- EPUB ---------------------------------- */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  dataOffset: number;
}

function readZipEntries(buffer: ArrayBuffer): ZipEntry[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66000; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not-a-zip');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    entries.push({ name, method, compressedSize, dataOffset: localOffset + 30 + localNameLength + localExtraLength });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntry(buffer: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const slice = buffer.slice(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(slice);
  if (entry.method !== 8) throw new Error('unsupported-compression');
  const stream = new Blob([slice]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

/** Reads an EPUB into ordered chapters using its own spine. No network, no remote assets. */
export async function readEpub(file: File): Promise<TextChapter[]> {
  const buffer = await file.arrayBuffer();
  const entries = readZipEntries(buffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const containerEntry = byName.get('META-INF/container.xml');
  if (!containerEntry) throw new Error('no-container');
  const container = new DOMParser().parseFromString(await readEntry(buffer, containerEntry), 'application/xml');
  const opfPath = container.querySelector('rootfile')?.getAttribute('full-path');
  if (!opfPath) throw new Error('no-package');
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opfEntry = byName.get(opfPath);
  if (!opfEntry) throw new Error('no-package');
  const opf = new DOMParser().parseFromString(await readEntry(buffer, opfEntry), 'application/xml');

  const manifest = new Map<string, string>();
  opf.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) manifest.set(id, decodeURIComponent(href));
  });

  const order: string[] = [];
  opf.querySelectorAll('spine > itemref').forEach((ref) => {
    const href = manifest.get(ref.getAttribute('idref') ?? '');
    if (href) order.push(base + href);
  });

  const chapters: TextChapter[] = [];
  for (const [position, href] of order.entries()) {
    const entry = byName.get(href) ?? byName.get(href.replace(/^\.\//, ''));
    if (!entry) continue;
    const raw = await readEntry(buffer, entry);
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    const title =
      doc.querySelector('h1, h2, h3, title')?.textContent?.trim() || `فصل ${position + 1}`;
    const html = sanitizeBookHtml(raw);
    const text = doc.body.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    if (!text) continue;
    chapters.push({ title, html, text });
  }
  if (!chapters.length) throw new Error('empty-epub');
  return chapters;
}
