import {
  renderStatement,
  resolveRef,
  type Fragment,
  type RecordedCall, lintReason,} from '../../../src/agent/valueRef.js';
import type { ModelCall } from './stepper.js';
import { LEXICON } from '../../../src/help/lexicon.js';

/**
 * Rodge's language layer: the one turn the deterministic grammar could not take.
 *
 * `src/agent/voice.ts` is a parser. It reads a figure out of a sentence, matches a
 * question against a fixed registry, and drives the interview — and it does all of that
 * with no model, no key and no network, which is why it can be proven in a test without a
 * microphone. What it cannot do is understand a sentence nobody anticipated, or answer a
 * question that is not in the registry. Before this, both of those came back as "I did not
 * catch a figure in that" and the same question again.
 *
 * So this exists for exactly the turns the parser refused, and nothing else. The parser
 * still owns every figure it can read: a number that parses deterministically never comes
 * near a language model, because a misheard tariff written as though somebody chose it is
 * the defect this repository has paid for twice and a model in that path would be a third
 * way to get it.
 *
 * WHAT STOPS IT INVENTING A NUMBER. Not the prompt. The model answers in `Fragment`s —
 * prose plus references — and `renderStatement` refuses the whole statement if any text
 * fragment carries a digit or any reference fails to resolve against the engine's own
 * result. That is the same gate the agent's written conclusions go through, and it is a
 * mechanism rather than an instruction: the model is physically unable to speak a figure
 * it did not point at. It is given the figures so it can discuss them, and allowed to
 * quote them only by citation.
 *
 * A VALUE IT EXTRACTS IS NOT APPLIED. When it reads a quantity the parser missed, the
 * result is held for confirmation rather than written. The interview writes a parsed
 * answer straight into the case because the parser is deterministic and its read-back is
 * exact; a value recovered by a model is a weaker claim and is treated as one.
 */

export interface CitableFigure {
  /** Dotted path into the engine result. */
  path: string;
  /** What the figure is called, in words. */
  label: string;
  /** How it should be written out, if cited. */
  format?: string;
}

export interface OutstandingQuestion {
  /** The stored field the answer would fill. */
  id: string;
  /** What Rodge asked. */
  ask: string;
  /** The unit the stored value is in, so an extracted number is in the right one. */
  unit: string;
  /** How the field is named when read back. */
  name: string;
}

export interface ConverseInput {
  said: string;
  question: OutstandingQuestion | null;
  citable: readonly CitableFigure[];
  /** The engine's output, shaped as the call a reference resolves against. */
  recorded: readonly RecordedCall[];
}

export type ConverseResult =
  /** A quantity the parser missed. Held for confirmation, never applied here. */
  | { kind: 'value'; key: string; value: number }
  /** An answer, every figure in it resolved from the engine. */
  | { kind: 'answer'; text: string }
  /** A meaning or a method, in prose with no figure in it, grounded in the product's own glossary. */
  | { kind: 'explain'; text: string }
  /** Nothing usable, with the reason, which the caller may show. */
  | { kind: 'unclear'; why: string };

export const CONVERSE_SYSTEM = `You are the language layer of Rodge, a data centre project finance assistant. A deterministic parser has already tried and failed to read what the person said. You get one turn.

Reply with ONE JSON object and nothing else. No prose around it, no code fence.

Choose exactly one of four shapes.

1. The person answered the outstanding question with a quantity the parser missed, for example "about eight and a half cents" or "call it thirty five mega".
{"kind":"value","key":"<the outstanding field id>","value":<number in the stored unit>}
The value must be a plain number in the stored unit stated below. Do not include units in it. If you are not confident what quantity was meant, do not guess: use shape 3.

2. The person asked something about the case.
{"kind":"answer","fragments":[{"text":"..."},{"ref":{"call":"model","path":"...","format":"..."}},{"text":"..."}]}
YOU MAY NOT WRITE A NUMBER IN A TEXT FRAGMENT. Not a figure, not a year, not a count, not "about twenty". Any digit in prose and the whole answer is thrown away and the person is told you could not answer. Every figure must be a ref citing one of the paths listed below. Refs are the only way to state a number, and they are checked against the engine's own result.
Answer in two or three sentences. You may say whether a figure looks strong or thin, and why, as long as the figures themselves are refs.

3. The person asked what something means or how something works — a term, a method, why a figure matters — rather than for a figure.
{"kind":"explain","text":"<two or three plain sentences>"}
Ground it in the glossary below where a term is there; say it the way a colleague would, not a manual. NO DIGIT in the text: no figure, no year, no count, no "N+1" written with a numeral — say "N plus one". A digit and the whole explanation is thrown away.

4. Neither of those, or you are unsure.
{"kind":"unclear","why":"<a short reason, no digits>"}

Never offer a figure that is not in the citable list. If the person asks for something the engine has not computed, that is shape 3 and the reason is that it is not computed. If a cited figure is null, that means unknown, not zero, and you should say it is not known rather than call it nothing.`;

/** The one JSON object in the reply, or null. */
function parseReply(text: string): Record<string, unknown> | null {
  const trimmed = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Is an extracted number possible for this unit at all?
 *
 * A coarse bound, deliberately: it is here to catch a model that answered in the wrong
 * unit or hallucinated a magnitude, not to express an opinion about the project. A
 * percentage over a hundred and a negative load are not judgements, they are impossible,
 * and anything merely unusual is the person's business and gets read back to them anyway.
 */
export function plausibleForUnit(unit: string, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  switch (unit) {
    case 'percent':
      return value >= 0 && value <= 100;
    case 'years':
      return value > 0 && value <= 100;
    case 'kw':
    case 'mw-or-kw':
      return value > 0 && value <= 10_000_000;
    case 'usd':
      return value > 0 && value < 1_000_000;
    case 'usd-per-kwh':
      // Stored in dollars: no retail tariff reaches a dollar a kilowatt hour.
      return value > 0 && value < 1;
    default:
      return value >= 0;
  }
}

/** The figures, resolved, so the model can discuss what it is allowed to cite. */
function figureMenu(input: ConverseInput): string {
  const lines: string[] = [];
  for (const figure of input.citable) {
    const resolved = resolveRef(
      { call: 'model', path: figure.path, format: figure.format as never },
      input.recorded,
    );
    // `rendered` rather than the raw value: it carries the unit and the right number of
    // decimals, and it is the same string a ref would produce if the model cites it — so
    // the menu cannot show one figure and the answer quote a differently-rounded one.
    // A resolved null is the engine saying unknown, which is not the same as unavailable.
    const shown = resolved.ok
      ? resolved.value === null
        ? 'unknown'
        : resolved.rendered
      : 'not computed';
    lines.push(`  ${figure.path} — ${figure.label} — currently ${shown}`);
  }
  return lines.join('\n');
}

export interface ConverseDeps {
  call: ModelCall;
}

/**
 * One conversational turn, validated before any of it is believed.
 *
 * Returns `unclear` for every failure mode rather than throwing, because the caller's
 * only honest fallback is to say it could not answer — and a thrown error and a refusal
 * read the same to the person, while a throw loses the reason.
 */
export async function converse(
  deps: ConverseDeps,
  input: ConverseInput,
): Promise<ConverseResult> {
  const outstanding = input.question
    ? `The outstanding question is "${input.question.ask}". Its field id is "${input.question.id}", it is read back as "${input.question.name}", and its stored unit is "${input.question.unit}".`
    : 'There is no outstanding question; the person was not being asked anything.';

  const menu = figureMenu(input);
  const system = `${CONVERSE_SYSTEM}

${outstanding}

Citable paths, with what the engine currently holds for each. The call id is always "model".
${menu || '  (nothing is computed yet)'}

Glossary — the product's own terms, as its help defines them. Use these meanings when explaining; do not contradict them.
${glossary()}`;

  let reply;
  try {
    reply = await deps.call({
      system,
      // A spoken turn with an eight-second deadline and the parser's line waiting: no
      // reasoning pass, low effort. Without it this ran at the model's default (adaptive
      // thinking, high effort), ran out the deadline, and the parser's fallback — often
      // the help list — was spoken in place of an answer. See ModelRequest.quick.
      quick: true,
      messages: [{ role: 'user', content: input.said }],
    });
  } catch (error) {
    return {
      kind: 'unclear',
      why: error instanceof Error ? error.message : 'the model could not be reached',
    };
  }

  const text = reply.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n');

  const parsed = parseReply(text);
  if (!parsed) return { kind: 'unclear', why: 'the model did not answer in the agreed shape' };

  if (parsed.kind === 'value') {
    if (!input.question) {
      return { kind: 'unclear', why: 'a value was offered with no question outstanding' };
    }
    // The key must be the field actually being asked about. A model naming a different
    // one is answering a question nobody asked, and writing it would be a change the
    // person did not request.
    if (parsed.key !== input.question.id) {
      return {
        kind: 'unclear',
        why: `the model named ${String(parsed.key)} while the question was about ${input.question.id}`,
      };
    }
    const value = typeof parsed.value === 'number' ? parsed.value : Number(parsed.value);
    if (!plausibleForUnit(input.question.unit, value)) {
      return { kind: 'unclear', why: 'the figure was not possible for that quantity' };
    }
    return { kind: 'value', key: input.question.id, value };
  }

  if (parsed.kind === 'explain') {
    /*
     * The same gate as prose in an answer, as a mechanism: an explanation may carry no
     * digit at all, because there is nothing it could cite one against. Length is bounded
     * so a model that wrote an essay is cut off here rather than read out for a minute.
     */
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    if (!text) return { kind: 'unclear', why: 'the explanation was empty' };
    if (/\d/.test(text)) return { kind: 'unclear', why: 'the explanation stated a figure, which it may not' };
    if (text.length > 700) return { kind: 'unclear', why: 'the explanation ran too long to say' };
    return { kind: 'explain', text };
  }

  if (parsed.kind === 'answer') {
    if (!Array.isArray(parsed.fragments)) {
      return { kind: 'unclear', why: 'the answer carried no fragments' };
    }
    /*
     * The gate. Not a prompt instruction — a mechanism.
     *
     * `renderStatement` rejects the whole statement when a text fragment carries a digit
     * or a reference does not resolve against the engine's result. Partial rendering is
     * not an option it offers, which is the point: a statement that is nine-tenths
     * sourced reads exactly like one that is entirely sourced.
     */
    const rendered = renderStatement(parsed.fragments as Fragment[], input.recorded);
    if (!rendered.ok) {
      return {
        kind: 'unclear',
        why: rendered.lint.length
          ? `the answer was not written down: ${rendered.lint.map(lintReason).join('; ')}`
          : rendered.wrong.length
            ? `the answer claimed a comparison the figures do not support: ${rendered.wrong[0].detail}`
            : 'the answer cited a figure the engine has not computed',
      };
    }
    return { kind: 'answer', text: rendered.text };
  }

  const why = typeof parsed.why === 'string' && !/\d/.test(parsed.why) ? parsed.why : '';
  return { kind: 'unclear', why: why || 'the model had nothing usable to say' };
}

/** The glossary as the system prompt carries it: one line per term, authored in the help. */
function glossary(): string {
  return LEXICON.flatMap((g) => g.entries)
    .map((e) => `  ${e.term} — ${e.meaning}`)
    .join('\n');
}
