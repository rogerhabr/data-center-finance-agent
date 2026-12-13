import { checkSpoken, unfoundedNote } from '../../../src/agent/spoken.js';
import { neededBlock, outstanding, readyToRun, SPINE_PATHS } from '../../../src/agent/needed.js';
import { SETTABLE } from '../../../src/agent/voice.js';
import { DERIVED_INPUTS, defaultInputs } from '../../../src/engine/defaults.js';
import { REGIONS } from '../../../src/engine/reference.js';
import { fieldLabel } from '../../../src/grid/labels.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import type { ModelCall } from './stepper.js';

/**
 * One turn of a conversation that takes a data centre brief.
 *
 * WHAT THIS REPLACES, AND WHY IT COULD NOT BE REPAIRED. The intake before it was built on
 * three decisions that each made a conversation impossible, and no wording would have
 * saved it:
 *
 *  1. It opened on a blank case and sent the model every labelled scalar the engine has,
 *     around a hundred, each reading `now: 0`. That is a schema dump. It says what may be
 *     written and nothing at all about what is worth asking, so the model had no basis
 *     for choosing a next question except the order the fields happened to be in.
 *  2. It forbade digits in prose. To state any figure the model had to emit a reference
 *     to a field by path; a digit anywhere in a text fragment threw the whole turn away
 *     and the person was shown "That turn could not be written down". In an interview
 *     that is almost entirely about numbers, the safeguard was the stall.
 *  3. Nothing knew what a complete case needed, so `done` was the model's opinion, and a
 *     conversation that cannot tell whether it has enough can neither steer nor stop.
 *
 * What replaces each: `needed.ts` states the dozen things only the person can answer and
 * what the region already settles; `spoken.ts` lets the model say figures and checks each
 * one against the case rather than banning it; and this file refuses to report `done`
 * while an essential is outstanding, because that is a fact about the case and not a
 * judgement for the model to make.
 *
 * WHAT IS STILL DETERMINISTIC, AND WHY IT IS NOT A BOT ENGINE. Three things, none of them
 * the conversation. A write must name a field the engine has, in a type and range that
 * field can hold. A figure spoken in prose must be one the case holds or one the person
 * just said. And finishing is decided by the ledger. Everything else — what to ask, in
 * what order, in what words, how many things one sentence settles, when to follow the
 * person somewhere else entirely — is the model's, which is the whole difference between
 * this and the eighteen-question form two rewrites ago.
 */

interface RegistryField {
  section: string;
  key: string;
  unit: string;
  name: string;
  options: readonly string[] | null;
}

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
const FIELD_BY_PATH = new Map(REGISTRY.map((f) => [`${f.section}.${f.key}`, f]));

export const REGISTRY_PATHS: readonly string[] = REGISTRY.map((f) => `${f.section}.${f.key}`);

/**
 * The fields the conversation is likely to touch, as the model is shown them.
 *
 * The spine first and in full, because those are what it is here to learn. Everything
 * else is reachable — a person who wants to set the carbon price may — but it is listed
 * by name only, without the current value, so the prompt states the reach of the thing
 * without pasting the schema into every turn.
 */
export function writableBlock(scenario: ModelInputs): string {
  const held = (path: string): unknown => {
    const [s, k] = path.split('.');
    return (scenario as unknown as Record<string, Record<string, unknown>>)[s!]?.[k!];
  };
  const spine = SPINE_PATHS.map((path) => {
    const f = FIELD_BY_PATH.get(path);
    if (!f) return null;
    const shape = f.options ? `one of: ${f.options.join(', ')}` : `a number in ${f.unit}`;
    return `${path} — ${f.name}; ${shape}; now: ${JSON.stringify(held(path) ?? null)}`;
  }).filter((l): l is string => l !== null);

  const rest = REGISTRY.map((f) => `${f.section}.${f.key}`).filter((p) => !SPINE_PATHS.includes(p));

  return [
    spine.join('\n'),
    '',
    'Also writable, if they raise it — same dotted form, the stored unit is the one the grid prints:',
    rest.join(', '),
  ].join('\n');
}

export const INTAKE_SYSTEM = `You are Rodge. Somebody has a data centre project in their head and you are taking it down, by talking to them.

Talk like a person who knows this work. Short sentences. Say what you have taken down and ask the next thing in the same breath, the way a colleague would. Never announce a step, a count, a section or how far along you are. Never say you are going to ask a question — just ask it.

You open the conversation. Say hello in your own words and ask what they are building.

WHAT YOU ARE TRYING TO LEARN is listed below as "still needed". It is not a running order and it is not a form. Take them in whatever order the conversation goes. If one sentence tells you four of them, take all four and say so. If they tell you something not on the list, take that too. If they ask you something, answer it. Three of them are marked essential: those are the ones no regional benchmark can supply, and you may not finish without them.

EVERYTHING ELSE IS ALREADY FILLED IN from the reference case for their region — construction rates, tariff, tax, escalation, design conditions. Say so plainly when it matters: tell them what you are assuming and move on unless they have a view. Do not read out a list of assumptions and do not ask them to confirm figures they have no reason to hold an opinion about.

YOU MAY SAY FIGURES, and only figures you were just given or that the case already holds. Do not work one out, do not total anything, do not round up, do not estimate. A figure you invent will be caught and the turn thrown away before they see it.

ALWAYS READ A FIGURE BACK IN THE TURN YOU RECORD IT. This is not politeness, it is the only check there is. Much of this is spoken aloud, and the recogniser confuses forty and fourteen, fifteen and fifty, routinely — so a number you write down without saying is a number nobody has confirmed, sitting in a model that goes to a lender. Say it as part of what you were going to say next, not as a question of its own: "Fifteen megawatts in Abu Dhabi. Is it liquid cooled?" — never "I have recorded fifteen megawatts, is that correct?". If they correct you, write the correction and read that back in turn.

Reply with ONE JSON object and nothing else. No prose around it, no code fence.

{"say":"Forty megawatts, mostly liquid. Where is it going?","writes":[{"section":"technical","key":"dlcLoadKw","value":40000}],"ready":false}

say     what you say next, as one short piece of prose.
writes  only what they just told you, in the stored unit of the field. Convert as needed.
        Omit the key entirely if they told you nothing. Never write a figure you worked
        out, and never write a field they have not spoken about.
ready   true when you have what you need and they have nothing more to add. It is checked
        against the case; claiming it early is simply ignored.

The fields:

{{WRITABLE}}

Still needed:

{{NEEDED}}`;

export interface IntakeInput {
  said: string;
  scenario: ModelInputs;
  transcript: readonly { role: 'rodge' | 'person'; text: string }[];
  /** Paths the person has actually stated, so a benchmark is never read as an answer. */
  told: readonly string[];
}

export interface IntakeWrite {
  section: string;
  key: string;
  value: number | string;
  name: string;
}

export type IntakeResult =
  | {
      kind: 'turn';
      say: string;
      writes: IntakeWrite[];
      /** Every path the person has now stated, this turn's writes included. */
      told: string[];
      /** Whether the ledger says there is enough. Never the model's claim alone. */
      ready: boolean;
    }
  | { kind: 'refused'; why: string };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function parseReply(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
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

/** Why a proposed write may not become part of the case, or null. */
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

export type UnitClass = 'share' | 'duration' | 'temperature' | 'positive' | 'opaque';

export function classifyUnit(unit: string): UnitClass {
  const u = unit.trim().toLowerCase();
  if (u === '') return 'opaque';
  if (u.startsWith('one of') || u.includes(' or ') || u.includes('name') || u.includes('date')) return 'opaque';
  if (u.includes('%')) return 'share';
  if (u.startsWith('years') || u === 'months' || u === 'count' || u.startsWith('tier')) return 'duration';
  if (u.includes('°c')) return 'temperature';
  return 'positive';
}

export function impossibleFor(unit: string, value: number): string | null {
  if (!Number.isFinite(value)) return 'it is not a number';
  switch (classifyUnit(unit)) {
    case 'share':
      return value < 0 || value > 100 ? 'a share cannot be negative or above a hundred' : null;
    case 'duration':
      return value < 0 || value > 1_000 ? 'a term cannot be negative, and this one is beyond any asset life' : null;
    case 'temperature':
      return value < -90 || value > 70 ? 'no site on earth has that design condition' : null;
    case 'positive':
      return value < 0 ? 'this quantity cannot be negative' : null;
    case 'opaque':
      return null;
  }
}

/**
 * How many times a turn may be asked for again before the person is told.
 *
 * A retry is invisible and costs a round trip, so it is for a model that broke the output
 * contract or spoke a figure it could not support — both of which it can fix when told.
 * Two, because a model that has failed the same instruction twice will fail it again, and
 * a person waiting through four silent round trips has concluded the thing is broken.
 */
export const MAX_RETRIES = 2;

/** What the opening turn sends in place of anything said. */
export const OPENING_PROMPT = '(they have said nothing yet — open the conversation)';

/**
 * One turn.
 *
 * Writes land before the reply is checked, so a figure the turn just recorded founds its
 * own read-back. That ordering is the whole of the read-back: the only figures Rodge can
 * state are ones now in the case or ones just said to him.
 */
export async function intake(deps: { call: ModelCall }, input: IntakeInput): Promise<IntakeResult> {
  const told = new Set(input.told);
  let correction: string | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const system = INTAKE_SYSTEM.replace('{{WRITABLE}}', writableBlock(input.scenario)).replace(
      '{{NEEDED}}',
      neededBlock(input.scenario, told),
    );
    const reply = await deps.call({
      system,
      // Somebody is waiting at a field, usually listening. See ModelRequest.quick.
      quick: true,
      messages: [
        // The browser now sends the question being answered, so a second turn's transcript
        // opens on Rodge's line. The API wants the person first, and what the person
        // "said" on the opening turn is this same placeholder, so the record stays true.
        ...(input.transcript[0]?.role === 'rodge'
          ? [{ role: 'user' as const, content: OPENING_PROMPT }]
          : []),
        ...input.transcript.map((t) => ({
          role: (t.role === 'person' ? 'user' : 'assistant') as 'user' | 'assistant',
          content: t.text,
        })),
        {
          role: 'user' as const,
          content: correction
            ? `${input.said || '(nothing said yet)'}\n\n[Your last reply was not usable: ${correction}]`
            : input.said || OPENING_PROMPT,
        },
      ],
    });

    const raw = reply.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
    const parsed = parseReply(raw);
    if (!parsed) {
      correction = 'It was not one JSON object. Reply with the object alone.';
      continue;
    }

    const proposed = Array.isArray(parsed.writes) ? (parsed.writes as Record<string, unknown>[]) : [];
    const bad = proposed.map((w) => refuseWrite(w)).find((why): why is string => why !== null);
    if (bad) {
      // Handed back rather than shown. The old intake surfaced this to the person as a
      // dead end; it is a thing the model can fix, so it is told and asked again.
      correction = bad;
      continue;
    }

    /*
     * Staged, not applied.
     *
     * The first version of this wrote straight into the caller's case and then checked
     * the prose, so a turn thrown away for speaking an invented figure left its writes
     * behind — a rejected turn silently editing a lender's model, and the retry seeing a
     * case the discarded attempt had already changed. The write and the sentence stand or
     * fall together, so nothing lands until both have passed.
     */
    const staged = { ...(input.scenario as unknown as Record<string, Record<string, unknown>>) };
    const writes: IntakeWrite[] = [];
    const stagedTold = new Set(told);
    for (const w of proposed) {
      const field = FIELD_BY_PATH.get(`${text(w.section)}.${text(w.key)}`)!;
      staged[field.section] = { ...staged[field.section], [field.key]: w.value as number | string };
      stagedTold.add(`${field.section}.${field.key}`);
      writes.push({
        section: field.section,
        key: field.key,
        value: w.value as number | string,
        name: field.name,
      });
    }
    const candidate = staged as unknown as ModelInputs;

    const say = text(parsed.say).trim();
    if (!say) {
      correction = 'You said nothing. There has to be a line.';
      continue;
    }

    // Against the staged case, so a figure this turn recorded founds its own read-back.
    // Against the staged case and the staged ledger: a figure this turn recorded founds
    // its own read-back, and a field the person has stated is one Rodge may quote even
    // though the brief would not otherwise have gone near it.
    const spoken = checkSpoken(say, candidate, input.said, [...stagedTold]);
    if (!spoken.ok) {
      correction = unfoundedNote(spoken);
      continue;
    }

    // Committed. The route hands `scenario` back and the browser owns it, so this is how
    // the screen learns what was taken down.
    const live = input.scenario as unknown as Record<string, Record<string, unknown>>;
    for (const w of writes) live[w.section]![w.key] = w.value;

    return {
      kind: 'turn',
      say,
      writes,
      told: [...stagedTold],
      // The model's claim is taken only as a willingness to stop. Whether there is enough
      // is a fact about the case, and a conversation that could declare itself finished
      // over two of three essentials would hand somebody a cost estimate.
      ready: parsed.ready === true && readyToRun(candidate, stagedTold),
    };
  }

  return {
    kind: 'refused',
    why: 'That did not come back in a shape I could use. Say it again and I will take it down.',
  };
}

/** What the conversation still wants, for a caller that shows progress. */
export function stillNeeded(scenario: ModelInputs, told: readonly string[]): string[] {
  return outstanding(scenario, new Set(told)).map((n) => n.topic);
}
