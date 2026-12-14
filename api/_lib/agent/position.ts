import type { ModelCall } from './stepper.js';
import { describeReply, emptyBecause, textFrom, unreadableBecause } from './modelReply.js';
import type { Requirement } from './requirements.js';

/**
 * Taking a position against each requirement, and admitting where there is none.
 *
 * The layer above reads what an employer requires. This one answers it, against the facts
 * the provider actually has — a document they have given, a figure in the case, something
 * the person has told us. Four answers are possible: it complies, it complies with an
 * exception the employer must be told about, it does not comply, or nobody here knows.
 *
 * The fourth is the one this file exists to protect. A requirements response is read as a
 * set of representations, and a bid that claims a certification, a power connection or a
 * ready date the provider cannot evidence is not an optimistic bid, it is a false one. So
 * the gate is blunt:
 *
 *  - `comply` and `exception` are positions about the world, and each must cite a fact it
 *    rests on. A claim with no citation is not refused and it is not kept — it is
 *    DOWNGRADED to `unknown`, and the thing the model wanted to assert becomes a question
 *    for the person instead;
 *  - a citation to a fact that was not supplied is dropped, and a position left with no
 *    surviving citation is downgraded the same way;
 *  - `unknown` must carry the question it wants answered, and if the model forgets to ask,
 *    the requirement's own demand becomes the question.
 *
 * This is why the thing can be left alone with a document. It cannot quietly decide that
 * something is fine; the worst it can do is ask.
 */

export interface KnownFact {
  /** Stable id a position cites. */
  id: string;
  /** What is known, in one line. */
  statement: string;
  /** Where it came from: a document, a record, the person. Shown beside any claim resting on it. */
  source: string;
}

export const STANCES = ['comply', 'exception', 'no-comply', 'unknown'] as const;

export type Stance = (typeof STANCES)[number];

/** The stances that are assertions about the world, and so must cite something. */
const MUST_CITE: readonly Stance[] = ['comply', 'exception', 'no-comply'];

export interface Position {
  /** The requirement this answers. */
  ref: string;
  stance: Stance;
  /** Why, in a line or two. */
  because: string;
  /** Ids of the facts relied on. Never empty for an asserted stance. */
  cites: string[];
  /** What to ask the person, when nobody here knows. Null otherwise. */
  question: string | null;
  /** Set when an asserted stance was downgraded for want of evidence. */
  downgraded?: string;
}

export type PositionResult =
  | { kind: 'positions'; positions: Position[] }
  | { kind: 'unclear'; why: string };

export interface PositionDeps {
  call: ModelCall;
}

export const POSITION_MODEL = 'claude-opus-5-5';

/**
 * The ceiling on taking positions, sized the same way as the read that feeds it.
 *
 * One position per requirement — a stance, a reason and its citations — over as many
 * requirements as the read returned. Well under the reader's own ceiling, since a
 * position quotes nothing, but far above a single step of the agent loop.
 */
export const POSITION_MAX_TOKENS = 16_000;

export const POSITION_SYSTEM = `You answer an employer's requirements for a data centre on behalf of a provider, using only the facts you are given about that provider.

Rules, each absolute:
- Answer every requirement you are given, once, by its reference.
- comply means the provider meets it and you can point to a fact that shows so. exception means the provider meets it only in part, or differently, and the employer must be told. no-comply means the provider does not meet it. unknown means the facts you were given do not settle it.
- Every comply, exception and no-comply must cite the ids of the facts it rests on. If no fact settles the requirement, the answer is unknown. Do not reason from what a data centre operator would usually have, from the provider's size or reputation, or from what would make a better bid.
- unknown is the correct and expected answer whenever the facts are silent. It is not a failure. For each unknown, write the one question whose answer would settle it, addressed to the provider's own team, naming what evidence would do it.
- Never state a certification, a utility approval, a capacity or a date as met unless a fact you were given says it.`;

export function positionOutputFormat(requirements: readonly Requirement[], facts: readonly KnownFact[]) {
  return {
    type: 'json_schema',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['positions'],
      properties: {
        positions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['ref', 'stance', 'because', 'cites', 'question'],
            properties: {
              ref: { type: 'string', enum: requirements.map((r) => r.ref) },
              stance: { type: 'string', enum: [...STANCES] },
              because: { type: 'string' },
              cites: { type: 'array', items: facts.length ? { type: 'string', enum: facts.map((f) => f.id) } : { type: 'string' } },
              question: { type: ['string', 'null'] },
            },
          },
        },
      },
    },
  };
}

function briefRequirements(requirements: readonly Requirement[]): string {
  return requirements
    .map((r) => `- ${r.ref} [${r.obligation}, ${r.topic}]: ${r.demand}\n  the document's words: "${r.quote}"`)
    .join('\n');
}

function briefFacts(facts: readonly KnownFact[]): string {
  if (facts.length === 0) {
    return 'No facts about the provider have been supplied. Every requirement is therefore unknown, and each needs its question.';
  }
  return facts.map((f) => `- id "${f.id}" (${f.source}): ${f.statement}`).join('\n');
}

export async function takePositions(
  deps: PositionDeps,
  input: { requirements: readonly Requirement[]; facts: readonly KnownFact[] },
): Promise<PositionResult> {
  const { requirements, facts } = input;
  if (requirements.length === 0) return { kind: 'unclear', why: 'there are no requirements to answer' };

  let reply;
  try {
    reply = await deps.call({
      model: POSITION_MODEL,
      maxTokens: POSITION_MAX_TOKENS,
      system: POSITION_SYSTEM,
      outputFormat: positionOutputFormat(requirements, facts),
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `The requirements:\n${briefRequirements(requirements)}\n\nWhat is known about the provider:\n${briefFacts(facts)}`,
            },
          ],
        },
      ],
    });
  } catch (error) {
    return { kind: 'unclear', why: error instanceof Error ? error.message : 'the model could not be reached' };
  }

  const text = textFrom(reply);
  if (!text) {
    console.warn(`[position] unusable reply: ${describeReply(reply)}`);
    return { kind: 'unclear', why: emptyBecause(reply) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.warn(`[position] unparsable reply: ${describeReply(reply)}`);
    return { kind: 'unclear', why: unreadableBecause(reply) };
  }
  const raw = (parsed as { positions?: unknown })?.positions;
  if (!Array.isArray(raw)) return { kind: 'unclear', why: 'the reply carried no positions' };

  const asked = new Map(requirements.map((r) => [r.ref, r]));
  const known = new Set(facts.map((f) => f.id));
  const positions: Position[] = [];
  const seen = new Set<string>();
  for (const item of raw as Array<Record<string, unknown>>) {
    const ref = typeof item?.ref === 'string' ? item.ref : '';
    const requirement = asked.get(ref);
    if (!requirement || seen.has(ref)) continue; // not asked about, or answered twice
    seen.add(ref);
    positions.push(gate(item, requirement, known));
  }
  // A requirement the model did not answer is unanswered, not met.
  for (const r of requirements) {
    if (!seen.has(r.ref)) {
      positions.push({
        ref: r.ref,
        stance: 'unknown',
        because: 'This requirement was not answered.',
        cites: [],
        question: questionFor(r),
        downgraded: 'the requirement was not answered at all',
      });
    }
  }
  return { kind: 'positions', positions };
}

/** The question a requirement asks of its own provider, when nothing better was written. */
function questionFor(requirement: Requirement): string {
  return `${requirement.ref}: what evidence do we hold that we ${requirement.demand.charAt(0).toLowerCase()}${requirement.demand.slice(1)}?`;
}

/**
 * The gate: an assertion keeps its stance only while it cites a fact that exists.
 *
 * Nothing is thrown away. A claim that loses its evidence becomes the question it should
 * have been, and says that it was downgraded, so the person can see the model wanted to
 * assert something and was not allowed to.
 */
function gate(item: Record<string, unknown>, requirement: Requirement, known: Set<string>): Position {
  const stance = STANCES.find((s) => s === item.stance) ?? null;
  const because = typeof item.because === 'string' ? item.because.trim().slice(0, 600) : '';
  const askedQuestion = typeof item.question === 'string' && item.question.trim() ? item.question.trim().slice(0, 400) : null;
  const cites = Array.isArray(item.cites)
    ? (item.cites.filter((c): c is string => typeof c === 'string' && known.has(c)))
    : [];

  const downgrade = (why: string): Position => ({
    ref: requirement.ref,
    stance: 'unknown',
    because: because || 'The facts supplied do not settle this.',
    cites,
    question: askedQuestion ?? questionFor(requirement),
    downgraded: why,
  });

  if (!stance) return downgrade('no stance was given');
  if (MUST_CITE.includes(stance) && cites.length === 0) {
    return downgrade(`${stance} was claimed with no fact behind it`);
  }
  if (stance === 'unknown') {
    return { ref: requirement.ref, stance, because: because || 'The facts supplied do not settle this.', cites, question: askedQuestion ?? questionFor(requirement) };
  }
  return { ref: requirement.ref, stance, because, cites, question: null };
}
