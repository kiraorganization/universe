/**
 * Imported files are untrusted. Before anything is stored we check the extension
 * against an allow-list and confirm the bytes match a real image signature.
 * SVG is deliberately not accepted: it can carry script.
 */

export const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

export const DOC_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
};

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

export function isImageName(name: string): boolean {
  return extensionOf(name) in IMAGE_MIME;
}

async function sniff(head: Uint8Array): Promise<string | null> {
  const b = head;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  )
    return 'image/webp';
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand.startsWith('avi')) return 'image/avif';
  }
  if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b) return 'application/epub+zip';
  return null;
}

export interface FileCheck {
  ok: boolean;
  mime: string | null;
  reason?: string;
}

export async function checkFile(file: File, kind: 'image' | 'document'): Promise<FileCheck> {
  const ext = extensionOf(file.name);
  const allowed = kind === 'image' ? IMAGE_MIME : DOC_MIME;
  if (!(ext in allowed)) return { ok: false, mime: null, reason: 'extension' };
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const mime = await sniff(head);
  if (!mime) return { ok: false, mime: null, reason: 'signature' };
  if (kind === 'image' && !mime.startsWith('image/')) return { ok: false, mime, reason: 'not-image' };
  if (kind === 'document' && !['application/pdf', 'application/epub+zip'].includes(mime))
    return { ok: false, mime, reason: 'not-document' };
  return { ok: true, mime };
}
