/**
 * How the agent SOUNDS.
 *
 * Every question used to come out of one template - `What is ${field.name}? It is what moves
 * "${label}".` - and it showed. The field name was read out verbatim, so a key meant for a
 * grid ("the electrical, dollars per MW") was spoken aloud as a key; the check title was
 * quoted word for word, quotation marks and all; and after a dozen turns the shape never
 * varied, which is what makes a voice sound like a form being read rather than somebody
 * asking.
 *
 * This layer derives the sentence instead. It keeps what is TRUE - the field, the direction,
 * the figure, what it would settle - and chooses the words itself: a frame that suits the
 * unit, a reason in plain language rather than a quoted label, contractions, and a shape
 * that moves around so consecutive turns do not land the same way.
 *
 * Every choice is seeded on the field path and the turn, so a conversation reads differently
 * from one question to the next and IDENTICALLY on a replay. The golden set runs each case
 * three times and compares; a voice that varied at random could never be held to that.
 */
import type { Field } from './fieldMap.js';

/** Deterministic pick: same field and same turn, same words, every run. */
function pick<T>(xs: readonly T[], seed: string, nth: number): T {
  let h = nth * 2654435761;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return xs[h % xs.length];
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * An option said aloud.
 *
 * Stored values are keys - `abu-dhabi`, `n-plus-one` - and a list of keys read out is a list
 * of keys, hyphens and all. Where the field carries a written label that is used; otherwise
 * the key is unpicked into words, which is what somebody would have said in the first place.
 */
export function optionWord(field: Field, value: string): string {
  const written = field.optionLabel?.[value];
  if (written) return written;
  return value.split('-').map((w) => (w.length <= 2 ? w : capitalise(w))).join(' ');
}

/**
 * The thing being asked about, as a person would name it.
 *
 * Field names carry their unit for the grid - "the electrical, dollars per MW" - because a
 * column header has no room to say it any other way. Spoken, the unit belongs in the frame,
 * so everything from the comma on is dropped and the frame puts it back where it sounds
 * natural: "What are you budgeting for the electrical, per megawatt?"
 */
export function noun(field: Field): string {
  const comma = field.name.indexOf(',');
  const base = comma === -1 ? field.name : field.name.slice(0, comma);
  return base.replace(/\s+in (kw|mw|usd|years|months|%)$/i, '').trim();
}

/** Where the unit sits in a money question, said the way a person says it. */
function per(field: Field): string {
  switch (field.unit) {
    case 'usd-per-mw': return ', per megawatt';
    case 'usd-per-mw-year': return ', per megawatt a year';
    case 'usd-per-kw-month': return ', per kilowatt a month';
    case 'usd-per-kwh': return ', a kilowatt-hour';
    case 'usd-per-ton': return ', a ton';
    case 'usd-per-year': return ' a year';
    default: return '';
  }
}

/**
 * The question itself, shaped by what KIND of thing is being asked for.
 *
 * "How much load are we building?" and "Where are you pitching the gearing?" are the same
 * move in a conversation and nothing alike as sentences. One frame for all of them is what
 * made every turn sound identical.
 */
export function question(field: Field, seed: number): string {
  const n = noun(field);
  /*
   * Without the article. Field names carry one because a grid wants "the design PUE", and
   * half the frames below want the bare noun: "How much THE direct liquid cooled load are
   * we building" is what you get for forgetting, which is worse than the template it
   * replaced. Each frame uses whichever form its own grammar needs.
   */
  const b = n.replace(/^(the|a|an)\s+/i, '');

  if (field.kind === 'option' && field.options) {
    const labels = Object.keys(field.options).map((v) => optionWord(field, v));
    /* Naming two of them invites an answer. "It can be 3 things" invites nothing. */
    const two = labels.slice(0, 2).join(' or ');
    return pick([
      `Which way are you going on ${n} — ${two}?`,
      `What's ${n} — ${two}?`,
      `And ${n}: ${two}?`,
    ], field.path, seed);
  }
  if (field.kind === 'boolean') {
    return pick([`Is ${n} in or out?`, `${capitalise(n)} — yes or no?`, `Are we doing ${n}?`], field.path, seed);
  }
  if (field.kind === 'text') {
    return pick([`What's ${n}?`, `How would you put ${n}?`], field.path, seed);
  }

  switch (field.unit) {
    case 'mw-or-kw':
    case 'mw':
    case 'kw':
      return pick([
        `How much ${b} are we building?`,
        `What's ${n} going to be?`,
        `How big is ${n}?`,
      ], field.path, seed);
    case 'percent':
      return pick([
        `Where are you pitching ${n}?`,
        `What are you assuming for ${n}?`,
        `What's ${n} running at?`,
      ], field.path, seed);
    case 'years':
      return pick([`How long is ${n}?`, `How many years is ${n}?`, `What are you working to on ${n}?`], field.path, seed);
    case 'months':
      return pick([`How many months is ${n}?`, `How long is ${n}?`], field.path, seed);
    case 'celsius':
      /* Not "What are you designing the design ambient to": a frame that says "design" cannot
       * take a name that says it too. These ask for the figure and leave the verb out. */
      return pick([`What's ${n}, in degrees?`, `Where does ${n} sit?`, `What are you taking for ${n}?`], field.path, seed);
    case 'kpa':
      return pick([`What pressure are you holding ${n} at?`, `Where does ${n} sit?`], field.path, seed);
    case 'usd':
    case 'usd-per-mw':
    case 'usd-per-mw-year':
    case 'usd-per-kw-month':
    case 'usd-per-kwh':
    case 'usd-per-ton':
    case 'usd-per-year': {
      /*
       * A name that already says "price", "cost" or "tariff" cannot take a frame that says
       * it again: "What's the colocation price costing, per kilowatt a month" is the sort of
       * sentence no person has ever said. Those get asked about directly.
       */
      const names_money = /price|cost|tariff|rate|fee|charge/i.test(b);
      return names_money
        ? pick([
            `Where are you putting ${n}${per(field)}?`,
            `What's ${n}${per(field)}?`,
            `What are you assuming for ${n}${per(field)}?`,
          ], field.path, seed)
        : pick([
            `What are you budgeting for ${n}${per(field)}?`,
            `What's ${b} costing${per(field)}?`,
            `Where does ${n} land${per(field)}?`,
          ], field.path, seed);
    }
    default:
      return pick([`What's ${n}?`, `Where does ${n} sit?`, `What are you using for ${n}?`], field.path, seed);
  }
}


/**
 * Why this question, said as a reason rather than a citation.
 *
 * One reason, and no count. This used to add "It touches six others too": a figure the
 * person had not asked for, said in every gate line, and heard as noise. How many checks a
 * figure moves is on the screen for whoever wants it; the voice gives the one that matters.
 */
export function because(status: string, label: string): string {
  return status === 'fail' ? `${capitalise(label)} fails; this input is measured to move it.`
    : status === 'untestable' ? `${capitalise(label)} cannot be tested until this is in.`
    : `This input is measured to move ${label}.`;
}

/** The figure already in the case, and which way it wants to move. */
export function nudge(from: number, way: 'lower' | 'higher'): string {
  const n = from.toLocaleString('en-US');
  return `Currently ${n}; ${way} is the measured direction.`;
}

/**
 * Saying a figure back.
 *
 * "Set the share of the cost funded by debt to 65%." is a log line. Somebody who has just
 * been asked where they are pitching the gearing hears "Got it — 65%" and knows they were
 * understood; the long form every single time is what made the agent sound like it was
 * filling in a form while you waited. The noun comes back every third turn, so a run of
 * answers does not lose track of what was being answered.
 */
export function acknowledge(spoken: string): string {
  const at = spoken.lastIndexOf(' to ');
  const what = at === -1 ? '' : spoken.slice(0, at);
  const value = at === -1 ? spoken : spoken.slice(at + 4);
  return what !== '' ? `${capitalise(what)}, ${value}.` : `${capitalise(value)}.`;
}

/**
 * A line broken into the sentences it should be SPOKEN as.
 *
 * Written as an explicit scan rather than a regex because the obvious regex is wrong in a
 * way that only shows up out loud. `text.match(/[^.!?]+[.!?]+|[^.!?]+$/g)` splits on every
 * full stop, and this app says figures with decimal points in them constantly:
 *
 *   "It's sitting at 1.47"   ->  "It's sitting at 1."   "47"
 *   "Got it — 1.3."          ->  "Got it — 1."          "3."
 *
 * Spoken, a design PUE of 1.47 becomes "one", a pause, "forty-seven" - which is not a worse
 * reading of the number, it is a DIFFERENT NUMBER, said with a sentence break in the middle
 * of it. That shipped in the first cut of the voice work and was caught by trying the lines
 * this app actually produces rather than the ones in my head.
 *
 * A sentence ends at `.`, `!` or `?` only when what FOLLOWS is whitespace or nothing at all.
 * A decimal point never has a space after it, so no rule about digits is needed. No
 * lookbehind either, which keeps it off Safari's regex support entirely.
 */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '.' && text[i] !== '!' && text[i] !== '?') continue;
    const next = text[i + 1];
    if (next !== undefined && !/\s/.test(next)) continue;
    const said = text.slice(start, i + 1).trim();
    if (said !== '') out.push(said);
    start = i + 1;
  }
  const tail = text.slice(start).trim();
  if (tail !== '') out.push(tail);
  return out.length > 0 ? out : [text];
}

/**
 * The sentence for a value the model's own advice flags the moment it is written.
 *
 * WHY THIS EXISTS. Answering "twenty years" to "how many months is the construction?" wrote 240
 * months - a faithful unit conversion of a figure that is nonsense for a phase - and the reply
 * was "Got it - 240 months. That cleared 2 things." `adviseInputs` had flagged it on the way
 * past, because the band has been in advice.ts all along: 9 to 48 months. Nobody read it. That
 * is a Q&A engine taking dictation, not an analyst, and it is the third signal-with-no-consumer
 * found in this codebase in one day.
 *
 * DERIVED, NOT TRANSCRIBED. `a.message` is written for the screen - "with zero construction
 * duration no capex is drawn, so there is no debt, no equity and no return" - and reading it
 * aloud is the machine voice this file exists to end. So the sentence is built from the FACTS
 * either side of it instead: the label, what was said, the recommended figure and its basis.
 *
 * It raises a doubt, it does not refuse. The figure is already written and the reply already
 * says so; a person who means 240 months says so again and is not argued with twice.
 */
export function doubt(
  a: { label: string; level: string; recommended?: number | null; basis?: string },
  _spoken: string,
  _seed: number,
  invite: string,
): string {
  const thing = a.label.toLowerCase();
  const sure = a.level === 'stop'
    ? `That value stops the run: ${thing} cannot carry it.`
    : `That is outside the range this model expects for ${thing}.`;
  if (a.recommended === undefined || a.recommended === null) return sure;
  const basis = a.basis !== undefined && a.basis !== '' ? ` (${a.basis})` : '';
  return `${sure} The usual figure is ${a.recommended}${basis}. Say "${invite} ${a.recommended}" to use it.`;
}

/**
 * The sentence for a figure the engine threw on.
 *
 * WHY THIS EXISTS. The refusal used to read `That figure won't run — ${error.message}.`, so
 * whatever any exception anywhere in the engine happened to say was printed to the panel AND
 * SPOKEN ALOUD. Driving a conversation on 30 Dec, a mistyped load produced:
 *
 *   That figure won't run — 3027-01-01 is more than 200,000 working days after 2027-01-01.
 *
 * thrown four layers down in src/pmo/calendar.ts. Two dates the person never typed, a year
 * neither of us mentioned, and no hint of what to say instead. An exception message is written
 * for whoever is reading a stack trace; it is the one kind of text that should never reach a
 * voice interface, and interpolating it was the most complete form of the transcription problem
 * this file exists to end.
 *
 * The refusal itself was right - the write is dropped and the case untouched - so what changes
 * is only the words. The diagnosis is not lost: the caller logs the error with the path and the
 * value, where a diagnosis belongs.
 *
 * `works` is passed in rather than derived here because `whatWouldWork` lives in parse.ts, which
 * already imports this module.
 */
export function refusal(field: Field, works: string): string {
  return `The model does not take that for ${noun(field)}. It needs ${works}. Nothing changed.`;
}

/**
 * Said when somebody sets one of their own pass/fail criteria rather than an assumption.
 *
 * ONE COPY, BECAUSE TWO COPIES OF A SENTENCE DRIFT. #141 added a second write path - several
 * fields from one utterance - and with it a second literal of this exact line. Both shipped: the
 * live bundle on 30 Dec held the sentence twice, the minifier having kept them apart. Nothing was
 * broken, and nothing would have been until somebody reworded one of them, at which point the
 * reader would have heard a different sentence depending on whether they had named one field or
 * two, with no test able to tell. Prose this agent says out loud is defined once.
 */
export const CRITERION_NOTE =
  'That is a criterion, not an assumption: it sets the threshold the checks are tested against.';

/**
 * Said when a correction arrived with nothing to correct it to.
 *
 * "actually..." and then nothing, or a figure the field will not take. The two readings - replace
 * it, or drop it - are genuinely different, and guessing between them would either write a number
 * nobody said or quietly undo one they meant to keep. So it asks, and says what the field holds now
 * so the question can be answered without scrolling back.
 */
export function putRight(spoken: string): string {
  return `${capitalise(spoken)} is what is set. What should it be, or say "scratch that" to drop it.`;
}

/**
 * Said when the last figure given is taken back out.
 *
 * It names WHAT IT WENT BACK TO, not just that it went. "Dropped that" alone leaves somebody
 * wondering whether the field is now empty, zero, or whatever it was before - and it is the last of
 * those, so saying the figure is the whole point. The case keeps no history, so the undo is itself a
 * write; this sentence is what stops that honest mechanism sounding like a fresh dictation.
 */
export function undone(field: Field, back: string): string {
  return `${capitalise(field.name)} is back to ${back}.`;
}

/**
 * What has been set so far, read back from the writes themselves.
 *
 * Answerable with nothing new measured - the writes are already kept so the panel can show what the
 * conversation changed - so there is no reason for "what do you have so far?" to be a miss.
 */
export function whatIsSet(writes: readonly { spoken: string }[]): string {
  if (writes.length === 0) return `Nothing set yet; the case is on its opening assumptions.`;
  /* Most recent last, as a person would recount them, and the whole list: an agent that says "and
   * 6 others" about figures somebody dictated is hiding their own work from them. */
  const said = writes.map((w) => w.spoken);
  const all = said.length === 1 ? said[0] : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`;
  return `So far: ${all}.`;
}

/**
 * Said to a question this agent cannot answer.
 *
 * It names what it CAN do rather than only what it cannot, and it does not pretend the utterance
 * was an unreadable answer - "I didn't catch a number in that" was the old reply to "why does that
 * matter?", which is false twice over: nothing numeric was missing, and the person was not
 * answering.
 *
 * Honest about the boundary. This agent sets up a case; reading the result back out is the panel's
 * job and not yet this one's, and saying so is better than a plausible-sounding guess at an IRR.
 */
export function cannotAnswer(): string {
  return 'Not answerable here: this agent sets inputs and reports what is outstanding. Ask what is left or what is set.';
}

/**
 * Why the question on the table is being asked.
 *
 * Answerable from the question itself: a question exists in this agent only because some input was
 * MEASURED to move a named obligation, so the reason is already recorded and need not be invented.
 * That is the whole difference between this and a help manual - the answer is specific to the case
 * in front of the person, not a paragraph about what gearing is.
 */
export function whyAsking(
  question: { field: { name: string }; settles: readonly string[] },
  labelOf: (id: string) => string,
): string {
  if (question.settles.length === 0) {
    return `It is a required input; no check has yet been measured to move with it.`;
  }
  const named = question.settles.slice(0, 3).map(labelOf);
  const rest = question.settles.length - named.length;
  const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  const more = rest > 0 ? `, and ${rest} more` : '';
  return `${capitalise(question.field.name)} is measured to move ${list}${more}.`;
}
