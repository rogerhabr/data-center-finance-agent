/**
 * A file, however it arrived, as something the extractor can read.
 *
 * The extractor reads PDF, PNG, JPEG, WebP and plain text. Most of what stakeholders send
 * is one of those or turns into one without loss of the figures:
 *
 *  - Word (.docx): the paragraphs' text, read from the document XML;
 *  - Excel (.xlsx): every sheet's cells, row by row, tab-separated, with the sheet named;
 *  - email (.eml), CSV, Markdown, JSON, HTML, plain text: read as the text they are.
 *
 * The libraries for Word and Excel are loaded only when such a file arrives, so the page
 * does not carry them otherwise. A format that cannot be read is refused with what to do
 * instead — never sent as something it is not.
 */

export type ExtractableMediaType = 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp';

export interface Extractable {
  name: string;
  mediaType: ExtractableMediaType;
  base64: string;
}

/** The route's ceiling, base64 characters (api/agent/[action].ts MAX_DOCUMENT_BASE64). */
export const MAX_BASE64 = 1_800_000;

const PASS_THROUGH: Readonly<Record<string, ExtractableMediaType>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const AS_TEXT = new Set(['txt', 'text', 'eml', 'csv', 'tsv', 'md', 'json', 'html', 'htm', 'xml']);

const extension = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '');

function base64Of(bytes: Uint8Array): string {
  // Chunked: String.fromCharCode over a whole PDF overflows the call stack.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const textBase64 = (text: string) => base64Of(new TextEncoder().encode(text));

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** The text of a Word document, a paragraph to a line. */
export async function docxText(bytes: ArrayBuffer): Promise<string> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This Word file has no document body.');
  return xml
    .split(/<\/w:p>/)
    .map((p) => decodeEntities([...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')))
    .filter((line) => line.trim())
    .join('\n');
}

/** Every sheet of a workbook, row by row, cells tab-separated, each sheet named. */
export async function xlsxText(bytes: ArrayBuffer): Promise<string> {
  const ExcelJS = (await import('exceljs')).default;
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const out: string[] = [];
  book.eachSheet((sheet) => {
    out.push(`Sheet: ${sheet.name}`);
    sheet.eachRow((row) => {
      const cells = (row.values as unknown[]).slice(1).map((v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'object' && v !== null && 'result' in v) return String((v as { result: unknown }).result ?? '');
        if (typeof v === 'object' && v !== null && 'richText' in v) return ((v as { richText: Array<{ text: string }> }).richText ?? []).map((r) => r.text).join('');
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        return String(v);
      });
      out.push(cells.join('\t'));
    });
  });
  return out.join('\n');
}

export type FileRead = { ok: true; document: Extractable } | { ok: false; why: string };

/** Read one file into something the extractor accepts, or say why it cannot be. */
export async function toExtractable(file: Blob & { name: string }): Promise<FileRead> {
  const ext = extension(file.name);
  try {
    let document: Extractable;
    if (PASS_THROUGH[ext]) {
      document = { name: file.name, mediaType: PASS_THROUGH[ext], base64: base64Of(new Uint8Array(await file.arrayBuffer())) };
    } else if (AS_TEXT.has(ext)) {
      document = { name: file.name, mediaType: 'text/plain', base64: textBase64(await file.text()) };
    } else if (ext === 'docx') {
      document = { name: file.name, mediaType: 'text/plain', base64: textBase64(await docxText(await file.arrayBuffer())) };
    } else if (ext === 'xlsx') {
      document = { name: file.name, mediaType: 'text/plain', base64: textBase64(await xlsxText(await file.arrayBuffer())) };
    } else if (ext === 'doc' || ext === 'xls' || ext === 'msg' || ext === 'ppt' || ext === 'pptx') {
      return { ok: false, why: `${file.name} is in an older or closed format this page cannot read. Save it as PDF — or paste its text — and add it again.` };
    } else {
      return { ok: false, why: `${file.name} is not a format this page reads. PDF, an image, Word, Excel, email or text will do; or paste the text.` };
    }
    if (document.base64.length > MAX_BASE64) {
      return { ok: false, why: `${file.name} is too large to read here. Send the pages that matter, or split it.` };
    }
    return { ok: true, document };
  } catch (error) {
    return { ok: false, why: `${file.name} could not be read: ${error instanceof Error ? error.message : 'unreadable'}.` };
  }
}
