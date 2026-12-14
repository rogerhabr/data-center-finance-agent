import JSZip from 'jszip';

/**
 * Turning a file somebody has into a document the reader can read.
 *
 * The extraction layer accepts five media types — PDF, plain text and three image
 * formats — because those are what the model reads natively. Employers do not send those.
 * They send Word, and they send Excel, and the first real requirements document this
 * project was pointed at arrived as a `.docx`, which meant its text had to be lifted out
 * by hand before any of the machinery below it could run. This file is that step, done
 * once and in one place.
 *
 * It converts rather than interprets. A `.docx` becomes its own text, a workbook becomes
 * its own cells, and nothing here decides what any of it means. Two properties are worth
 * stating because the gates above depend on them:
 *
 *  - a document that became text carries that text back with it, so a quote taken from it
 *    can be checked against the source character by character rather than trusted;
 *  - a format that cannot be read is refused by name, never silently delivered empty. An
 *    empty document reads as a document that states nothing, which is the one answer a
 *    requirements pass must never get wrong.
 *
 * No dependency was added for this. `jszip` and `exceljs` are already here — a `.docx` is
 * a zip with an XML document inside it, and the workbook writer already carries the reader.
 */

/** What the model reads natively. The extraction layer's `mediaType`, unchanged. */
export type ReadableMedia = 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp';

export interface SourceFile {
  name: string;
  /** What the browser or caller claimed. Often wrong or empty, so the extension wins. */
  mediaType?: string;
  bytes: Uint8Array;
}

export interface ConvertedDocument {
  name: string;
  mediaType: ReadableMedia;
  /** Base64 with no newlines, as the route and the model expect. */
  base64: string;
  /**
   * The document's own text, when this document became text.
   *
   * Null for a PDF or an image, which go to the model as themselves. The difference
   * matters: with the text in hand a quote can be verified, and without it a quote can
   * only be believed.
   */
  text: string | null;
}

export type ConvertOutcome =
  | { kind: 'converted'; document: ConvertedDocument }
  | { kind: 'unsupported'; why: string };

/** Formats that are read as text, by extension. */
const TEXTUAL = ['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.xml', '.htm', '.html', '.rtf'];

/** The largest text taken from one file, characters. Past this a requirements pass is being asked the wrong question. */
export const MAX_TEXT_CHARS = 400_000;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  // btoa in the browser, Buffer on the server. Both are present where this runs.
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

function asTextDocument(name: string, text: string): ConvertOutcome {
  const trimmed = text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
  if (!trimmed.trim()) return { kind: 'unsupported', why: `"${name}" holds no readable text.` };
  const bytes = new TextEncoder().encode(trimmed);
  return { kind: 'converted', document: { name, mediaType: 'text/plain', base64: base64Of(bytes), text: trimmed } };
}

/** XML entities that appear in Word's output. */
function decodeEntities(xml: string): string {
  return xml
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&'); // last, so &amp;lt; does not become <
}

/**
 * The text of a WordprocessingML body.
 *
 * Exported for its own test. Table structure is kept as tabs and newlines because an
 * employer's requirements are very often a table, and a table flattened into a single
 * line of prose stops being a list of requirements.
 */
export function textFromWordXml(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    // A cell's last paragraph ends the cell, not a line: otherwise every cell is its own row.
    .replace(/<\/w:p><\/w:tc>/g, '\t')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n');
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\t{2,}/g, '\t')
    .trim();
}

async function fromDocx(file: SourceFile): Promise<ConvertOutcome> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file.bytes);
  } catch {
    return { kind: 'unsupported', why: `"${file.name}" is not a readable Word file.` };
  }
  // The body, then anything Word spilled into headers and footers, in reading order.
  const parts: string[] = [];
  const body = zip.file('word/document.xml');
  if (!body) return { kind: 'unsupported', why: `"${file.name}" has no Word document inside it.` };
  parts.push(textFromWordXml(await body.async('string')));
  for (const name of Object.keys(zip.files).sort()) {
    if (!/^word\/(header|footer)\d*\.xml$/.test(name)) continue;
    const extra = textFromWordXml(await zip.files[name].async('string'));
    if (extra) parts.push(extra);
  }
  return asTextDocument(file.name, parts.filter(Boolean).join('\n\n'));
}

async function fromWorkbook(file: SourceFile): Promise<ConvertOutcome> {
  let ExcelJS: typeof import('exceljs');
  try {
    ExcelJS = await import('exceljs');
  } catch {
    return { kind: 'unsupported', why: 'The workbook reader is not available here.' };
  }
  const book = new ExcelJS.Workbook();
  try {
    // exceljs wants a Node Buffer or an ArrayBuffer; the bytes we hold are neither by name.
    await book.xlsx.load(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) as ArrayBuffer);
  } catch {
    return { kind: 'unsupported', why: `"${file.name}" is not a readable workbook.` };
  }
  const lines: string[] = [];
  book.eachSheet((sheet) => {
    lines.push(`Sheet: ${sheet.name}`);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => {
        const v = cell.value;
        if (v === null || v === undefined) {
          cells.push('');
        } else if (typeof v === 'object' && 'result' in (v as unknown as Record<string, unknown>)) {
          // A formula cell: the cached result is the figure a reader would see.
          const r = (v as { result?: unknown }).result;
          cells.push(r === null || r === undefined ? '' : String(r));
        } else if (typeof v === 'object' && 'text' in (v as unknown as Record<string, unknown>)) {
          cells.push(String((v as { text?: unknown }).text ?? ''));
        } else if (v instanceof Date) {
          cells.push(v.toISOString().slice(0, 10));
        } else {
          cells.push(String(v));
        }
      });
      while (cells.length && cells[cells.length - 1] === '') cells.pop();
      if (cells.some((c) => c !== '')) lines.push(cells.join('\t'));
    });
    lines.push('');
  });
  return asTextDocument(file.name, lines.join('\n'));
}

/**
 * A file as the reader can take it, or a refusal naming the format.
 *
 * The extension decides, not the claimed media type: browsers report `.docx` as
 * `application/octet-stream` often enough that trusting the claim loses real documents.
 */
export async function convert(file: SourceFile): Promise<ConvertOutcome> {
  if (file.bytes.byteLength === 0) return { kind: 'unsupported', why: `"${file.name}" is empty.` };
  const ext = extensionOf(file.name);
  const claimed = (file.mediaType ?? '').toLowerCase();

  if (ext === '.pdf' || claimed === 'application/pdf') {
    return { kind: 'converted', document: { name: file.name, mediaType: 'application/pdf', base64: base64Of(file.bytes), text: null } };
  }
  for (const image of ['image/png', 'image/jpeg', 'image/webp'] as const) {
    const exts = image === 'image/png' ? ['.png'] : image === 'image/webp' ? ['.webp'] : ['.jpg', '.jpeg'];
    if (exts.includes(ext) || claimed === image) {
      return { kind: 'converted', document: { name: file.name, mediaType: image, base64: base64Of(file.bytes), text: null } };
    }
  }
  if (ext === '.docx' || claimed === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return fromDocx(file);
  }
  if (['.xlsx', '.xlsm', '.xltx'].includes(ext) || claimed === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    return fromWorkbook(file);
  }
  if (TEXTUAL.includes(ext) || claimed.startsWith('text/')) {
    return asTextDocument(file.name, new TextDecoder('utf-8').decode(file.bytes));
  }
  if (ext === '.doc' || ext === '.ppt' || ext === '.xls') {
    return { kind: 'unsupported', why: `"${file.name}" is in the pre-2007 Office format. Save it as ${ext === '.xls' ? '.xlsx' : ext === '.ppt' ? '.pdf' : '.docx'} and provide it again.` };
  }
  if (ext === '.pptx') {
    return { kind: 'unsupported', why: `"${file.name}" is a slide deck. Export it to PDF and provide it again — the layout is part of what a deck says.` };
  }
  return { kind: 'unsupported', why: `"${file.name}" is a format this cannot read${ext ? ` (${ext})` : ''}. PDF, Word, Excel, text and images are read.` };
}
