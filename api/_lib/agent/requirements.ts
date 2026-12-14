import type { ModelBlock, ModelCall } from './stepper.js';

/**
 * Reading what an employer requires out of the document that requires it.
 *
 * The extraction layer beside this one reads *figures*: a tariff, a term, a rate, each
 * checked against a field the case can hold. An employer's requirements document states
 * almost none of those. It states obligations — where the halls must be, how hot the
 * outside air will get, how much power per rack, what must be certified, and the date by
 * which all of it must be true. None of those is an input to the model, and until this
 * layer existed none of them had anywhere to go.
 *
 * So this reads obligations, and it authors nothing but the one-line restatement of each.
 * The gate is what makes the list usable:
 *
 *  - a requirement counts only if its own words are quoted, and when the document reached
 *    us as text — Word, Excel, plain text, which is most of them — the quote is checked
 *    against that text character by character. A requirement the model composed cannot
 *    survive, because its words are not in the file;
 *  - a PDF has no such check available, so a page is demanded instead, exactly as the
 *    figure reader demands one;
 *  - anything past the agreed shape is dropped, and a reply that is not that shape at all
 *    is `unclear` rather than a short list that looks complete.
 *
 * What this layer must never do is decide whether a requirement is met. It reads the ask.
 * The position against it is the next layer's, and it has its own, stricter gate.
 */

/** Where a requirement bites. Coarse on purpose: enough to group a response, not a taxonomy. */
export const TOPICS = [
  'site',
  'capacity',
  'power',
  'cooling',
  'programme',
  'commercial',
  'compliance',
  'security',
  'operations',
  'other',
] as const;

export type Topic = (typeof TOPICS)[number];

/** How hard the obligation is, as the document itself words it. */
export const OBLIGATIONS = ['mandatory', 'optional', 'informational'] as const;

export type Obligation = (typeof OBLIGATIONS)[number];

export interface Requirement {
  /** The document's own reference where it has one (`R-01`, `3.5`), else `r1`, `r2`, … */
  ref: string;
  /** The document's words, verbatim. The evidence; without it there is no requirement. */
  quote: string;
  /** One line of plain restatement. The only text authored here. */
  demand: string;
  obligation: Obligation;
  topic: Topic;
  /** 1-based; null when the document had no pages to cite. */
  page: number | null;
  /** Why a stated requirement was refused, when it was. */
  refused?: string;
}

export interface RequirementsDocument {
  name: string;
  mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64 with no newlines. */
  base64: string;
}

export type RequirementsResult =
  | { kind: 'requirements'; requirements: Requirement[]; refused: Requirement[] }
  | { kind: 'unclear'; why: string };

export interface RequirementsDeps {
  call: ModelCall;
}

/** Accuracy over cost: a requirement missed is a bid that does not comply. */
export const REQUIREMENTS_MODEL = 'claude-opus-5-5';

/** Longest quote accepted, characters. Evidence, not a reproduction of the document. */
export const MAX_QUOTE_CHARS = 600;

/** Most requirements returned from one document. Past this the document is being read wrong. */
export const MAX_REQUIREMENTS = 150;

export const REQUIREMENTS_SYSTEM = `You read an employer's requirements document for a data centre — a request for proposal, a specification, a scope of works, a schedule of requirements — and list what it obliges a provider to do.

Rules, each absolute:
- List only obligations the document actually states. Do not infer an obligation from industry practice, do not combine two statements into one requirement, and do not add a requirement the document leaves out, however standard it is.
- Quote the document's own words for each requirement verbatim, under ${MAX_QUOTE_CHARS} characters. A requirement with no quote is not a requirement. Do not correct, tidy, paraphrase or re-punctuate inside the quote: it is checked against the file.
- Use the document's own reference for a requirement when it has one. Keep it exactly as written.
- Say what each requirement demands in one plain line. That line is yours; the quote is the document's.
- Mark an obligation mandatory when the document requires it ("must", "shall", "is required"), optional when it invites it ("may", "preferred", "where possible"), informational when it states a fact or an intention a provider must work to but is not itself asked to do.
- Give the page for a requirement when the document has pages.
- Do not judge whether the requirement can be met. You are reading the ask, not answering it.`;

export function requirementsOutputFormat() {
  return {
    type: 'json_schema',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['requirements'],
      properties: {
        requirements: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['ref', 'quote', 'demand', 'obligation', 'topic', 'page'],
            properties: {
              ref: { type: 'string' },
              quote: { type: 'string' },
              demand: { type: 'string' },
              obligation: { type: 'string', enum: [...OBLIGATIONS] },
              topic: { type: 'string', enum: [...TOPICS] },
              page: { type: ['integer', 'null'] },
            },
          },
        },
      },
    },
  };
}

/**
 * The form in which a quote is compared with its source.
 *
 * Whitespace is collapsed because a Word table arrives with tabs and newlines where a
 * reader sees spaces, and the typographic characters Word substitutes are folded back, so
 * a curly apostrophe does not refuse a true quote. Nothing else is touched: the words and
 * the digits must be the document's own, which is the whole point of the check.
 */
export function comparable(text: string): string {
  return text
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Whether the document's text contains the quote, in that form. */
export function quoteAppearsIn(quote: string, text: string): boolean {
  const q = comparable(quote);
  if (!q) return false;
  return comparable(text).includes(q);
}

/** The text of a document that reached us as text, for the gate to check against. */
function textOf(document: RequirementsDocument): string | null {
  if (document.mediaType !== 'text/plain') return null;
  try {
    const binary = typeof atob === 'function' ? atob(document.base64) : Buffer.from(document.base64, 'base64').toString('binary');
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return null;
  }
}

export async function readRequirements(
  deps: RequirementsDeps,
  document: RequirementsDocument,
): Promise<RequirementsResult> {
  if (!document.base64) return { kind: 'unclear', why: 'the document is empty' };

  let reply;
  try {
    reply = await deps.call({
      model: REQUIREMENTS_MODEL,
      system: REQUIREMENTS_SYSTEM,
      outputFormat: requirementsOutputFormat(),
      messages: [
        {
          role: 'user',
          content: [
            document.mediaType.startsWith('image/')
              ? { type: 'image', source: { type: 'base64', media_type: document.mediaType, data: document.base64 } }
              : {
                  type: 'document',
                  source: { type: 'base64', media_type: document.mediaType, data: document.base64 },
                  title: document.name,
                },
            {
              type: 'text',
              text: `The document is "${document.name}". List what it requires of a data centre provider.`,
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
  const raw = (parsed as { requirements?: unknown })?.requirements;
  if (!Array.isArray(raw)) return { kind: 'unclear', why: 'the reply carried no requirements' };

  const source = textOf(document);
  const requirements: Requirement[] = [];
  const refused: Requirement[] = [];
  const seen = new Set<string>();
  let generated = 0;
  for (const item of (raw as Array<Record<string, unknown>>).slice(0, MAX_REQUIREMENTS)) {
    const gated = gate(item, document.mediaType, source, () => `r${++generated}`);
    if (seen.has(gated.ref)) continue; // the same reference twice is one requirement
    seen.add(gated.ref);
    (gated.refused ? refused : requirements).push(gated);
  }
  if (requirements.length === 0 && refused.length === 0) {
    return { kind: 'unclear', why: 'the document yielded no requirements' };
  }
  return { kind: 'requirements', requirements, refused };
}

/**
 * The gate: a stated obligation becomes a requirement only with its evidence in order.
 *
 * A refusal is kept rather than dropped. A document that produced thirty requirements and
 * refused twelve is telling the reader something about itself, and silently returning the
 * thirty would hide it.
 */
function gate(
  item: Record<string, unknown>,
  mediaType: RequirementsDocument['mediaType'],
  source: string | null,
  nextRef: () => string,
): Requirement {
  const ref = typeof item.ref === 'string' && item.ref.trim() ? item.ref.trim().slice(0, 40) : nextRef();
  const quote = typeof item.quote === 'string' ? item.quote.trim() : '';
  const demand = typeof item.demand === 'string' ? item.demand.trim().slice(0, 300) : '';
  const obligation = OBLIGATIONS.find((o) => o === item.obligation) ?? null;
  const topic = TOPICS.find((t) => t === item.topic) ?? null;
  const page = typeof item.page === 'number' && Number.isInteger(item.page) && item.page >= 1 ? item.page : null;

  const no = (why: string): Requirement => ({
    ref,
    quote: quote.slice(0, MAX_QUOTE_CHARS),
    demand,
    obligation: obligation ?? 'informational',
    topic: topic ?? 'other',
    page,
    refused: why,
  });

  if (!quote) return no('stated a requirement with no quote');
  if (quote.length > MAX_QUOTE_CHARS) return no('the quote was longer than a quote');
  if (!demand) return no('stated a requirement with nothing it demands');
  if (!obligation) return no('did not say how hard the obligation is');
  if (!topic) return no('did not say where the requirement bites');
  // The strong check, available whenever the document became text.
  if (source !== null && !quoteAppearsIn(quote, source)) return no('the quoted words are not in the document');
  // The weak check, for a document only the model can see.
  if (source === null && mediaType === 'application/pdf' && page === null) return no('no page was given for a PDF');

  return { ref, quote, demand, obligation, topic, page };
}
