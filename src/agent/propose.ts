import type { KnowledgeDraft, SourceFormat } from '../knowledge/types.js';
import { SOURCE_FORMATS } from '../knowledge/types.js';
import type { RegionKey } from '../engine/types.js';
import { digitsAppearInQuote } from '../provenance/quote.js';

/**
 * The one path from the agent into anything durable, and the rules that make it safe.
 *
 * The agent may propose an entry for the knowledge base. It cannot approve one, and
 * nothing it proposes reaches a case — its own or anyone else's — until a person approves
 * it in the same queue a person's own submission waits in. That human approval is the
 * control, and everything here exists so the approver is never handed something the model
 * made up.
 *
 * Three things are taken out of the agent's hands entirely, by construction rather than by
 * instruction:
 *
 *  - the SCOPE. Always the run's case's client, forced by `submit`'s `fromCase`, so there
 *    is no argument the agent can pass that files shared knowledge. A model that captured
 *    one client's rate into the shared layer would put it in front of every other client,
 *    and nothing in a prompt can be relied on to prevent that;
 *  - the BASIS. Filed as `estimated`, always. "Published" is a claim about the world and
 *    the audit makes it, not the model (CLAUDE.md §1, and `authorise` refuses a `basis`
 *    argument outright). The approver decides what it really is;
 *  - whether the figure is REAL. See `quoteIsFromAPerson` below: this is a capture tool,
 *    not an authoring tool, and the check is mechanical.
 *
 * Pure, so the rules are tested here rather than through a database.
 */

export interface ProposalContext {
  /** The case the run is on. Read from the run, never from the arguments. */
  modelId: string | null;
  /** Its client, resolved from the case after an access check. Never from the arguments. */
  client: string | null;
  /** Everything a person wrote in this run: the goal, then each steer, in order. */
  human: readonly string[];
}

export type Proposal = { ok: true; draft: KnowledgeDraft } | { ok: false; problems: string[] };

/**
 * Text compared the way a reader compares it: case, run of spaces, and the typographic
 * quotes and dashes a model re-types differently from the person who typed them.
 *
 * Deliberately no more forgiving than that. Stemming or fuzzy matching would let a
 * paraphrase through, and a paraphrase is the agent's words, which is the thing being
 * excluded.
 */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u201b\u2032`]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The shortest passage that is a passage. Below this a "quote" is a token, not a citation. */
const MIN_QUOTE_WORDS = 4;

/**
 * Whether the quote is something a person in this run actually wrote.
 *
 * This is the guard the whole tool rests on, and it is the reason the tool can exist at
 * all. The agent has no document reader and no web access: the only sources in a run are
 * the engine's own output, the approved knowledge it was already given, and what the owner
 * typed in the goal and the steers. Of those, the first two are not knowledge to capture —
 * one is the model's arithmetic, the other is already filed — so the only thing left to
 * capture is what a person said. Requiring the quote to occur verbatim in that text means
 * a figure the model remembered from training cannot be filed as something read, however
 * confidently it is worded. It is checkable, so it is not a promise.
 *
 * It costs false refusals when the model paraphrases, which is the right direction to err:
 * the remedy is in the refusal message, and the cost of the other error is an invented
 * number in the organisation's permanent record.
 */
export function quoteIsFromAPerson(quote: string, human: readonly string[]): boolean {
  const needle = normalise(quote);
  if (needle.split(' ').filter(Boolean).length < MIN_QUOTE_WORDS) return false;
  return human.some((said) => normalise(said).includes(needle));
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * The draft a `propose_knowledge` call makes, or every reason it cannot be filed.
 *
 * Only the agent-specific rules are here. Everything a person's submission is held to —
 * the field exists and is settable, the unit is the field's own, the region is real, the
 * valid-until date has not passed — is `problemsWith` in src/knowledge/rules.ts, run by
 * `submit` on the way to the database. Restating any of it here would be two copies of one
 * rule, which this repository has been bitten by before.
 */
export function proposalFrom(args: Record<string, unknown>, ctx: ProposalContext): Proposal {
  const problems: string[] = [];

  // Nowhere to file it. Client scope is forced, so a run with no case, or a case with no
  // client named, has no layer this could go in — and it must not quietly become shared.
  if (!ctx.modelId) {
    problems.push('This run is not on a case, so there is no client to file knowledge under. Finish and say what you would have filed.');
  } else if (!ctx.client?.trim()) {
    problems.push('This case has no client named, and knowledge captured from a case belongs to that client. Finish and say what you would have filed.');
  }

  const kind = args.kind === 'figure' || args.kind === 'statement' ? args.kind : null;
  if (kind === null) problems.push('An entry is a figure or a statement.');

  const source = args.source && typeof args.source === 'object' && !Array.isArray(args.source) ? (args.source as Record<string, unknown>) : null;
  if (source === null) problems.push('Say where it came from, in source.');

  const quote = str(source?.quote);
  if (!quote) {
    problems.push('Quote the passage you read it in, verbatim. Nothing is filed on your word for it.');
  } else if (!quoteIsFromAPerson(quote, ctx.human)) {
    problems.push(
      'That passage is not in anything a person wrote in this run. Copy the sentence from the goal or a steer exactly, ' +
        'word for word, or do not file it — a figure you remember rather than read is not knowledge.',
    );
  }

  if (kind === 'figure' && quote) {
    const value = typeof args.value === 'number' ? args.value : Number.NaN;
    if (!digitsAppearInQuote(value, quote)) {
      problems.push('The figure does not appear in the passage quoted for it. Quote the line it is written on, or do not file it.');
    }
  }

  // `null` means every region and is a different answer from "I did not think about it",
  // so it is asked for explicitly rather than defaulted from the scenario.
  const region = args.region === null ? null : typeof args.region === 'string' ? (args.region as RegionKey) : undefined;
  if (region === undefined) problems.push('Name the region it applies to, or null if it applies to every region.');

  if (problems.length) return { ok: false, problems };

  const format = (SOURCE_FORMATS as readonly string[]).includes(str(source?.format)) ? (str(source?.format) as SourceFormat) : ('other' as SourceFormat);
  const page = typeof args.source === 'object' && typeof (source as { page?: unknown }).page === 'number' ? (source as { page: number }).page : undefined;

  const draft: KnowledgeDraft = {
    kind: kind as 'figure' | 'statement',
    title: str(args.title),
    // Both are overwritten by `submit` from the case itself. Set here to what it will
    // force them to, so a caller reading this draft sees what will be filed.
    scope: { kind: 'client', client: ctx.client ?? '' },
    origin: { kind: 'case', modelId: ctx.modelId ?? '' },
    region: region as RegionKey | null,
    ...(kind === 'figure'
      ? { path: str(args.path), value: typeof args.value === 'number' ? args.value : Number.NaN, unit: str(args.unit) }
      : {
          statement: str(args.statement),
          topics: Array.isArray(args.topics) ? args.topics.filter((t): t is string => typeof t === 'string' && t.trim() !== '') : [],
        }),
    // Not the agent's to assert. See the header.
    basis: 'estimated',
    source: {
      from: str(source?.from),
      description: str(source?.description),
      format,
      receivedAt: str(source?.receivedAt),
      ...(str(source?.url) ? { url: str(source?.url) } : {}),
      ...(str(source?.document) ? { document: str(source?.document) } : {}),
      ...(page !== undefined ? { page } : {}),
      quote,
    },
    validUntil: str(args.validUntil),
  };
  return { ok: true, draft };
}

/** How a filed proposal is attributed, so the approver can see a model wrote it. */
export function proposedBy(runId: string, ownerEmail: string): string {
  return `agent run ${runId} (for ${ownerEmail})`;
}
