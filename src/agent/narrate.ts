import { FORMATTERS } from './valueRef.js';
import type { MetricDelta, ScenarioDiff } from './scenarioDiff.js';
import type { RunEntryView } from './client.js';

/*
 * The run's own record, read back as something a person can follow.
 *
 * A run keeps a machine timeline — tool calls, tool results, parked gates — because that is
 * what makes it auditable, and it is the right thing to keep. It is not the right thing to
 * read. Nobody wants `{"tool":"set_inputs","args":{"section":"technical",…}}`; they want
 * "set the IT load to 50 MW".
 *
 * Everything here is built from the payload the entry already carries. No figure is composed,
 * looked up or inferred: a number appears in a line only because it was in the record, which
 * is what makes this safe to put in front of somebody. The one test worth having on this
 * module asserts exactly that, over every entry kind, and it is the reason the narration is a
 * function of the timeline rather than a second model call over it.
 *
 * Tool results are mostly silent. The run calls `get_scenario`, `run_model` and `run_checks`
 * constantly and narrating each returned blob would bury the two things a reader is waiting
 * for: what changed, and what the engine said about it. So a result speaks only when it
 * failed, and the answer itself arrives as the conclusion, which the finish gate has already
 * rendered into prose with every figure resolved from a real result.
 */

/** Who a line is from, so the surface can style it without reading it. */
export type Voice = 'you' | 'agent' | 'engine' | 'gate';

export interface Line {
  seq: number;
  from: Voice;
  /**
   * Composed from the entry's payload, and only from it.
   *
   * Every figure here came out of the record. That is what the test at the bottom of the
   * suite asserts, and it is why this field and `because` are kept apart rather than read
   * as one sentence.
   */
  text: string;
  /**
   * The agent's own reason, verbatim, where it gave one.
   *
   * Model prose, not a computed quantity — "Energy cost across year 1" is a useful sentence
   * and carries a numeral that no engine result produced. Kept in its own field so the
   * surface can show it as the agent speaking, and so the guarantee on `text` stays a
   * guarantee rather than becoming a claim about whatever the model happened to write.
   */
  because?: string;
  /**
   * The exact titles behind a spoken summary, for the eye alone.
   *
   * Never spoken. `because` is the agent's own reason and is worth hearing; this is the
   * platform's precise wording — check titles with their status — which the voice used to
   * read out in lists after every answer, and which is where the machine was heard. The
   * panel renders it beneath the line; `lineToSpeech` does not read it.
   */
  detail?: string;
  /**
   * What the voice says when no composer can be reached: short, in plain words, with no
   * figure that `text` does not carry. An empty string means the line is shown and not
   * spoken. Absent, the voice reads `text` itself, which on a long line is the platform
   * talking, and the first complaint the owner ever made.
   */
  said?: string;
  /** Steps of a plan, where the line is one. Rendered as a list rather than a sentence. */
  steps?: readonly string[];
  /** Set on a gate: what it would change, for the surface to render beside the question. */
  diff?: ScenarioDiff | null;
  /** Set on the conclusion: the checks the finish gate attached whether or not it mentioned them. */
  failingChecks?: readonly { id: string; label?: string; detail?: string }[];
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const asText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** `why` is written as a sentence by some callers and as a list of them by others. */
const asWhy = (v: unknown): string =>
  Array.isArray(v) ? v.map(asText).filter(Boolean).join(' ') : asText(v);

/** A refusal names what was refused, which is the useful half when `why` is absent. */
function refusalText(payload: Record<string, unknown>): string {
  const what = asText(payload.rejected) || asText(payload.refused);
  if (!what) return asText(payload.checkGate) ? 'The checks could not be run on the final scenario.' : '';
  return `${what} was refused.`;
}

/**
 * A field as a person says it: `itLoadMw` → `it load mw` is wrong, so the camel hump is split
 * and the unit left attached to the number instead of the name.
 */
function fieldName(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\bUsd\b/g, 'USD')
    .replace(/\bPct\b/g, '')
    .replace(/\bMw\b/g, 'MW')
    .replace(/\bKw\b/g, 'kW')
    .trim()
    .toLowerCase()
    .replace(/\busd\b/g, 'USD')
    .replace(/\bmw\b/g, 'MW')
    .replace(/\bkw\b/g, 'kW');
}

/** A value as it was recorded. Never reformatted into a unit the record did not state. */
function valueText(value: unknown): string {
  if (value === null || value === undefined) return 'nothing';
  if (typeof value === 'number') return FORMATTERS.number(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** What a `set_inputs` call does, in the words of its own arguments. */
function setInputsText(args: Record<string, unknown>): string {
  const section = asText(args.section) || 'the scenario';
  const values = asRecord(args.values);
  const pairs = Object.entries(values).map(([field, value]) => `${fieldName(field)} to ${valueText(value)}`);
  if (pairs.length === 0) return `Changed nothing on ${section}.`;
  return `Setting ${pairs.join(', ')} on ${section}.`;
}

/** One headline the gate says a change would move, written from the numbers in the diff. */
export function metricText(metric: MetricDelta): string {
  const format = FORMATTERS[metric.format] ?? FORMATTERS.number;
  const before = metric.before === null ? 'unknown' : format(metric.before);
  const after = metric.after === null ? 'unknown' : format(metric.after);
  if (metric.direction === 'flat') return `${metric.label} stays at ${after}`;
  if (metric.direction === 'unknown') return `${metric.label}: ${before} → ${after}`;
  return `${metric.label} ${metric.direction === 'up' ? 'rises' : 'falls'} from ${before} to ${after}`;
}

/** What each tool is doing, said once, in the present tense of something under way. */
function toolCallText(tool: string, args: Record<string, unknown>): string | null {
  switch (tool) {
    case 'get_scenario':
      return null; // Reading the inputs is not news.
    case 'set_inputs':
      return setInputsText(args);
    case 'run_model':
      return 'Running the engine.';
    case 'run_checks':
      return 'Running the design and finance checks.';
    case 'get_reference':
      return `Reading the published reference for ${asText(args.region) || 'the region'}.`;
    case 'explain_workbook':
      return `Looking up how the workbook computes ${asText(args.query) || 'that'}.`;
    case 'read_workbook':
      return `Reading the workbook${asText(args.label) ? ` at ${asText(args.label)}` : ''}.`;
    case 'eval_formula':
      return `Evaluating ${asText(args.formula)}.`;
    case 'propose_knowledge':
      return `Filing "${asText(args.title)}" as a draft for review.`;
    case 'finish':
      return null; // The conclusion speaks for itself, below.
    default:
      return null;
  }
}

/**
 * The conclusion, as the finish gate left it.
 *
 * Already prose, and already the one thing in a run whose every figure is a reference into a
 * result the engine produced — a `{text}` fragment carrying a numeral is refused, and a
 * threshold claim is checked against the two figures before the word the reader sees is
 * chosen. So it is passed through, not rewritten: anything done to it here would be the one
 * edit in the system that no gate had checked.
 */
function conclusionLine(seq: number, payload: Record<string, unknown>): Line | null {
  const conclusion = asText(payload.conclusion);
  if (!conclusion) return null;
  const checks = Array.isArray(payload.failingChecks) ? payload.failingChecks : [];
  /*
   * The conclusion goes in `because`, not `text`.
   *
   * It is the agent's writing — gated writing, whose every figure resolved against a real
   * result, but writing. `text` means composed here from the record, and claiming that of a
   * sentence this module did not compose would make the guarantee meaningless on the one
   * line a reader trusts most.
   */
  return {
    seq,
    from: 'agent',
    text: '',
    because: conclusion,
    failingChecks: checks as Line['failingChecks'],
  };
}

export function narrate(entries: readonly RunEntryView[]): Line[] {
  const lines: Line[] = [];
  for (const entry of entries) {
    const payload = asRecord(entry.payload);
    switch (entry.kind) {
      case 'steer': {
        const text = asText(payload.text) || asText(entry.payload);
        if (text) lines.push({ seq: entry.seq, from: 'you', text });
        break;
      }
      case 'plan': {
        const steps = Array.isArray(payload.steps) ? payload.steps.filter((s): s is string => typeof s === 'string') : [];
        lines.push({ seq: entry.seq, from: 'agent', text: asText(payload.why) || 'Here is the route.', steps });
        break;
      }
      case 'tool_call': {
        const tool = asText(payload.tool);
        // A parked call has not happened; the gate below says what it wants, so saying it
        // here too would read as though the change had already been made.
        if (payload.decision === 'park' || payload.decision === 'deny') break;
        const args = asRecord(payload.args);
        if (tool === 'plan') {
          const steps = Array.isArray(args.steps) ? args.steps.filter((s): s is string => typeof s === 'string') : [];
          lines.push({ seq: entry.seq, from: 'agent', text: 'Here is the route.', because: asText(args.why) || undefined, steps });
          break;
        }
        const text = toolCallText(tool, args);
        if (text) lines.push({ seq: entry.seq, from: 'agent', text, because: asText(args.why) || undefined });
        break;
      }
      case 'tool_result': {
        // Silent unless it failed; see the note at the top of this file.
        if (payload.ok === false) {
          const why = asText(asRecord(payload.result).why) || asText(asRecord(payload.result).error);
          lines.push({
            seq: entry.seq,
            from: 'engine',
            text: why ? `${asText(payload.tool)} could not be done: ${why}` : `${asText(payload.tool)} could not be done.`,
          });
        }
        break;
      }
      case 'approval_request': {
        const args = asRecord(payload.args);
        lines.push({
          seq: entry.seq,
          from: 'gate',
          text: asText(payload.tool) === 'set_inputs' ? setInputsText(args) : `Wants to call ${asText(payload.tool)}.`,
          because: asText(payload.why) || undefined,
          diff: (payload.diff ?? null) as ScenarioDiff | null,
        });
        break;
      }
      case 'approval': {
        const approved = payload.approve === true || payload.approved === true;
        lines.push({ seq: entry.seq, from: 'you', text: approved ? 'Approved.' : 'Declined.' });
        break;
      }
      case 'note': {
        const line = conclusionLine(entry.seq, payload);
        if (line) {
          lines.push(line);
          break;
        }
        const text = asText(payload.text) || asText(payload.note);
        if (text) lines.push({ seq: entry.seq, from: 'agent', text: '', because: text });
        break;
      }
      case 'error': {
        /* Every shape an error entry is actually written in, in the order it carries detail.
         * `why` is the one the stepper uses for a refusal and a failed gate, and it was the
         * one missing: a rejected conclusion listing four lint failures reached the reader as
         * "The run stopped on an error." The generic sentence is a last resort, not a default,
         * so it is reached only when the payload genuinely says nothing. */
        const text =
          asText(payload.error) ||
          asText(payload.reason) ||
          asWhy(payload.why) ||
          refusalText(payload) ||
          'The run stopped on an error.';
        lines.push({ seq: entry.seq, from: 'engine', text });
        break;
      }
      default:
        break;
    }
  }
  return lines;
}
