import { describe, expect, it } from 'vitest';
import { EXTRACT_MODEL, digitsAppearInQuote, extract, extractOutputFormat, type ExtractField } from '../extract.js';
import type { ModelBlock, ModelCall, ModelRequest } from '../stepper.js';

/*
 * The extractor against a scripted model. What is tested is the gate between the model
 * and the case: a figure counts only with its digits in the quoted text and a page, a
 * field not asked for is dropped, a field not reported is not found, and a reply that is
 * not the agreed shape is unclear. The model is never right or wrong here — it is
 * whatever the script says, and the gate has to hold either way.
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
const json = (findings: unknown[]) => text(JSON.stringify({ findings }));

const TARIFF: ExtractField = { path: 'energy.tariffUsdPerKwh', label: 'Electricity tariff', unit: 'USD/kWh', hint: 'The energy charge per kWh for the connection class.' };
const ESCALATION: ExtractField = { path: 'energy.tariffEscalationPct', label: 'Tariff escalation', unit: '%/yr', hint: 'Annual increase, if the schedule states one.' };
const DOC = { name: 'DEWA tariff 2026.pdf', mediaType: 'application/pdf' as const, base64: 'JVBERi0xLjQK' };

describe('digits in the quote', () => {
  it('accepts the value as written, and in fils or cents', () => {
    expect(digitsAppearInQuote(0.078, 'Energy charge: 0.078 USD per kWh')).toBe(true);
    expect(digitsAppearInQuote(0.078, 'Energy charge 7.8 cents/kWh')).toBe(true);
    expect(digitsAppearInQuote(0.078, 'Energy charge 78 fils per kWh')).toBe(true);
    expect(digitsAppearInQuote(190, 'USD 190.00 per kW per month')).toBe(true);
    expect(digitsAppearInQuote(2_829_000, 'Mechanical plant: 2,829,000')).toBe(true);
  });

  it('refuses a figure the quote does not carry, or carries only inside another number', () => {
    expect(digitsAppearInQuote(0.078, 'Energy charge: 0.085 USD per kWh')).toBe(false);
    expect(digitsAppearInQuote(78, 'Reference 1780 applies')).toBe(false);
    expect(digitsAppearInQuote(Number.NaN, '78')).toBe(false);
  });
});

describe('extract', () => {
  it('sends a text document as a text source, not as base64 the API refuses', async () => {
    const call = says(json([]));
    const body = 'Energy charge: 0.078 USD per kWh';
    await extract({ call }, { document: { name: 'tariff.txt', mediaType: 'text/plain', base64: Buffer.from(body, 'utf8').toString('base64') }, fields: [TARIFF] });
    const block = (call.seen[0].messages[0].content as Array<Record<string, unknown>>)[0];
    expect(block).toEqual({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: body }, title: 'tariff.txt' });
  });

  it('still sends a PDF as a base64 document', async () => {
    const call = says(json([]));
    await extract({ call }, { document: DOC, fields: [TARIFF] });
    const block = (call.seen[0].messages[0].content as Array<Record<string, unknown>>)[0];
    expect(block).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: DOC.base64 }, title: DOC.name });
  });

  it('returns a finding with its quote and page, and asks the right model with the schema', async () => {
    const model = says(json([{ path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: 'Energy charge 0.078 USD/kWh', page: 3 }]));
    const result = await extract({ call: model }, { document: DOC, fields: [TARIFF] });
    expect(result.kind).toBe('findings');
    if (result.kind !== 'findings') return;
    expect(result.findings).toEqual([{ path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: 'Energy charge 0.078 USD/kWh', page: 3 }]);
    const req = model.seen[0];
    expect(req.model).toBe(EXTRACT_MODEL);
    expect(req.outputFormat).toEqual(extractOutputFormat([TARIFF]));
    const content = req.messages[0].content as Array<Record<string, unknown>>;
    expect(content[0].type).toBe('document');
    expect((content[0].source as Record<string, unknown>).data).toBe(DOC.base64);
    expect(String(content[1].text)).toContain(TARIFF.path);
    expect(req.system).toMatch(/Do not compute/);
  });

  it('refuses a figure whose digits are not in the quote — the model worked it out', async () => {
    const model = says(json([{ path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: 'See the tariff table on the next page', page: 2 }]));
    const result = await extract({ call: model }, { document: DOC, fields: [TARIFF] });
    if (result.kind !== 'findings') throw new Error('expected findings');
    expect(result.findings[0].found).toBe(false);
    expect(result.findings[0].value).toBeNull();
    expect(result.findings[0].refused).toMatch(/does not appear in the quoted text/);
  });

  it('refuses a finding with no quote, with no page on a PDF, or with no finite value', async () => {
    const cases = [
      { path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: '', page: 3 },
      { path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: '0.078 USD/kWh', page: null },
      { path: TARIFF.path, found: true, value: null, unit: 'USD/kWh', quote: '0.078 USD/kWh', page: 3 },
      { path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: '0.078 '.repeat(100), page: 3 },
    ];
    for (const c of cases) {
      const result = await extract({ call: says(json([c])) }, { document: DOC, fields: [TARIFF] });
      if (result.kind !== 'findings') throw new Error('expected findings');
      expect(result.findings[0].found, JSON.stringify(c)).toBe(false);
      expect(result.findings[0].refused, JSON.stringify(c)).toBeTruthy();
    }
  });

  it('sends an image as an image block and accepts a finding without a page from it', async () => {
    const model = says(json([{ path: TARIFF.path, found: true, value: 0.38, unit: 'AED/kWh', quote: 'AED 0.380 / kWh (38 fils)', page: null }]));
    const result = await extract({ call: model }, { document: { ...DOC, name: 'tariff.png', mediaType: 'image/png' }, fields: [TARIFF] });
    if (result.kind !== 'findings') throw new Error('expected findings');
    expect(result.findings[0]).toMatchObject({ found: true, value: 0.38, unit: 'AED/kWh', page: null });
    const content = model.seen[0].messages[0].content as Array<Record<string, unknown>>;
    expect(content[0].type).toBe('image');
    expect((content[0].source as Record<string, unknown>).media_type).toBe('image/png');
  });

  it('accepts a quote with no page on a plain-text document', async () => {
    const model = says(json([{ path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: 'tariff 0.078', page: null }]));
    const result = await extract({ call: model }, { document: { ...DOC, mediaType: 'text/plain' }, fields: [TARIFF] });
    if (result.kind !== 'findings') throw new Error('expected findings');
    expect(result.findings[0].found).toBe(true);
  });

  it('drops a field that was not asked for and reports an unreported one as not found', async () => {
    const model = says(json([
      { path: 'finance.gearingPct', found: true, value: 65, unit: '%', quote: 'gearing 65%', page: 1 },
      { path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: '0.078 USD/kWh', page: 1 },
    ]));
    const result = await extract({ call: model }, { document: DOC, fields: [TARIFF, ESCALATION] });
    if (result.kind !== 'findings') throw new Error('expected findings');
    expect(result.findings.map((f) => f.path).sort()).toEqual([ESCALATION.path, TARIFF.path].sort());
    expect(result.findings.find((f) => f.path === ESCALATION.path)?.found).toBe(false);
    expect(result.findings.some((f) => f.path === 'finance.gearingPct')).toBe(false);
  });

  it('is unclear, never partial, on a reply that is not the agreed shape or a model that fails', async () => {
    expect((await extract({ call: says(text('I think the tariff is about 0.08')) }, { document: DOC, fields: [TARIFF] })).kind).toBe('unclear');
    expect((await extract({ call: says(text('{"nope":1}')) }, { document: DOC, fields: [TARIFF] })).kind).toBe('unclear');
    expect((await extract({ call: says() }, { document: DOC, fields: [TARIFF] })).kind).toBe('unclear');
    const failing: ModelCall = async () => { throw new Error('rate limited'); };
    const r = await extract({ call: failing }, { document: DOC, fields: [TARIFF] });
    expect(r).toEqual({ kind: 'unclear', why: 'rate limited' });
    expect((await extract({ call: says(json([])) }, { document: DOC, fields: [] })).kind).toBe('unclear');
  });

  it('takes the first report of a path and ignores a second', async () => {
    const model = says(json([
      { path: TARIFF.path, found: false, value: null, unit: null, quote: null, page: null },
      { path: TARIFF.path, found: true, value: 0.078, unit: 'USD/kWh', quote: '0.078 USD/kWh', page: 1 },
    ]));
    const result = await extract({ call: model }, { document: DOC, fields: [TARIFF] });
    if (result.kind !== 'findings') throw new Error('expected findings');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].found).toBe(false);
  });
});
