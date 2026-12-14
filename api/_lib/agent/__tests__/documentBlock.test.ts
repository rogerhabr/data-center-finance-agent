import { describe, expect, it } from 'vitest';
import { documentBlock, textOf, type ProvidedDocument } from '../documentBlock.js';

/*
 * The shape of the content block, per kind of document.
 *
 * This is the test that was missing when a text document was first put through either
 * reader. Both asserted which model was called and which schema was sent, and neither
 * asserted the block — so a scripted model accepted `{source:{type:'base64',
 * media_type:'text/plain'}}` happily and the real API refused it in production. A scripted
 * model proves the gate; only an assertion on the request proves the request.
 */
const asText = (body: string, name = 'rfp.docx'): ProvidedDocument => ({
  name,
  mediaType: 'text/plain',
  base64: Buffer.from(body, 'utf8').toString('base64'),
});

describe('textOf', () => {
  it('recovers the characters of a text document, UTF-8 and all', () => {
    expect(textOf(asText('Ambient 50.9 °C — “peak”'))).toBe('Ambient 50.9 °C — “peak”');
  });

  it('is null for anything that did not arrive as text', () => {
    expect(textOf({ name: 'a.pdf', mediaType: 'application/pdf', base64: 'JVBERi0=' })).toBe(null);
    expect(textOf({ name: 'a.png', mediaType: 'image/png', base64: 'iVBOR' })).toBe(null);
  });
});

describe('documentBlock', () => {
  it('sends text as a document with a TEXT source carrying the characters, never base64', () => {
    const block = documentBlock(asText('All halls shall be in the UAE.'));
    expect(block).toEqual({
      type: 'document',
      source: { type: 'text', media_type: 'text/plain', data: 'All halls shall be in the UAE.' },
      title: 'rfp.docx',
    });
    // The exact thing the API refused: a base64 source on a non-PDF media type.
    expect(JSON.stringify(block)).not.toContain('base64');
  });

  it('sends a PDF as a document with a base64 source, which is the only form it takes', () => {
    expect(documentBlock({ name: 'spec.pdf', mediaType: 'application/pdf', base64: 'JVBERi0=' })).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' },
      title: 'spec.pdf',
    });
  });

  it('sends an image as an image block, with no title', () => {
    expect(documentBlock({ name: 'rack.png', mediaType: 'image/png', base64: 'iVBOR' })).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' },
    });
  });

  it('never puts a text media type behind a base64 source, whatever the text is', () => {
    for (const body of ['', 'x', 'a'.repeat(5_000)]) {
      const source = (documentBlock(asText(body)) as { source: { type: string } }).source;
      expect(source.type).toBe('text');
    }
  });
});
