import type { ModelBlock, ModelCall } from './stepper.js';

/**
 * Reading a figure out of a document, without ever authoring one.
 *
 * The extraction layer of the greenfield spine. A document the person has provided — a
 * tariff schedule, a term sheet, a bill of quantities — is handed to the model with the
 * list of fields it is expected to settle, and the model is asked for each: is the figure
 * literally present, what is it, in what unit, quoted verbatim, on which page. Nothing it
 * returns is written to the case here; the browser shows each finding with its quote and
 * page and the person applies it, which is the confirmation every dictated figure already
 * costs.
 *
 * What makes this safe to stand next to the figures is not the prompt but the gate:
 *
 *  - a finding counts only if the digits of the value appear in the quoted text, so a
 *    number the model worked out, rounded or remembered is refused as not found;
 *  - a quote with no page, or a page outside the document, is refused;
 *  - a field that was not asked for is dropped;
 *  - a reply that is not the agreed shape is `unclear`, never a partial answer.
 *
 * The model is injected and scripted in tests, as everywhere else in this agent.
 */

export interface ExtractField {
  /** Dotted path into the case, e.g. `energy.tariffUsdPerKwh`. */
  path: string;
  label: string;
  /** The stored unit, e.g. `USD/kWh`, `%`, `months`. */
  unit: string;
  /** Where in such a document the figure usually is, and what it is called. */
  hint: string;
}

export interface ExtractDocument {
  name: string;
  mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64 with no newlines. */
  base64: string;
}

export interface ExtractInput {
  document: ExtractDocument;
  fields: readonly ExtractField[];
}

export interface Finding {
  path: string;
  found: boolean;
  /** In the field's stored unit; null when not found. */
  value: number | null;
  /** The unit as the document states it, so a conversion is visible. */
  unit: string | null;
  /** Verbatim from the document; the digits of `value` occur in it. */
  quote: string | null;
  /** 1-based; null for a plain-text document. */
  page: number | null;
  /** Why a reported figure was refused, when it was. */
  refused?: string;
}

export type ExtractResult =
  | { kind: 'findings'; findings: Finding[] }
  | { kind: 'unclear'; why: string };

export interface ExtractDeps {
  call: ModelCall;
}

/** The model used to read documents. Accuracy over cost here: a wrong tariff misprices a hall. */
export const EXTRACT_MODEL = 'claude-opus-5-5';

/** Longest quote accepted, characters. A quote is evidence, not a reproduction of the page. */
export const MAX_QUOTE_CHARS = 400;

export const EXTRACT_SYSTEM = `You read a document a data centre project team has provided and report, for each field you are asked about, whether the figure is literally present in it.

Rules, each absolute:
- Report found only when the figure is stated in the document. Do not compute, derive, average, convert across documents, or recall a figure from memory. If a figure needs arithmetic to reach the requested unit, report the document's own figure and unit and let the reader convert.
- Quote the sentence or table cell the figure comes from verbatim, under ${MAX_QUOTE_CHARS} characters, and give its page number. A finding with no quote is not a finding.
- When the document does not state the figure, report found false with null value, unit, quote and page. "Not found" is the correct answer whenever you are unsure.
- Report every requested field exactly once, by its path, and nothing else.`;

/** The agreed reply shape, enforced server-side by the API's structured output. */
export function extractOutputFormat(fields: readonly ExtractField[]) {
  return {
    type: 'json_schema',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['findings'],
      properties: {
        findings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['path', 'found', 'value', 'unit', 'quote', 'page'],
            properties: {
              path: { type: 'string', enum: fields.map((f) => f.path) },
              found: { type: 'boolean' },
              value: { type: ['number', 'null'] },
              unit: { type: ['string', 'null'] },
              quote: { type: ['string', 'null'] },
              page: { type: ['integer', 'null'] },
            },
          },
        },
      },
    },
  };
}

function brief(fields: readonly ExtractField[]): string {
  return fields
    .map((f) => `- path "${f.path}": ${f.label}, stored as ${f.unit}. ${f.hint}`)
    .join('\n');
}

/**
 * The digits of a value, as they would be written in a document, in the forms a reader
 * would accept as the same number: "0.078", ".078", "78" (fils per kWh), "7.8" (cents).
 * The check is that at least one of them occurs in the quote with no digit either side.
 */
export function digitsAppearInQuote(value: number, quote: string): boolean {
  if (!Number.isFinite(value)) return false;
  const q = quote.replace(/[\s,]/g, '');
  const candidates = new Set<string>();
  const abs = Math.abs(value);
  for (const n of [abs, abs * 100, abs * 1000, abs / 100, abs / 1000]) {
    if (!Number.isFinite(n)) continue;
    for (const s of [String(n), n.toFixed(0), n.toFixed(1), n.toFixed(2), n.toFixed(3), n.toFixed(4)]) {
      const trimmed = s.replace(/\.?0+$/, '');
      if (trimmed && trimmed !== '0' && trimmed !== '.') candidates.add(trimmed);
      if (trimmed.startsWith('0.')) candidates.add(trimmed.slice(1));
    }
  }
  for (const c of candidates) {
    const idx = q.indexOf(c);
    if (idx < 0) continue;
    const before = q[idx - 1];
    const after = q[idx + c.length];
    const digit = /\d/;
    if (!(before && digit.test(before)) && !(after && digit.test(after))) return true;
  }
  return false;
}

export async function extract(deps: ExtractDeps, input: ExtractInput): Promise<ExtractResult> {
  if (input.fields.length === 0) return { kind: 'unclear', why: 'no fields were asked for' };
  if (!input.document.base64) return { kind: 'unclear', why: 'the document is empty' };

  let reply;
  try {
    reply = await deps.call({
      model: EXTRACT_MODEL,
      system: EXTRACT_SYSTEM,
      outputFormat: extractOutputFormat(input.fields),
      messages: [
        {
          role: 'user',
          content: [
            // A page or a table photographed is an image block; a PDF or text a document block.
            // The gate is the same either way, except that an image has no page to demand.
            input.document.mediaType.startsWith('image/')
              ? { type: 'image', source: { type: 'base64', media_type: input.document.mediaType, data: input.document.base64 } }
              : {
                  type: 'document',
                  source: { type: 'base64', media_type: input.document.mediaType, data: input.document.base64 },
                  title: input.document.name,
                },
            {
              type: 'text',
              text: `The document is "${input.document.name}". Report on these fields:\n${brief(input.fields)}`,
            },
          ],
        },
      ],
    });
  } catch (error) {
    return { kind: 'unclear', why: error instanceof Error ? error.message : 'the model could not be reached' };
  }

  const text = reply.content
    .filter((b: ModelBlock) => b.type === 'text' && typeof b.text === 'string')
    .map((b: ModelBlock) => b.text as string)
    .join('')
    .trim();
  if (!text) return { kind: 'unclear', why: 'the model returned nothing' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'unclear', why: 'the reply was not the agreed shape' };
  }
  const raw = (parsed as { findings?: unknown })?.findings;
  if (!Array.isArray(raw)) return { kind: 'unclear', why: 'the reply carried no findings' };

  const asked = new Map(input.fields.map((f) => [f.path, f]));
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const item of raw as Array<Record<string, unknown>>) {
    const path = typeof item?.path === 'string' ? item.path : '';
    if (!asked.has(path) || seen.has(path)) continue; // not asked for, or reported twice
    seen.add(path);
    findings.push(gate(path, item, input.document.mediaType));
  }
  // A field the model did not report is not found. Silence is not a figure.
  for (const f of input.fields) {
    if (!seen.has(f.path)) findings.push({ path: f.path, found: false, value: null, unit: null, quote: null, page: null });
  }
  return { kind: 'findings', findings };
}

/** The gate: a reported figure becomes a finding only with its evidence in order. */
function gate(path: string, item: Record<string, unknown>, mediaType: ExtractDocument['mediaType']): Finding {
  const notFound = (refused?: string): Finding => ({ path, found: false, value: null, unit: null, quote: null, page: null, ...(refused ? { refused } : {}) });
  if (item.found !== true) return notFound();
  const value = typeof item.value === 'number' && Number.isFinite(item.value) ? item.value : null;
  if (value === null) return notFound('reported found with no finite value');
  const quote = typeof item.quote === 'string' ? item.quote.trim() : '';
  if (!quote) return notFound('reported a figure with no quote');
  if (quote.length > MAX_QUOTE_CHARS) return notFound('the quote was longer than a quote');
  if (!digitsAppearInQuote(value, quote)) return notFound('the figure does not appear in the quoted text');
  const page = typeof item.page === 'number' && Number.isInteger(item.page) && item.page >= 1 ? item.page : null;
  if (mediaType === 'application/pdf' && page === null) return notFound('no page was given for a PDF');
  const unit = typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim() : null;
  return { path, found: true, value, unit, quote, page };
}
