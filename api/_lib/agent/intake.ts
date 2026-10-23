import { renderStatement, type Fragment, type RecordedCall, lintReason,} from '../../../src/agent/valueRef.js';
import { SETTABLE } from '../../../src/agent/voice.js';
import { DERIVED_INPUTS, defaultInputs } from '../../../src/engine/defaults.js';
import { REGIONS } from '../../../src/engine/reference.js';
import { fieldLabel } from '../../../src/grid/labels.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import type { ModelCall } from './stepper.js';

/**
 * Rodge taking the case from a conversation, with no question list.
 *
 * What this replaces: eighteen questions in a fixed order, each matched by a grammar, each
 * re-asked verbatim when the grammar missed. That interview could not take "Dubai, forty
 * megawatts, mostly liquid" as one sentence, could not be asked why it wanted something,
 * and could not skip what the person had already said. It was not a conversation; it was a
 * form with a microphone on it.
 *
 * Here the model decides what to ask, in what order, in what words, and reads whatever
 * comes back however it is phrased. There is no registry of questions and no phrase table.
 * One turn in, one turn out.
 *
 * GROUNDED, NOT PROMPTED. The fields, their units and their options are rendered from
 * `SETTABLE` — the same registry the engine and the grid maintain — so adding a field to
 * the model gives Rodge the field, with no prompt to edit and no list to keep in step. The
 * prompt below contains no field names at all; `registryBlock` generates them.
 *
 * WHAT STAYS DETERMINISTIC, AND WHY IT IS NOT A BOT ENGINE. Two things, and neither of them
 * is the conversation:
 *
 *  - **Prose may not carry a digit.** `renderStatement` throws the whole utterance away if
 *    a text fragment holds a number or a ref fails to resolve against the case. The model
 *    speaks figures by pointing at them, which is how it can read an answer back without
 *    being able to misquote it.
 *  - **A write is checked against the registry.** The field must exist, a number must be
 *    finite and possible for its unit, an option must be one the table holds. That is
 *    input validation, not dialogue: it decides nothing about what Rodge says, only
 *    whether a value a model proposed is allowed to become a number in a lender's model.
 *    This repository has twice shipped a misheard figure written as though somebody chose
 *    it, and that is what the check is for.
 *
 * Everything else — order, wording, follow-ups, digressions, how many fields one sentence
 * fills, when it is finished — is the model's.
 */

/** A field the case can be told about, as the model is shown it. */
interface RegistryField {
  section: string;
  key: string;
  /** The stored unit, from the grid's own labels. */
  unit: string;
  /** The field's name in words, as the grid calls it. */
  name: string;
  /** For a field whose value is an arrangement rather than a number. */
  options: readonly string[] | null;
}

/**
 * Every input the engine has, as the model is shown them.
 *
 * Built from `defaultInputs()` and the grid's own labels, not from a list written here —
 * which is what makes this the engine's fabric rather than a copy of it. The first draft
 * of this file grounded on `SETTABLE`, the voice grammar's change list, and that is a
 * narrower thing: it holds neither the region nor the IT load, because the old interview
 * handled both as special cases. A registry that cannot express "Dubai, forty megawatts"
 * is not a registry of the model.
 *
 * Three exclusions, each for a reason rather than for tidiness:
 *
 *  - `DERIVED_INPUTS`, which the engine computes and nobody may set;
 *  - anything that is not a scalar — the BOQ's entries, the provided documents, the
 *    procurement packages. Those are collections with their own editors and their own
 *    provenance, and a conversational write into one of them would be a figure with no
 *    trail;
 *  - the handful of scalars the grid has no label for. They are counted rather than
 *    hidden: `intake.test.ts` pins the number, so adding a label moves Rodge's reach
 *    without anybody editing this file, and adding an unlabelled field is noticed.
 */
const OPTIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'technical.region': Object.keys(REGIONS),
  ...Object.fromEntries(
    SETTABLE.filter((s) => s.options).map((s) => [`${s.section}.${s.key}`, Object.keys(s.options!)]),
  ),
});

function buildRegistry(): RegistryField[] {
  const out: RegistryField[] = [];
  const base = defaultInputs() as unknown as Record<string, Record<string, unknown>>;
  for (const [section, values] of Object.entries(base)) {
    if (!values || typeof values !== 'object') continue;
    for (const [key, held] of Object.entries(values)) {
      const path = `${section}.${key}`;
      if (DERIVED_INPUTS[path]) continue;
      const kind = typeof held;
      if (kind !== 'number' && kind !== 'string' && kind !== 'boolean') continue;
      const label = fieldLabel(path);
      if (!label) continue;
      out.push({ section, key, unit: label.unit, name: label.label, options: OPTIONS[path] ?? null });
    }
  }
  return out;
}

const REGISTRY: readonly RegistryField[] = Object.freeze(buildRegistry());

/** Scalars the engine has and the grid has not named. Pinned by a test, not hidden. */
export const UNLABELLED: readonly string[] = Object.freeze(
  Object.entries(defaultInputs() as unknown as Record<string, Record<string, unknown>>)
    .flatMap(([section, values]) =>
      values && typeof values === 'object'
        ? Object.entries(values)
            .filter(([key, held]) => {
              const path = `${section}.${key}`;
              const kind = typeof held;
              return !DERIVED_INPUTS[path] && (kind === 'number' || kind === 'string' || kind === 'boolean') && !fieldLabel(path);
            })
            .map(([key]) => `${section}.${key}`)
        : [],
    )
    .sort(),
);

export const REGISTRY_PATHS: readonly string[] = REGISTRY.map((f) => `${f.section}.${f.key}`);

const FIELD_BY_PATH = new Map(REGISTRY.map((f) => [`${f.section}.${f.key}`, f]));

/**
 * The fields, as the model sees them.
 *
 * Generated, so the prompt cannot fall behind the engine. A field added to `SETTABLE`
 * appears here on the next request; `intake.test.ts` asserts that a field the engine has
 * is a field the model is told about, which is the property that makes this grounding
 * rather than a second copy of the schema.
 */
export function registryBlock(scenario: ModelInputs): string {
  const lines = REGISTRY.map((f) => {
    const held = (scenario as unknown as Record<string, Record<string, unknown>>)[f.section]?.[f.key];
    const shape = f.options ? `one of: ${f.options.join(', ')}` : `a number in ${f.unit}`;
    return `${f.section}.${f.key} — ${f.name}; ${shape}; now: ${JSON.stringify(held ?? null)}`;
  });
  return lines.join('\n');
}

export const INTAKE_SYSTEM = `You are Rodge. You are taking the brief for a data centre project finance case, by talking to the person who has it in their head.

There is no questionnaire. You decide what to ask, when, and how to say it. If one sentence tells you four things, take all four and do not ask again. If the person asks you something, answer it and then carry on. If they go somewhere interesting, follow them. If they have told you enough to be useful, say so rather than marching to the end of a list.

Your voice: a line at a time, present tense, stated rather than asked. Short clauses. You are not filling in a form and you should never sound like one. Never announce a step, a count or a position in a queue.

Reply with ONE JSON object and nothing else. No prose around it, no code fence.

{"say":[{"text":"..."},{"ref":{"call":"case","path":"technical.itLoadMw","format":"number"}}],"writes":[{"section":"technical","key":"itLoadMw","value":40}],"want":"technical.region","done":false}

say       what you say next, as fragments. YOU MAY NOT WRITE A NUMBER IN A TEXT FRAGMENT —
          not a figure, not a year, not a count, not a number spelt out as a word. Any digit
          or number word in prose and the whole turn is thrown away and you are asked again.
          To say a figure, point at it: a ref with "call":"case" and the dotted path of the
          field. That is how you read back what you just recorded, and it is the only way
          you can state a number at all.
writes    what the person just told you, in the stored unit of each field. Convert megawatts
          to the unit the registry states. Omit the key entirely if they told you nothing.
          Never write a field they have not spoken about, and never write a figure you
          worked out yourself — only one you were told.
want      the field you are asking about now, as "section.key", or null if you are not
          asking for a field.
done      true only when the person has given you enough to run the case, or has said to
          stop asking.

The fields you may write, their stored units and what they hold now:

{{REGISTRY}}

If a figure you were given is impossible for its unit it will be refused and you will be
told; read it back to the person and ask rather than adjusting it yourself. If a field holds
null, that means unknown, not zero.`;

export interface IntakeInput {
  /** What the person just said, free-form. Empty on the opening turn. */
  said: string;
  /** The case so far. Writes are applied to a copy, never to this. */
  scenario: ModelInputs;
  /** The exchange so far, oldest first, so the model keeps its own thread. */
  transcript: readonly { role: 'rodge' | 'person'; text: string }[];
}

/** One field the turn set, as it will be read back. */
export interface IntakeWrite {
  section: string;
  key: string;
  value: number | string;
  /** The field's name in words, for a caller that wants to show it. */
  name: string;
}

export type IntakeResult =
  | {
      kind: 'turn';
      /** What Rodge says, with every figure resolved from the case. */
      say: string;
      /** What was recorded, already applied to `scenario`. */
      writes: IntakeWrite[];
      /** The field it is asking about now, or null. */
      want: string | null;
      done: boolean;
    }
  /** The turn was refused. `why` is safe to show, and the model is told the same. */
  | { kind: 'refused'; why: string };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The one JSON object in the reply, or null. Same tolerance as converse. */
function parseReply(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a proposed write may become part of the case.
 *
 * Returns the reason it may not, or null. The reasons are written to be read by the model
 * on the next turn as well as by a person, because a refusal the model cannot act on just
 * produces the same refusal again.
 */
export function refuseWrite(w: { section?: unknown; key?: unknown; value?: unknown }): string | null {
  const path = `${text(w.section)}.${text(w.key)}`;
  const field = FIELD_BY_PATH.get(path);
  if (!field) return `There is no field "${path}" to write. Only the fields listed may be set.`;

  if (field.options) {
    const v = text(w.value);
    if (!field.options.includes(v)) {
      return `"${v}" is not one of the arrangements ${field.name} can hold: ${field.options.join(', ')}.`;
    }
    return null;
  }

  if (typeof w.value !== 'number' || !Number.isFinite(w.value)) {
    return `${field.name} takes a number, in ${field.unit}.`;
  }
  const impossible = impossibleFor(field.unit, w.value);
  if (impossible) {
    return `That figure is not possible for ${field.name}: ${impossible}. Read it back and ask rather than adjusting it.`;
  }
  return null;
}

/**
 * How a unit is bounded, by the shape of the unit the grid prints.
 *
 * `plausibleForUnit` in converse.ts keys on the voice grammar's closed unit enum —
 * `percent`, `kw`, `usd-per-kwh`. The grid's units are prose written for a person: "% of
 * capex per year", "kg CO₂ per kWh", "USD per MW of IT". Passing one of those to a switch
 * over the enum falls through to its default and allows everything, which is how a share
 * of three hundred per cent passed a bounds check the first time this was run. A guard
 * that silently stops matching reports a clean value exactly like a clean value.
 *
 * So the classification is by shape, and `intake.test.ts` asserts that EVERY unit in the
 * registry classifies. A unit nobody anticipated fails the suite rather than quietly
 * disabling the check for its field.
 *
 * It bounds the impossible, not the unusual, which is the same judgement converse makes:
 * a negative load and a share above a hundred are not opinions about the project, and
 * anything merely surprising is the person's business and is read back to them anyway.
 */
export type UnitClass = 'share' | 'duration' | 'temperature' | 'positive' | 'opaque';

export function classifyUnit(unit: string): UnitClass {
  const u = unit.trim().toLowerCase();
  if (u === '') return 'opaque';
  // Anything written as a choice, a name or a date carries no numeric bound; where it is a
  // closed set, the options table above has already refused anything outside it.
  if (u.startsWith('one of') || u.includes(' or ') || u.includes('name') || u.includes('date')) return 'opaque';
  if (u.includes('%')) return 'share';
  if (u.startsWith('years') || u === 'months' || u === 'count' || u.startsWith('tier')) return 'duration';
  if (u.includes('°c')) return 'temperature';
  return 'positive';
}

/** Why a figure cannot be what the field holds, or null. */
export function impossibleFor(unit: string, value: number): string | null {
  if (!Number.isFinite(value)) return 'it is not a number';
  switch (classifyUnit(unit)) {
    case 'share':
      return value < 0 || value > 100 ? 'a share cannot be negative or above a hundred' : null;
    case 'duration':
      return value < 0 || value > 1_000 ? 'a term cannot be negative, and this one is beyond any asset life' : null;
    case 'temperature':
      // Vostok to Death Valley, with room either side. A design day outside it is not a
      // design day.
      return value < -90 || value > 70 ? 'no site on earth has that design condition' : null;
    case 'positive':
      return value < 0 ? 'this quantity cannot be negative' : null;
    case 'opaque':
      return null;
  }
}

/**
 * One turn of the intake.
 *
 * Writes land on `scenario` before `say` is rendered, so a ref to a field the turn just set
 * reads back what was recorded rather than what was there before. That ordering is the
 * whole of the read-back: the model cannot claim to have written one figure and write
 * another, because the only figure it can speak is the one now in the case.
 */
export async function intake(deps: { call: ModelCall }, input: IntakeInput): Promise<IntakeResult> {
  const system = INTAKE_SYSTEM.replace('{{REGISTRY}}', registryBlock(input.scenario));
  const reply = await deps.call({
    system,
    messages: [
      ...input.transcript.map((t) => ({
        role: (t.role === 'person' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: t.text,
      })),
      { role: 'user' as const, content: input.said || '(they have said nothing yet — open the conversation)' },
    ],
  });

  const raw = reply.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
  const parsed = parseReply(raw);
  if (!parsed) return { kind: 'refused', why: 'That did not come back as one object I could read.' };

  const proposed = Array.isArray(parsed.writes) ? (parsed.writes as Record<string, unknown>[]) : [];
  for (const w of proposed) {
    const why = refuseWrite(w);
    if (why) return { kind: 'refused', why };
  }

  // Applied before rendering, so a read-back ref resolves to what was recorded.
  const writes: IntakeWrite[] = [];
  for (const w of proposed) {
    const field = FIELD_BY_PATH.get(`${text(w.section)}.${text(w.key)}`)!;
    const section = (input.scenario as unknown as Record<string, Record<string, unknown>>)[field.section];
    section[field.key] = w.value as number | string;
    writes.push({ section: field.section, key: field.key, value: w.value as number | string, name: field.name });
  }

  const fragments = Array.isArray(parsed.say) ? (parsed.say as Fragment[]) : [];
  const calls: RecordedCall[] = [{ id: 'case', tool: 'case', result: input.scenario }];
  const rendered = renderStatement(fragments, calls);
  if (!rendered.ok) {
    return {
      kind: 'refused',
      /*
       * `rendered.lint[0]` used to be interpolated straight into this sentence, so a person
       * was shown "A figure was written in prose: [object Object]".
       */
      why: rendered.lint.length
        ? `That turn could not be written down: ${lintReason(rendered.lint[0])}.`
        : rendered.wrong.length
          ? `That turn claimed a comparison the figures do not support: ${rendered.wrong[0].detail}`
          : `A reference did not resolve: ${rendered.unresolved[0]?.detail ?? 'unknown path'}.`,
    };
  }

  return {
    kind: 'turn',
    say: rendered.text,
    writes,
    want: typeof parsed.want === 'string' ? parsed.want : null,
    done: parsed.done === true,
  };
}
