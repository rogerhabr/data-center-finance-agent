import { describe, expect, it } from 'vitest';
import {
  MAX_QUOTE_CHARS,
  REQUIREMENTS_MAX_TOKENS,
  REQUIREMENTS_MODEL,
  comparable,
  quoteAppearsIn,
  readRequirements,
} from '../requirements.js';
import type { ModelBlock, ModelCall, ModelRequest } from '../stepper.js';

/*
 * The requirements reader against a scripted model. What is tested is the gate: when the
 * document reached us as text, a requirement survives only if its words are in that text,
 * so a composed requirement cannot pass however plausible it is. The model here is neither
 * right nor wrong — it says what the script says, and the gate holds either way.
 */
const text = (t: string): ModelBlock => ({ type: 'text', text: t });
function says(...blocks: ModelBlock[]): ModelCall & { seen: ModelRequest[] } {
  const seen: ModelRequest[] = [];
  const call = (async (req: ModelRequest) => {
    seen.push(req);
    return { content: blocks };
  }) as ModelCall & { seen: ModelRequest[] };
  call.seen = seen;
  return call;
}
const json = (requirements: unknown[]) => text(JSON.stringify({ requirements }));

const SOURCE = 'R-01\tAll halls shall be located in the United Arab Emirates.\nR-08\tThe provider should target a PUE of 1.2 to 1.3.';
const asText = (body: string = SOURCE) => ({ name: 'I-13.docx', mediaType: 'text/plain' as const, base64: Buffer.from(body, 'utf8').toString('base64') });
const asPdf = { name: 'spec.pdf', mediaType: 'application/pdf' as const, base64: 'JVBERi0xLjQK' };

const GOOD = {
  ref: 'R-01',
  quote: 'All halls shall be located in the United Arab Emirates.',
  demand: 'Site every hall inside the UAE.',
  obligation: 'mandatory',
  topic: 'site',
  page: null,
};

describe('comparing a quote with its source', () => {
  it('folds whitespace and the characters Word substitutes', () => {
    expect(comparable('the  provider’s\thalls')).toBe("the provider's halls");
    expect(comparable('50 °C — peak')).toBe('50 °c - peak');
  });

  it('finds a quote across a line break in the source, and refuses words that are not there', () => {
    expect(quoteAppearsIn('shall be located in the United Arab Emirates', SOURCE)).toBe(true);
    expect(quoteAppearsIn('All halls shall be located in Saudi Arabia', SOURCE)).toBe(false);
    expect(quoteAppearsIn('', SOURCE)).toBe(false);
  });
});

describe('readRequirements', () => {
  it('returns a requirement with its quote, and asks the right model with the schema', async () => {
    const call = says(json([GOOD]));
    const out = await readRequirements({ call }, asText());
    expect(out.kind).toBe('requirements');
    if (out.kind !== 'requirements') return;
    expect(out.requirements).toEqual([{ ref: 'R-01', quote: GOOD.quote, demand: GOOD.demand, obligation: 'mandatory', topic: 'site', page: null }]);
    expect(out.refused).toEqual([]);
    expect(call.seen[0].model).toBe(REQUIREMENTS_MODEL);
    expect(call.seen[0].outputFormat).toBeTruthy();
  });

  it('sends the document as a text source, which is the form the API accepts', async () => {
    const call = says(json([GOOD]));
    await readRequirements({ call }, asText());
    const block = (call.seen[0].messages[0].content as Array<Record<string, unknown>>)[0];
    expect(block).toEqual({
      type: 'document',
      source: { type: 'text', media_type: 'text/plain', data: SOURCE },
      title: 'I-13.docx',
    });
  });

  it('asks for a ceiling sized to a real tender, not the agent loop default', async () => {
    const call = says(json([GOOD]));
    await readRequirements({ call }, asText());
    expect(call.seen[0].maxTokens).toBe(REQUIREMENTS_MAX_TOKENS);
    expect(REQUIREMENTS_MAX_TOKENS).toBeGreaterThan(20_000);
  });

  it('says the reply was cut short, not misshapen, when the ceiling stopped it', async () => {
    // Exactly what a real tender produced: valid JSON, truncated mid-string.
    const call = (async () => ({
      content: [{ type: 'text' as const, text: '{"requirements":[{"ref":"R-01","quote":"All halls shall be loc' }],
      stopReason: 'max_tokens',
    })) as unknown as ModelCall;
    const out = await readRequirements({ call }, asText());
    expect(out).toEqual({ kind: 'unclear', why: 'the reply was cut short before it was complete' });
  });

  it('refuses a requirement whose words are not in the document', async () => {
    const invented = { ...GOOD, ref: 'R-99', quote: 'The provider shall hold ISO 27001 certification.', demand: 'Hold ISO 27001.' };
    const out = await readRequirements({ call: says(json([GOOD, invented])) }, asText());
    if (out.kind !== 'requirements') throw new Error('expected requirements');
    expect(out.requirements.map((r) => r.ref)).toEqual(['R-01']);
    expect(out.refused).toHaveLength(1);
    expect(out.refused[0].refused).toContain('not in the document');
  });

  it('refuses a requirement with no quote, no demand, or no obligation', async () => {
    const out = await readRequirements(
      {
        call: says(
          json([
            { ...GOOD, ref: 'a', quote: '' },
            { ...GOOD, ref: 'b', demand: '' },
            { ...GOOD, ref: 'c', obligation: 'compulsory' },
            { ...GOOD, ref: 'd', topic: 'finance' },
          ]),
        ),
      },
      asText(),
    );
    if (out.kind !== 'requirements') throw new Error('expected requirements');
    expect(out.requirements).toEqual([]);
    expect(out.refused.map((r) => r.refused)).toEqual([
      'stated a requirement with no quote',
      'stated a requirement with nothing it demands',
      'did not say how hard the obligation is',
      'did not say where the requirement bites',
    ]);
  });

  it('refuses a quote longer than a quote', async () => {
    const long = 'x'.repeat(MAX_QUOTE_CHARS + 1);
    const out = await readRequirements({ call: says(json([{ ...GOOD, quote: long }])) }, asText(long));
    if (out.kind !== 'requirements') throw new Error('expected requirements');
    expect(out.refused[0].refused).toContain('longer than a quote');
  });

  it('demands a page for a PDF, which it cannot check the words of', async () => {
    const withoutPage = await readRequirements({ call: says(json([GOOD])) }, asPdf);
    if (withoutPage.kind !== 'requirements') throw new Error('expected requirements');
    expect(withoutPage.refused[0].refused).toContain('no page');
    const withPage = await readRequirements({ call: says(json([{ ...GOOD, page: 3 }])) }, asPdf);
    if (withPage.kind !== 'requirements') throw new Error('expected requirements');
    expect(withPage.requirements[0].page).toBe(3);
  });

  it('numbers a requirement the document did not reference, and keeps one reference once', async () => {
    const out = await readRequirements(
      { call: says(json([{ ...GOOD, ref: '' }, { ...GOOD, ref: '' }, GOOD, GOOD])) },
      asText(),
    );
    if (out.kind !== 'requirements') throw new Error('expected requirements');
    expect(out.requirements.map((r) => r.ref)).toEqual(['r1', 'r2', 'R-01']);
  });

  it('is unclear rather than empty when the reply is not the agreed shape', async () => {
    expect((await readRequirements({ call: says(text('nonsense')) }, asText())).kind).toBe('unclear');
    expect((await readRequirements({ call: says(text('{}')) }, asText())).kind).toBe('unclear');
    expect((await readRequirements({ call: says(text('')) }, asText())).kind).toBe('unclear');
    expect((await readRequirements({ call: says(json([])) }, asText())).kind).toBe('unclear');
    const empty = await readRequirements({ call: says(json([GOOD])) }, { ...asText(), base64: '' });
    expect(empty.kind).toBe('unclear');
  });

  it('is unclear when the model cannot be reached', async () => {
    const call = (async () => {
      throw new Error('upstream refused');
    }) as ModelCall;
    const out = await readRequirements({ call }, asText());
    expect(out).toEqual({ kind: 'unclear', why: 'upstream refused' });
  });
});
