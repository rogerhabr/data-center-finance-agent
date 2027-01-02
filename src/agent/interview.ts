/**
 * The conversation: a question, an answer, and what the answer actually did.
 *
 * The three pieces underneath this each do one thing — `fieldMap` says what can be addressed,
 * `driver` says what is worth asking, `parse` reads the reply. This is the loop that holds
 * them, and the loop is where Rodge went wrong, so the shape of it is the point.
 *
 * **Why answering changes something visible.** Rodge read as a Q&A engine because an answer
 * went into a field and nothing happened. Here every answer is followed by a fresh agenda off
 * the real engine, and the next line says what moved: which obligations the answer settled,
 * and which it raised. That is not narration — it is the difference between two `runChecks`
 * results, so it cannot flatter the case.
 *
 * **Why it cannot loop.** Three separate bounds, each one a test:
 *
 *  1. A field leaves the askable set the moment it is PUT, whatever came back, so the set
 *     strictly shrinks and the conversation ends in at most `ASKABLE.length` questions.
 *  2. An unreadable reply re-states the question at most `MAX_MISSES` times, then gives up on
 *     that field and moves to the next. The old help path had no such bound, which is exactly
 *     why it could say the same thing forever.
 *  3. The terminal state is real and reported: when no remaining input is measured to move
 *     anything outstanding, the interview says so and stops asking, rather than falling back
 *     to a script.
 *
 * **What it will not do.** It works on a copy. The case on screen is never written to, and
 * adopting the interview's case back is a button somebody presses — the same rule the agent
 * run follows, for the same reason.
 */
import { adviceFor, adviseInputs } from '../engine/advice.js';
import type { ModelInputs } from '../engine/types.js';
import { type Field } from './fieldMap.js';
import { fieldAt, nextPremise, opensUndefined, readPremise, writePremise } from './intake.js';
import { acknowledge, cannotAnswer, CRITERION_NOTE, putRight, refusal, doubt, undone, whatIsSet, whyAsking } from './phrasing.js';
import {
  isThreshold,
  nextQuestion,
  openAgenda,
  questionFor,
  policyStatement,
  type Agenda,
  type Obligation,
  type Question,
} from './driver.js';
import { asksAQuestion, asksWhatIsOwed, asksWhatIsSet, asksWhy, correctsLastWrite, undoesLastWrite, valueSaid, missLine, parseAnswer, parseNamedWrite, parseNamedWrites, readBack, wantsSkipped, wantsStopped, whatWouldWork, inviteFor, namedFieldFor, type Parsed } from './parse.js';

/** How many times one question is re-stated before the interview moves on. */
export const MAX_MISSES = 2;

export type Who = 'agent' | 'engine' | 'gate';

export interface InterviewLine {
  from: Who;
  text: string;
  /** The supporting detail, kept apart so the claim and its evidence are separable. */
  because?: string;
  /** The platform's exact titles behind the line, shown and never spoken. See `Line.detail`. */
  detail?: string;
  /** The short spoken form for when no composer can be reached. See `Line.said`. */
  said?: string;
}

/** One thing that happened, for the run ledger and the cost line. */
export interface InterviewEvent {
  /** Milliseconds since the interview opened: a relative clock, so no wall time is stored. */
  at: number;
  kind: 'open' | 'write' | 'skip' | 'miss' | 'close';
  path?: string;
  value?: Parsed['value'];
  /** Obligation ids that stopped being outstanding because of this write. */
  settled?: readonly string[];
  /** Obligation ids this write brought onto the agenda. */
  raised?: readonly string[];
  /**
   * What was said, on a miss and only on a miss.
   *
   * An unreadable reply is the parser's bug report: "as high as the bank will go" is a
   * sentence the agent should learn to read, and the fact that a miss happened carries none
   * of that. Every other event is structural - a path, a value, which obligations moved - so
   * the reader's own words are not kept where the agent understood them.
   */
  said?: string;
  /** Engine runs and milliseconds this step cost. */
  runs: number;
  ms: number;
}

export interface Interview {
  /** The working copy. Never the case on screen. */
  inputs: ModelInputs;
  agenda: Agenda;
  asked: ReadonlySet<string>;
  question: Question | null;
  /** Consecutive unreadable replies to the current question. */
  misses: number;
  /**
   * Whether this interview opened on an undefined case and so puts the premises first. Fixed
   * at the open: the premises are how a case is begun, not a rule that applies to one that
   * arrived defined.
   */
  intake: boolean;
  /** Writes made, in order, so the panel can show what the interview changed. */
  /*
   * `was` is the value the field held BEFORE the write, so a correction can put it back. Recorded
   * at write time because afterwards there is nowhere to read it from: the case holds the new
   * value and the engine keeps no history.
   */
  writes: readonly { path: string; value: Parsed['value']; spoken: string; was: Parsed['value'] }[];
  events: readonly InterviewEvent[];
  closed: boolean;
  /** Set once the interview opened, for the relative clock on each event. */
  started: number;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What the case owes, said once, with the worst of it named. */
function owedLine(agenda: Agenda): InterviewLine {
  if (agenda.obligations.length === 0) {
    return { from: 'engine', text: 'Every check and every discipline finding passes.' };
  }
  const tally = (status: string) => agenda.obligations.filter((o) => o.status === status).length;
  /* All three named, because an empty case is all untestable and reporting it as "no
   * failures" would read as a clean case rather than one nothing can be judged on. */
  const parts = [
    [tally('fail'), 'fail'],
    [tally('untestable'), 'cannot be tested'],
    [tally('warn'), 'warn'],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, how]) => `${n} ${how}`);
  /* Named from what it can ACTUALLY work on. Listing the worst obligation outright and then
   * reporting, two clauses later, that nothing can move it reads as a contradiction - the
   * empty case opened with "Starting with Heat rejection duty" above a remainder whose first
   * entry was Heat rejection duty. */
  const stuckIds = new Set(agenda.unreachable);
  const workable = agenda.obligations.filter((o) => !stuckIds.has(o.id));
  const worst = (workable.length > 0 ? workable : agenda.obligations).slice(0, 3).map((o) => o.label);
  /*
   * The remainder nothing here can reach, named rather than left silent.
   *
   * Four of the seven panel obligations on a real Dubai case move under no input on the map:
   * an empty procurement list, no baseline programme, a basis nobody has quoted, a fund with
   * no cashflow history. A conversation about model inputs cannot settle those. Finishing
   * without saying so leaves the reader to read the silence as a pass, which is the Q&A
   * failure wearing a different coat. The claim is kept to exactly what was measured - that
   * no input was measured to move it - and not widened into a diagnosis of why.
   */
  const byId = new Map(agenda.obligations.map((o) => [o.id, o]));
  const stuck = agenda.unreachable.map((id) => byId.get(id)).filter((o): o is Obligation => Boolean(o));
  const opener = workable.length > 0 ? 'First:' : 'Outstanding:';
  const beyond = stuck.length > 0
    ? ` ${stuck.length === 1 ? 'One of them is something' : `${stuck.length} of them are things`} no input on this map was measured to move: ${stuck.slice(0, 4).map((o) => o.label).join('; ')}${stuck.length > 4 ? `, and ${stuck.length - 4} more` : ''}.`
    : '';
  /*
   * SAID BY NAME, SHOWN BY TITLE.
   *
   * The spoken line names the first three by what a person calls them and says how many of
   * the rest nothing here can reach. The exact titles, with the full list of what is out of
   * reach, go on `detail`, which the panel shows and the voice never reads.
   */
  const first = (workable.length > 0 ? workable : agenda.obligations).slice(0, 3).map((o) => o.said);
  const start = `${workable.length > 0 ? 'First:' : 'Outstanding:'} ${spokenList(first)}.`;
  const beyondSaid = stuck.length > 0
    ? ` No input on this map is measured to move ${stuck.length === 1 ? 'one' : stuck.length} of them.`
    : '';
  /*
   * The short form, for a voice with no composer behind it: the failures, the untestable
   * count where there are no failures, and one place to start. Nothing else. The long form
   * above stays on the screen, where a list is a list and not a speech.
   */
  return {
    from: 'engine',
    /* An opening somebody would say out loud, not a status line. The figures are exact
     * either way; what changes is that it sounds like being told where you stand. */
    text: `${count(agenda.obligations.length, 'check', 'checks')} outstanding: ${said.join(', ')}. ${start}${beyondSaid}`,
    detail: `${opener} ${worst.join('; ')}.${beyond}`,
    /* Shown, not spoken: the voice opens on the first question. */
    said: '',
  };
}

/** The cost of a turn, stated rather than hidden: this is somebody's machine doing arithmetic. */
const costLine = (agenda: Agenda): InterviewLine => ({
  from: 'engine',
  text: `Measured against ${count(agenda.influence.size, 'input', 'inputs')} that move something — `
    + `${agenda.runs} engine runs, ${Math.round(agenda.ms)} ms.`,
  /* A cost is read, not heard. */
  said: '',
});

/** Nothing left to ask: say which it is, because the two are different answers. */
function verdict(agenda: Agenda): InterviewLine {
  if (agenda.obligations.length === 0) {
    return { from: 'agent', text: 'Nothing outstanding — every check and every finding passes on this case.' };
  }
  const named = agenda.obligations.map((o) => `${o.label} (${o.status})`);
  const heard = agenda.obligations.slice(0, 3).map((o) => o.said);
  const rest = agenda.obligations.length - heard.length;
  return {
    from: 'agent',
    text: `No remaining input is measured to move the ${count(agenda.obligations.length, 'check', 'checks')} outstanding: ${rest > 0 ? `${heard.join(', ')} and ${count(rest, 'more', 'more')}` : spokenList(heard)}.`,
    detail: named.join('; '),
    said: `No remaining input moves the ${count(agenda.obligations.length, 'check', 'checks')} outstanding.`,
  };
}


const askLine = (question: Question): InterviewLine => ({
  from: 'gate',
  text: question.ask,
  ...(question.because ? { because: question.because } : {}),
  said: question.ask,
});

function event(state: Pick<Interview, 'started'>, fields: Omit<InterviewEvent, 'at'>): InterviewEvent {
  return { at: Math.round(performance.now() - state.started), ...fields };
}

/**
 * Open the conversation on a copy of the case.
 *
 * One agenda is paid for here, which is also what makes the opening worth hearing: the first
 * thing said is what this case actually owes, read off the engine, not a greeting.
 */
export function openInterview(inputs: ModelInputs): { state: Interview; lines: InterviewLine[] } {
  const started = performance.now();
  const agenda = openAgenda(inputs);
  const intake = opensUndefined(inputs);
  const question = following(inputs, agenda, new Set(), intake);
  const base: Interview = {
    inputs,
    agenda,
    asked: new Set(question ? [question.field.path] : []),
    question,
    misses: 0,
    intake,
    writes: [],
    events: [],
    closed: question === null,
    started,
  };
  const state: Interview = {
    ...base,
    events: [event(base, { kind: 'open', runs: agenda.runs, ms: agenda.ms })],
  };
  const lines: InterviewLine[] = [
    owedLine(agenda),
    /* The thresholds are on the screen in full; the voice says only that it holds to them. */
    { from: 'engine', text: policyStatement(inputs), said: '' },
  ];
  lines.push(question ? askLine(question) : verdict(agenda));
  return { state, lines };
}

/**
 * What comes next: a premise the case still lacks, else the heaviest measured question.
 *
 * The one place the order is decided, so the open, an answer and a skip cannot disagree about
 * it. The premises are put in their fixed order while the interview is an intake and the case
 * lacks them; the agenda takes over the moment none is owed.
 */
function following(inputs: ModelInputs, agenda: Agenda, asked: ReadonlySet<string>, intake: boolean): Question | null {
  return nextPremise(inputs, asked, intake, asked.size) ?? nextQuestion(agenda, { asked });
}

function write(inputs: ModelInputs, field: Field, value: Parsed['value']): ModelInputs {
  /* The liquid share is not stored: it is written as the two loads. */
  const premise = writePremise(inputs, field, value);
  if (premise) return premise;
  const section = (inputs as unknown as Record<string, Record<string, unknown>>)[field.section];
  return { ...inputs, [field.section]: { ...section, [field.key]: value } } as ModelInputs;
}

/** What the field holds now. Beside `write` because a correction has to know what it is undoing. */
function read(inputs: ModelInputs, field: Field): Parsed['value'] {
  const premise = readPremise(inputs, field);
  if (premise !== undefined) return premise;
  const section = (inputs as unknown as Record<string, Record<string, unknown>>)[field.section];
  return section?.[field.key] as Parsed['value'];
}

const ids = (obligations: readonly Obligation[]): Set<string> => new Set(obligations.map((o) => o.id));

/** What a write did to the agenda, in the engine's own terms. */
function moved(before: Agenda, after: Agenda): { settled: string[]; raised: string[] } {
  const was = ids(before.obligations);
  const now = ids(after.obligations);
  return {
    settled: [...was].filter((id) => !now.has(id)),
    raised: [...now].filter((id) => !was.has(id)),
  };
}

function label(agenda: Agenda, id: string): string {
  return agenda.obligations.find((o) => o.id === id)?.label ?? id;
}

/** What the obligation is called out loud; the id itself if the agenda has lost it. */
function saidOf(agenda: Agenda, id: string): string {
  return agenda.obligations.find((o) => o.id === id)?.said ?? id;
}

/** "a", "a and b", "a, b and c": a list the way it is said, not the way it is typed. */
function spokenList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Apply one answer and report what it did.
 *
 * The expensive half: a fresh agenda off the changed case. Paid once per answer, which is the
 * only moment the case can have changed.
 */
function applyWrite(
  state: Interview,
  /*
   * SEVERAL FIELDS, ONE RECOMPUTE.
   *
   * One sentence can settle more than one input, and running this once per field would cost an
   * agenda apiece and narrate each as its own turn. The writes are folded, the agenda is measured
   * once after all of them, and what the person hears is each figure read back, then ONE account
   * of what the lot of them moved - which is also the honest account, because settled and raised
   * are a property of the case before and after, not of any single write within.
   *
   * A one-field list behaves exactly as this did when it took one field, which is the property
   * every existing test and both golden sets check.
   */
  writes: ReadonlyArray<{ field: Field; parsed: Parsed }>,
  /*
   * What to say instead of reading the figure back. An undo is a write - the case has no history to
   * rewind - but "Right, 65%." is not what somebody who just said "scratch that" needs to hear, so
   * the caller can supply the sentence while the write itself goes the ordinary way.
   */
  ack?: string,
): { state: Interview; lines: InterviewLine[] } {
  const first = writes[0];
  if (first === undefined) return { state, lines: [] };
  const inputs = writes.reduce((acc, w) => write(acc, w.field, w.parsed.value), state.inputs);
  let agenda: Agenda;
  try {
    /* The panel measurement from the opening is carried rather than redone. It costs 2.5s
     * against the checks' 40ms, and a panel finding that turns on cost and price does not
     * move between one question and the next. Ids already settled are dropped on the way in,
     * so nothing stale is offered as a reason. */
    agenda = openAgenda(inputs, state.agenda.panel);
  } catch (error) {
    /*
     * A value the engine will not accept is a bad answer, not a broken conversation: the write
     * is dropped, the case is untouched, and the question stands.
     *
     * THE EXCEPTION'S OWN WORDS ARE LOGGED, NOT SAID. This line used to interpolate
     * `error.message`, so whatever any throw anywhere in the engine happened to say was printed
     * here and spoken aloud - a mistyped load on 30 Dec produced "3027-01-01 is more than
     * 200,000 working days after 2027-01-01", from src/pmo/calendar.ts, naming two dates the
     * person never typed. An exception message is written for somebody reading a stack trace.
     * It is the one kind of text that must never reach a voice interface.
     *
     * The diagnosis is not thrown away - it goes to the console with the path and the value,
     * which is more than the old line carried, because the old line had no idea which field it
     * was talking about.
     */
    console.error('[agent] the engine refused a write', {
      paths: writes.map((w) => w.field.path),
      values: writes.map((w) => w.parsed.value),
      said: writes.map((w) => w.parsed.spoken),
      error,
    });
    /* The whole batch is dropped together: a case half-written from one sentence is worse than
     * one not written at all, and the person said it as one thing. The refusal names the first
     * field, which is the one they said first. */
    return {
      state: { ...state, misses: state.misses + 1 },
      lines: [
        { from: 'agent', text: refusal(first.field, whatWouldWork(first.field)) },
        ...(state.question ? [askLine(state.question)] : []),
      ],
    };
  }

  const { settled, raised } = moved(state.agenda, agenda);
  const asked = new Set(state.asked);
  for (const w of writes) asked.add(w.field.path);

  /*
   * A question interrupted is not a question answered.
   *
   * Somebody asked for the shell cost who says "set the gearing to fifty five" has answered
   * neither — and the first version took the gearing, marked the shell asked, and moved on,
   * so the heaviest question in the conversation was lost to a side remark and could never
   * come back. It is put again, re-worded against the agenda as it now stands, where it
   * still moves something. The field was already in `asked`, so this reopens nothing: the
   * set still only grows and the conversation still terminates.
   */
  const answeredHere = new Set(writes.map((w) => w.field.path));
  const interrupted = state.question && !answeredHere.has(state.question.field.path)
    ? questionFor(agenda, state.question.field, state.asked.size)
    : null;

  let question = interrupted;
  if (!question) {
    question = following(inputs, agenda, asked, state.intake);
    if (question) asked.add(question.field.path);
  }

  const next: Interview = {
    ...state,
    inputs,
    agenda,
    asked,
    question,
    misses: 0,
    writes: [
      ...state.writes,
      ...writes.map((w) => ({
        path: w.field.path,
        value: w.parsed.value,
        spoken: w.parsed.spoken,
        was: read(state.inputs, w.field),
      })),
    ],
    /*
     * One event per field, because the audit is a record of what was WRITTEN and each of these is
     * a write. The move is recorded on the last of them only: settled and raised describe the one
     * recompute that covers the batch, and repeating them per field would count the same
     * clearance two or three times in anything that sums them.
     */
    events: [
      ...state.events,
      ...writes.map((w, i) =>
        event(state, {
          kind: 'write',
          path: w.field.path,
          value: w.parsed.value,
          settled: i === writes.length - 1 ? settled : [],
          raised: i === writes.length - 1 ? raised : [],
          runs: i === writes.length - 1 ? agenda.runs : 0,
          ms: i === writes.length - 1 ? agenda.ms : 0,
        }),
      ),
    ],
    closed: question === null,
  };

  const lines: InterviewLine[] = ack !== undefined
    ? [{ from: 'agent' as const, text: ack }]
    : writes.map((w) => ({
        from: 'agent' as const,
        text: acknowledge(w.parsed.spoken),
        said: '',
      }));

  /*
   * A DOUBT ABOUT THE FIGURE JUST WRITTEN, FROM THE MODEL'S OWN ADVICE.
   *
   * "Twenty years" answered to "how many months is the construction?" wrote 240 months and the
   * reply was "Got it - 240 months. That cleared 2 things." The band is in advice.ts and always
   * was - 9 to 48 months for a phase - and `adviseInputs` flags 240 every time it is asked.
   * Nobody asked. Taking dictation and reporting progress on a figure the model already
   * disbelieves is exactly the Q&A-engine behaviour this agent was rebuilt to stop being.
   *
   * It is said AFTER the acknowledgement and BEFORE the settled/raised line, which is the order
   * a person would use: hear the number back, hear the doubt, then hear what it moved.
   *
   * `adviseInputs` is pure - no clock, no randomness - so this costs the run nothing it was not
   * already paying and cannot make a deterministic agent non-deterministic. Only the field just
   * written is looked up: a conversation that reported every flagged input on every turn would
   * be the help-manual loop again.
   */
  const advice = adviseInputs(inputs);
  for (const w of writes) {
    const flagged = adviceFor(advice, w.field.section, w.field.key);
    if (flagged !== undefined) {
      const text = doubt(flagged, w.parsed.spoken, state.asked.size, inviteFor(w.field));
      /* A value the run cannot carry has to be heard; a value merely outside the band is shown. */
      lines.push({ from: 'agent', text, said: text.startsWith('That value stops the run') ? text : '' });
    }
  }
  /*
   * The whole reason answering is worth doing, stated in the engine's terms. "Nothing moved"
   * is said as plainly as a clearance: a reader who cannot tell the two apart is being
   * managed rather than informed.
   */
  if (settled.length > 0 || raised.length > 0) {
    /*
     * SAID SHORT, SHOWN IN FULL.
     *
     * This used to read every check title out loud, in quotation marks, one after another -
     * a single answer could produce ten of them, which is unbearable spoken and barely
     * better on screen. Nothing is hidden: the exact titles move to the `because` line the
     * panel already renders underneath, which is where the opening line has always put its
     * detail. The headline says how many and what they were ABOUT, which is what somebody
     * wants to hear before deciding whether to look.
     */
    const cleared = settled.map((id) => label(state.agenda, id));
    const opened = raised.map((id) => label(agenda, id));
    const clearedSaid = settled.map((id) => saidOf(state.agenda, id));
    const openedSaid = raised.map((id) => saidOf(agenda, id));
    /* Two get named. "the cooling and 1 other side of it" is a count standing in for a word
     * it already had room to say, which is the machine voice creeping back in. */
    const about = (names: readonly string[]): string => {
      if (names.length <= 2) return spokenList(names);
      return `${names[0]}, ${names[1]} and ${names.length - 2} other${names.length > 3 ? 's' : ''}`;
    };
    const parts: string[] = [];
    if (cleared.length > 0) parts.push(`Cleared ${count(cleared.length, 'check', 'checks')}: ${about(clearedSaid)}.`);
    if (opened.length > 0) parts.push(`Opened ${count(opened.length, 'check', 'checks')}: ${about(openedSaid)}.`);
    lines.push({
      from: 'engine',
      text: parts.join(' '),
      said: '',
      /* The precise titles, for the reader who wants them. Unquoted: a semicolon list reads
       * as a list, where quotation marks round every item read as a transcript. */
      detail: [
        cleared.length > 0 ? `Cleared: ${cleared.join('; ')}.` : '',
        opened.length > 0 ? `Opened: ${opened.join('; ')}.` : '',
      ].filter((t) => t !== '').join(' '),
    });
  } else {
    lines.push({ from: 'engine', text: 'No check moved.', said: '' });
  }
  lines.push(question ? askLine(question) : verdict(agenda));
  return { state: next, lines };
}

/** Give up on the current question and take the next one. */
function moveOn(state: Interview, kind: 'skip' | 'miss', text: string): { state: Interview; lines: InterviewLine[] } {
  const asked = new Set(state.asked);
  if (state.question) asked.add(state.question.field.path);
  const question = following(state.inputs, state.agenda, asked, state.intake);
  if (question) asked.add(question.field.path);
  const next: Interview = {
    ...state,
    asked,
    question,
    misses: 0,
    events: [...state.events, event(state, { kind, path: state.question?.field.path, runs: 0, ms: 0 })],
    closed: question === null,
  };
  return {
    state: next,
    lines: [{ from: 'agent', text }, question ? askLine(question) : verdict(state.agenda)],
  };
}

/**
 * One turn of the conversation.
 *
 * Order matters and is the whole of the routing rule: a halt, then a skip, then a field named
 * in the utterance itself, then the answer to the question that was asked, then a miss.
 *
 * **Why a named field outranks the question asked.** The first version had it the other way,
 * on the reasoning that "sixty five" should answer what was asked rather than hunt for
 * something to attach itself to. It does — but "set the gearing to fifty five per cent",
 * asked about the colocation price, was read as a price of fifty-five dollars and written as
 * one. A sentence that names its field is an instruction, not an answer, and reading it as an
 * answer writes a figure into the wrong input with a read-back that looks perfectly correct.
 * A bare figure names nothing, so it still answers the question on the table.
 */
export function respond(state: Interview, utterance: string): { state: Interview; lines: InterviewLine[] } {
  const said = utterance.trim();
  if (!said || state.closed) return { state, lines: [] };

  if (wantsStopped(said)) {
    return {
      state: {
        ...state,
        closed: true,
        question: null,
        events: [...state.events, event(state, { kind: 'close', runs: 0, ms: 0 })],
      },
      lines: [{ from: 'agent', text: 'Stopping there.' }, verdict(state.agenda)],
    };
  }

  if (state.question && wantsSkipped(said)) {
    return moveOn(state, 'skip', `Left ${state.question.field.name} as it is.`);
  }

  /*
   * A QUESTION IS NOT AN ANSWER.
   *
   * "does it clear fifteen per cent?" used to write `commercial.priceUsdPerKwMonth = 15` and read
   * it back as though it had been dictated. Somebody asking about their case had a figure put into
   * it - the wrong-figure class once more, and the worst of them, because every other instance at
   * least came from a sentence that was setting something.
   *
   * Placed before the correction branch on purpose: "actually, what's the IRR?" is a question, and
   * the marker in front of it does not make it a correction.
   *
   * Two of these can be answered from what the agenda and the writes already hold, so they are. The
   * rest get an honest refusal that says what it CAN do - "I didn't catch a number in that" was not
   * merely unhelpful here, it was false: nothing numeric was missing, and the person was not
   * answering.
   */
  if (asksAQuestion(said)) {
    if (asksWhatIsOwed(said)) {
      return { state, lines: [owedLine(state.agenda), ...(state.question ? [askLine(state.question)] : [])] };
    }
    if (asksWhy(said) && state.question) {
      return { state, lines: [{ from: 'agent', text: whyAsking(state.question, (id) => label(state.agenda, id)) }, askLine(state.question)] };
    }
    if (asksWhatIsSet(said)) {
      return { state, lines: [{ from: 'agent', text: whatIsSet(state.writes) }, ...(state.question ? [askLine(state.question)] : [])] };
    }
    return {
      state,
      lines: [{ from: 'agent', text: cannotAnswer() }, ...(state.question ? [askLine(state.question)] : [])],
    };
  }

  /*
   * PUTTING RIGHT THE FIGURE JUST GIVEN.
   *
   * "set the gearing to 65" ... "Got it - 65%" ... "and the colocation price?" ... "actually make
   * that 55" meant the gearing, and before this the 55 went to the PRICE - a figure nobody gave for
   * a field nobody mentioned, which is the defect #138 was about arriving by a different road.
   * #138's guard cannot see it: that one fires when somebody names another field, and a correction
   * names none. It points backwards.
   *
   * Two shapes, and the difference is whether a figure came with it:
   *   with a figure    - "actually make that 55" - the last field written takes the new value.
   *   without one      - "scratch that", "actually, no" - the last write is undone, back to what
   *                      the field held before, which is why `was` is recorded at write time.
   *
   * Both go through `applyWrite`, so the agenda, the events and the read-back are the same
   * machinery as any other write. An undo IS a write: the case has no history to rewind, and
   * pretending otherwise would leave the ledger claiming a figure that is no longer there.
   */
  const correcting = correctsLastWrite(said, state.question?.field.kind);
  const lastWrite = state.writes[state.writes.length - 1];
  if (correcting && lastWrite !== undefined) {
    const field = fieldAt(lastWrite.path);
    if (field) {
      const replacement = parseAnswer(field, said);
      if (replacement) return applyWrite(state, [{ field, parsed: replacement }]);
      if (!undoesLastWrite(said)) {
        /* A marker with no figure and no undo word - "actually..." trailing off. Ask rather than
         * guess which of the two they meant. */
        return {
          state,
          lines: [
            { from: 'agent', text: putRight(lastWrite.spoken) },
            ...(state.question ? [askLine(state.question)] : []),
          ],
        };
      }
      const back: Parsed = { value: lastWrite.was, spoken: `${field.name} back to ${readBack(field, lastWrite.was)}` };
      return applyWrite(state, [{ field, parsed: back }], undone(field, valueSaid(field, lastWrite.was)));
    }
  }

  /*
   * SEVERAL FIELDS IN ONE SENTENCE.
   *
   * Describing a case is how a person opens, and taking one field out of it was the behaviour
   * behind "That didn't shift anything - the case owes exactly what it did before" in answer to
   * "I need a twenty megawatt liquid cooled hall in Dubai, seventy per cent gearing, eight year
   * tenor...". The app's own guard teaches a two-field sentence - "9,000 here and 1,000 on the air
   * side" - so this is not an exotic phrasing, it is the one being invited.
   *
   * Only at TWO OR MORE, and only where each value sits in its own clause: `parseNamedWrites` has
   * no whole-utterance fallback for exactly that reason. One field keeps going through
   * `parseNamedWrite` below, fallback and all, so nothing that read before reads differently.
   */
  const several = parseNamedWrites(said);
  if (several.length >= 2) {
    const anyThreshold = several.some((w) => isThreshold(w.field.path));
    const note = anyThreshold
      ? { from: 'agent' as const, text: CRITERION_NOTE, said: '' }
      : null;
    const applied = applyWrite(state, several);
    return { state: applied.state, lines: note ? [note, ...applied.lines] : applied.lines };
  }

  /* A field the utterance names itself, where that is not the one being asked about. Where
   * it IS, the answer path below handles it and says the same thing. */
  const named = parseNamedWrite(said);
  if (named && named.field.path !== state.question?.field.path) {
    /*
     * A threshold somebody names is theirs to set, and the ledger line says who set it. The
     * driver still never proposes one — the rule is about whose idea it was.
     */
    const note = isThreshold(named.field.path)
      ? { from: 'agent' as const, text: CRITERION_NOTE, said: '' }
      : null;
    const applied = applyWrite(state, [named]);
    return { state: applied.state, lines: note ? [note, ...applied.lines] : applied.lines };
  }

  /*
   * A FIGURE OFFERED TO ONE FIELD IS NOT OFFERED TO ANOTHER - AND THIS HAS TO COME FIRST.
   *
   * Something named a field and the value did not read for it: "set the electrical redundancy to
   * 2", where 2 is not one of N, N+1, 2N. My first attempt put this AFTER the answer path and the
   * test caught it in one run - the standing question was the contract price, so the answer path
   * took the 2 and said "Got it - 2 dollars per kW-month." The same mis-write by a longer route,
   * and a worse one, because that reply sounds like success.
   *
   * Naming a field is a statement about WHICH field, so it settles the target before the standing
   * question gets a say. Only when the named field is not the one being asked - where it is, the
   * answer path below says this anyway.
   */
  const meant = namedFieldFor(said);
  if (meant && state.question && meant.path !== state.question.field.path) {
    return {
      state: { ...state, misses: state.misses + 1 },
      lines: [{ from: 'agent', text: missLine(meant) }, askLine(state.question)],
    };
  }

  if (state.question) {
    const answer = parseAnswer(state.question.field, said);
    if (answer) return applyWrite(state, [{ field: state.question.field, parsed: answer }]);
  }

  if (state.misses + 1 > MAX_MISSES && state.question) {
    return moveOn(state, 'miss', `Let's come back to ${state.question.field.name} — I'll move on for now.`);
  }

  return {
    state: {
      ...state,
      misses: state.misses + 1,
      events: [
        ...state.events,
        event(state, { kind: 'miss', path: state.question?.field.path, said: utterance, runs: 0, ms: 0 }),
      ],
    },
    lines: [
      {
        from: 'agent',
        text: state.question ? missLine(state.question.field) : 'I could not read a value in that.',
      },
      ...(state.question ? [askLine(state.question)] : []),
    ],
  };
}

/** What the interview changed, for the adopt line and the handover. */
export function changesMade(state: Interview): readonly string[] {
  return state.writes.map((w) => `${fieldAt(w.path)?.name ?? w.path} = ${String(w.value)}`);
}

/**
 * Whether an event begins a turn, as opposed to continuing one.
 *
 * One sentence can settle several inputs. Each is its own `write` event, because the audit is a
 * record of what was written and each of them was written - but the agenda is recomputed ONCE for
 * the batch, so only the last of them carries `runs`. That makes the recompute the marker for
 * where one utterance ends and the next begins, without threading a turn counter through state
 * that two separate counters would then have to agree about.
 *
 * A skip or a miss is a turn with no recompute, so each counts on its own.
 */
export function isTurnStart(e: InterviewEvent): boolean {
  if (e.kind === 'skip' || e.kind === 'miss') return true;
  return e.kind === 'write' && e.runs > 0;
}

/**
 * The cost of the whole conversation, for the ledger's cost line.
 *
 * A TURN IS WHAT THE PERSON SAID, NOT WHAT IT WROTE. These counted write events, which was exact
 * while one sentence could only ever settle one field. Now that "nine thousand on the liquid side
 * and a thousand on the air side" writes two, the same count read "2 answered - 2 turns" for one
 * sentence, and the cost line is a claim about the conversation rather than about the inputs.
 *
 * `isTurnStart` keys on the recompute: a batch is measured once, so only its last write carries
 * `runs`, and the writes before it are continuations of the same thing somebody said. A skip or a
 * miss is a turn with no recompute at all, so each of those counts on its own.
 */
export function cost(state: Interview): { runs: number; ms: number; turns: number } {
  return {
    runs: state.events.reduce((t, e) => t + e.runs, 0),
    ms: Math.round(state.events.reduce((t, e) => t + e.ms, 0)),
    turns: state.events.filter(isTurnStart).length,
  };
}

export { costLine, owedLine };
