import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../../agent/extraction.js';
import { MAX_BASE64, toExtractable } from '../files.js';
import { draftsFromFindings, knowledgeFields, startingBasis, statementDraft, type IntakeMeta } from '../intake.js';
import { problemsWith } from '../rules.js';

const NOW = new Date('2026-10-16T12:00:00Z');
const meta = (over: Partial<IntakeMeta> = {}): IntakeMeta => ({
  document: 'DEWA tariff 2026.pdf',
  from: 'DEWA',
  format: 'document',
  receivedAt: '2026-09-01',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'dubai',
  validUntil: '2027-09-01',
  ...over,
});
const found = (over: Partial<Finding> = {}): Finding => ({
  path: 'energy.tariffUsdPerKwh',
  found: true,
  value: 0.078,
  unit: 'USD per kWh',
  quote: 'Energy charge: 0.078 USD per kWh',
  page: 3,
  ...over,
});

describe('what the extractor is asked for', () => {
  it('asks for every named numeric input the engine does not derive, with its unit', () => {
    const fields = knowledgeFields();
    const paths = fields.map((f) => f.path);
    expect(paths).toContain('energy.tariffUsdPerKwh');
    expect(paths).not.toContain('technical.itLoadMw');
    expect(fields.every((f) => f.unit && f.label)).toBe(true);
  });
});

describe('figures found in a document become drafts, and only those that could stand', () => {
  it('drafts a found figure with its quote and page, admissible as published from a document', () => {
    const { drafts, held } = draftsFromFindings([found()], meta());
    expect(held).toEqual([]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ kind: 'figure', path: 'energy.tariffUsdPerKwh', value: 0.078, unit: 'USD per kWh', basis: 'published' });
    expect(drafts[0].source).toMatchObject({ document: 'DEWA tariff 2026.pdf', page: 3, quote: 'Energy charge: 0.078 USD per kWh' });
    expect(problemsWith(drafts[0], NOW)).toEqual([]);
  });

  it('starts a figure from an email or a call as an estimate, quote kept', () => {
    expect(startingBasis('email')).toBe('estimated');
    expect(startingBasis('call')).toBe('estimated');
    expect(startingBasis('web')).toBe('published');
    const { drafts } = draftsFromFindings([found({ page: null })], meta({ format: 'email', document: 'Re: tariff.eml' }));
    expect(drafts[0].basis).toBe('estimated');
    expect(drafts[0].source.quote).toBe('Energy charge: 0.078 USD per kWh');
    expect(problemsWith(drafts[0], NOW)).toEqual([]);
  });

  it('holds back what the extractor refused, a unit that is not the field\'s, and a derived field — each with its reason', () => {
    const { drafts, held } = draftsFromFindings(
      [
        found({ refused: 'the figure does not appear in the quoted text' }),
        found({ value: 78, unit: 'fils per kWh', quote: 'Energy charge 78 fils per kWh' }),
        found({ path: 'technical.itLoadMw', value: 10, unit: 'MW', quote: '10 MW contracted' }),
      ],
      meta(),
    );
    expect(drafts).toEqual([]);
    expect(held.map((h) => h.path)).toEqual(['energy.tariffUsdPerKwh', 'energy.tariffUsdPerKwh', 'technical.itLoadMw']);
    expect(held[0].why).toMatch(/does not appear/);
    expect(held[1].why).toMatch(/fils/i);
    expect(held[2].why).toMatch(/cannot be applied/);
  });

  it('makes nothing of a figure that was not found', () => {
    expect(draftsFromFindings([found({ found: false, value: null, quote: null })], meta())).toEqual({ drafts: [], held: [] });
  });
});

describe('words become a statement as they arrived', () => {
  it('files an email\'s text as an estimated statement, admissible', () => {
    const d = statementDraft('  Our lenders will not go above 70% on colocation in Kuwait. ', {
      ...meta({ format: 'email', from: 'J. Smith, ABC Bank', region: 'kuwait-city' }),
      title: 'Lender gearing appetite',
    });
    expect(d).toMatchObject({ kind: 'statement', basis: 'estimated', statement: 'Our lenders will not go above 70% on colocation in Kuwait.' });
    expect(d.source.description).toBe('From DEWA tariff 2026.pdf');
    expect(problemsWith(d, NOW)).toEqual([]);
    const noted = statementDraft('x', { ...meta({ format: 'meeting', from: 'Board' }), document: undefined, title: 't' });
    expect(noted.source.description).toBe('Meeting from Board');
  });
});

describe('any common file becomes something the extractor reads', () => {
  const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

  it('passes a PDF and an image through unchanged', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 0, 255]);
    const r = await toExtractable(new File([bytes], 'schedule.PDF'));
    expect(r).toEqual({ ok: true, document: { name: 'schedule.PDF', mediaType: 'application/pdf', base64: btoa(String.fromCharCode(...bytes)) } });
    expect((await toExtractable(new File([bytes], 'scan.jpeg'))).ok && true).toBe(true);
  });

  it('reads an email or a CSV as its text', async () => {
    const r = await toExtractable(new File(['Subject: tariff\n\nThe rate is 0.078 USD per kWh.'], 'Re tariff.eml'));
    expect(r.ok && r.document.mediaType).toBe('text/plain');
    expect(r.ok && decode(r.document.base64)).toMatch(/0\.078 USD per kWh/);
  });

  it('reads a Word document\'s paragraphs', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Gearing &amp; tenor</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Max 70% </w:t></w:r><w:r><w:t>over 12 years</w:t></w:r></w:p></w:body></w:document>',
    );
    const r = await toExtractable(new File([await zip.generateAsync({ type: 'arraybuffer' })], 'terms.docx'));
    expect(r.ok && decode(r.document.base64)).toBe('Gearing & tenor\nMax 70% over 12 years');
  });

  it('reads every sheet of a workbook, named, row by row', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Tariffs');
    sheet.addRow(['Region', 'USD per kWh']);
    sheet.addRow(['Dubai', 0.078]);
    const r = await toExtractable(new File([new Uint8Array(await book.xlsx.writeBuffer())], 'rates.xlsx'));
    expect(r.ok && decode(r.document.base64)).toBe('Sheet: Tariffs\nRegion\tUSD per kWh\nDubai\t0.078');
  });

  it('refuses what it cannot read, and what is too large, saying what to do instead', async () => {
    const old = await toExtractable(new File(['x'], 'terms.doc'));
    expect(old).toEqual({ ok: false, why: expect.stringMatching(/Save it as PDF — or paste its text/) });
    const odd = await toExtractable(new File(['x'], 'model.dwg'));
    expect(odd).toEqual({ ok: false, why: expect.stringMatching(/not a format this page reads/) });
    const big = await toExtractable(new File([new Uint8Array(Math.ceil((MAX_BASE64 * 3) / 4) + 10)], 'huge.pdf'));
    expect(big).toEqual({ ok: false, why: expect.stringMatching(/too large/) });
  });
});
