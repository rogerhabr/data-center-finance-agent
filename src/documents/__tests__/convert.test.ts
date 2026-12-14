import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convert, textFromWordXml, type SourceFile } from '../convert.js';

/*
 * The converter against real files, built here rather than fixtured, so the test fails if
 * the formats change rather than if a fixture rots. What is tested is the contract the
 * gates above depend on: a document that became text carries that text back, a format that
 * cannot be read is refused by name, and nothing is ever delivered silently empty.
 */

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

async function docx(bodyXml: string, extra: Record<string, string> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${bodyXml}</w:body></w:document>`);
  for (const [name, xml] of Object.entries(extra)) zip.file(name, xml);
  return zip.generateAsync({ type: 'uint8array' });
}

const para = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;

describe('text from WordprocessingML', () => {
  it('keeps paragraphs as lines', () => {
    expect(textFromWordXml(`${para('First')}${para('Second')}`)).toBe('First\nSecond');
  });

  it('keeps a table as rows and cells, not one line per cell', () => {
    const row = (a: string, b: string) => `<w:tr><w:tc>${para(a)}</w:tc><w:tc>${para(b)}</w:tc></w:tr>`;
    const out = textFromWordXml(`<w:tbl>${row('R-01', 'Halls in the UAE')}${row('R-02', 'Ambient 50C')}</w:tbl>`);
    expect(out).toBe('R-01\tHalls in the UAE\nR-02\tAmbient 50C');
  });

  it('decodes entities and does not double-decode an escaped entity', () => {
    expect(textFromWordXml(para('Power &amp; cooling'))).toBe('Power & cooling');
    expect(textFromWordXml(para('5 &lt; 10'))).toBe('5 < 10');
    expect(textFromWordXml(para('&amp;lt;'))).toBe('&lt;');
  });

  it('turns tabs and breaks into their characters', () => {
    expect(textFromWordXml('<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p>')).toBe('A\tB\nC');
  });
});

describe('convert', () => {
  it('reads a Word file, and carries its text back for the gate', async () => {
    const out = await convert({ name: 'requirements.docx', bytes: await docx(`${para('The provider must site all halls in the UAE.')}`) });
    expect(out.kind).toBe('converted');
    if (out.kind !== 'converted') return;
    expect(out.document.mediaType).toBe('text/plain');
    expect(out.document.text).toBe('The provider must site all halls in the UAE.');
    expect(Buffer.from(out.document.base64, 'base64').toString('utf8')).toBe('The provider must site all halls in the UAE.');
  });

  it('reads headers and footers after the body', async () => {
    const out = await convert({
      name: 'r.docx',
      bytes: await docx(para('Body text'), {
        'word/header1.xml': `<w:hdr><w:body>${para('CONFIDENTIAL')}</w:body></w:hdr>`,
      }),
    });
    expect(out.kind === 'converted' && out.document.text).toBe('Body text\n\nCONFIDENTIAL');
  });

  it('reads a workbook as its sheets and cells, keeping a zero', async () => {
    const ExcelJS = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Capacity');
    sheet.addRow(['Hall', 'MW']);
    sheet.addRow(['A1', 0]);
    const buffer = await book.xlsx.writeBuffer();
    const out = await convert({ name: 'capacity.xlsx', bytes: new Uint8Array(buffer as ArrayBuffer) });
    expect(out.kind).toBe('converted');
    if (out.kind !== 'converted') return;
    expect(out.document.text).toContain('Sheet: Capacity');
    expect(out.document.text).toContain('Hall\tMW');
    expect(out.document.text).toContain('A1\t0');
  });

  it('passes a PDF and an image through with no text', async () => {
    const pdf = await convert({ name: 'spec.pdf', bytes: bytes('%PDF-1.4') });
    expect(pdf.kind === 'converted' && pdf.document.mediaType).toBe('application/pdf');
    expect(pdf.kind === 'converted' && pdf.document.text).toBe(null);
    const png = await convert({ name: 'rack.PNG', bytes: bytes('\x89PNG') });
    expect(png.kind === 'converted' && png.document.mediaType).toBe('image/png');
  });

  it('trusts the extension over a browser that calls a Word file an octet stream', async () => {
    const out = await convert({ name: 'r.docx', mediaType: 'application/octet-stream', bytes: await docx(para('Must')) });
    expect(out.kind === 'converted' && out.document.text).toBe('Must');
  });

  it('refuses what it cannot read, by name, and never returns it empty', async () => {
    const old = await convert({ name: 'brief.doc', bytes: bytes('x') });
    expect(old.kind === 'unsupported' && old.why).toContain('.docx');
    const deck = await convert({ name: 'pitch.pptx', bytes: bytes('x') });
    expect(deck.kind === 'unsupported' && deck.why).toContain('PDF');
    const odd = await convert({ name: 'thing.dwg', bytes: bytes('x') });
    expect(odd.kind).toBe('unsupported');
    const empty = await convert({ name: 'nothing.txt', bytes: new Uint8Array(0) });
    expect(empty.kind === 'unsupported' && empty.why).toContain('empty');
    const blank = await convert({ name: 'blank.txt', bytes: bytes('   \n  ') });
    expect(blank.kind === 'unsupported' && blank.why).toContain('no readable text');
  });

  it('refuses a Word file that is not one, rather than reading nothing out of it', async () => {
    const out = await convert({ name: 'broken.docx', bytes: bytes('not a zip at all') } as SourceFile);
    expect(out.kind === 'unsupported' && out.why).toContain('readable Word file');
  });
});
