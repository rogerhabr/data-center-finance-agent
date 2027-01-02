/**
 * What to ask next, and why — decided by the case, not by a model.
 *
 * Rodge asked whatever came next in a script, which is why it read as a Q&A engine: the
 * questions had no relationship to whether the case was any good, so answering them changed
 * nothing anybody could see, and running out of script was indistinguishable from finishing.
 *
 * This driver asks the question whose answer would settle the most of what the case still
 * owes. It does not invent that list. The platform already carries a machine-readable model
 * of its own intent — forty engine checks, forty-two discipline findings, and ten financing
 * criteria the repo itself calls policy rather than assumption — and the outstanding ones are
 * the agenda. A question that would move nothing is not asked.
 *
 * **Why this cannot loop.** The old help path repeated because nothing about asking a
 * question changed the state that chose the next one. Here the chosen field is removed from
 * the askable set the moment it is asked, whatever the answer was, so the set strictly
 * shrinks every turn and the conversation terminates in at most `ASKABLE.length` questions.
 * A repeat is therefore an invariant violation a test can catch, not a prompt to tune.
 *
 * **Why influence is measured, not listed.** Which inputs move which check is a property of
 * the engine, and a table of it would be wrong within a month — the thirty-field settable
 * table already proved that. So the driver perturbs the field and re-runs: whatever changes
 * status, it moves. The same reasoning the region-seeded set uses.
 *
 * **What it perturbs against, and why that is not everything.** Measured on this machine:
 * `runModel` 4.4ms, `runChecks` 2.4ms, `runPanel` 100.1ms — the panel sweeps ten scenarios for
 * its contests and runs private equity, procurement, TARPs and the baseline besides. Probing a
 * hundred and thirteen fields against the panel is twenty-four seconds a question, which is
 * not a conversation. So influence is measured against the forty engine checks, which are the
 * financing tests the owner's criteria are written in, and the panel runs ONCE a turn to put
 * its findings on the agenda and give its verdict. A panel finding that no engine check
 * shadows is therefore reported but not driven — recorded as a deliberate skip in
 * AGENT_AUDIT.md, to be paid for if a golden case shows a question going missing because of it.
 *
 * **Cost.** One agenda is 1 panel run plus roughly 230 engine runs: about 1.7 seconds, once
 * per turn, not once per question. `nextQuestion` itself is a lookup.
 *
 * **The one thing it will not do.** It never offers a THRESHOLD as the way to settle a failing
 * check. "Your DSCR fails" answered by "shall we lower the covenant?" is not a case that
 * improved, it is a test that was moved — the Kuwait failure wearing a different hat.
 *
 * A threshold is not just the `criteria` section. The first run of this driver offered
 * `finance.dscrCovenant` as the eighth-best answer to "Minimum DSCR above covenant", which is
 * the bar that check reads on line 691, sitting in `finance` rather than `criteria` and so
 * passing a section test. `finance.distributionLockup` is here for the same reason by a
 * different route: switching the trap off does not make the lockup test pass, it makes it
 * vacuous. The thresholds stay fully NAMEABLE — somebody who wants a 1.25 covenant says so and
 * gets it, with a ledger entry — they are simply never the agent's own idea.
 *
 * **Policy is stated, not interrogated.** An earlier version opened by asking all ten criteria
 * one at a time, which is a form with a microphone attached. The house defaults are already
 * the owner's policy, so they are read back in one line by `policyStatement` and changed only
 * if somebody says so.
 */
import { because, nudge, question } from './phrasing.js';
import { runChecks } from '../engine/checks.js';
import { runModel } from '../engine/model.js';
import { runPanel } from '../agents/panel.js';
import type { Discipline, FindingStatus } from '../agents/types.js';
import type { ModelInputs } from '../engine/types.js';
import { ASKABLE, FIELD_BY_PATH, type Field } from './fieldMap.js';
import { spokenName } from './said.js';

/** One thing the case still owes, as the platform itself reports it. */
export interface Obligation {
  /** A real check or finding id. Never composed here. */
  id: string;
  /** The title the platform prints: exact, for the eye. */
  label: string;
  /** What it is called out loud: derived from the title, for the ear. See `said.ts`. */
  said: string;
  status: Owed;
  owner: Discipline | 'engine';
  detail: string;
}

/**
 * The three ways a case can owe something.
 *
 * `untestable` was missing from the first version and it cost the whole opening. A new
 * project starts empty, every engine check on an empty case reports `untestable` rather than
 * failing, and the driver measured influence only against checks that were failing or
 * warning — so on the one case every reader starts from, the measurable set was empty, no
 * field was probed, and the interview opened by saying there was nothing left to ask. The
 * emptiest case in the app produced the shortest conversation.
 *
 * It is weighted between the two for a reason: a failing check is a case that does not
 * stand, and an untestable one is a case that cannot be judged at all. The second is worse
 * than a warning and is not yet a verdict.
 */
export type Owed = 'fail' | 'warn' | 'untestable';

export interface Question {
  field: Field;
  /** The question, and nothing else: what is said. */
  ask: string;
  /** Why it is asked, and the measured direction: shown, never spoken. */
  because: string;
  /** Obligations this field was measured to move. Empty only for a policy question. */
  settles: readonly string[];
  /** Higher is more worth asking. Failures count for more than warnings. */
  weight: number;
  /**
   * 'case': it exists because it was measured to move something. 'premise': it defines the
   * case before anything can be measured, asked first and in a fixed order by `intake.ts`.
   * Policy is neither: it is stated, not asked.
   */
  kind: 'case' | 'premise';
}

/**
 * A bar the checks are judged against, which the driver must never propose moving.
 *
 * Named by convention plus two exceptions, and asserted by test rather than trusted: every
 * `criteria` field, anything whose key ends in `Covenant`, and the distribution lockup switch.
 */
export function isThreshold(path: string): boolean {
  const [section, key] = path.split('.');
  return section === 'criteria' || /Covenant$/.test(key) || path === 'finance.distributionLockup';
}

/** The thresholds, read back in one line so policy is stated rather than interrogated. */
export function policyStatement(inputs: ModelInputs): string {
  const c = inputs.criteria;
  /* Said as somebody telling you the rules they are working to, not as a header and a list.
   * The figures are untouched - this is the bar the whole conversation is judged against. */
  return `I'm holding it to your numbers — ${c.lockupDscr.toFixed(2)}x lockup DSCR, ${c.minIcr.toFixed(2)}x ICR, `
    + `${c.minLlcr.toFixed(2)}x LLCR, gearing capped at ${c.maxGearingPct}%, `
    + `equity return floored at ${c.minEquityIrrPct}% and development yield at ${c.minDevelopmentYieldPct}%. `
    + `Tell me if any of those should move.`;
}

/** A failure is worth three warnings: a warn is a view, a fail is a case that does not stand. */
const WEIGHT: Record<Owed, number> = { fail: 3, untestable: 2, warn: 1 };

const owed = (status: FindingStatus): status is Owed =>
  status === 'fail' || status === 'warn' || status === 'untestable';

/**
 * Progress, which is not the same ordering as urgency.
 *
 * `WEIGHT` above ranks how badly a case needs an obligation dealt with, and there a failure
 * outranks an untestable check: a case that does not stand is more pressing than one nobody
 * can judge. This ranks something different — whether a probe moved a check the right way —
 * and there the order inverts at the bottom. A verdict you do not like is further along than
 * no verdict at all, so `untestable -> fail` is progress and `fail -> untestable` is not.
 *
 * Keeping them apart matters because the first version had only one comparison, `after !==
 * before`, which is direction-blind: a field that turned a passing check into a failing one
 * measured as influence exactly like a field that fixed one. The agent then asked, in good
 * faith, the question whose answer would break the case, and said it would settle the very
 * obligation it was about to raise. Measured over four regions, answering its questions made
 * three of them owe six more things than they started with.
 */
const TOWARD_A_VERDICT: Record<FindingStatus, number> = { pass: 0, note: 0, warn: 1, fail: 2, untestable: 3 };

/** Whether a probe moved this check the right way. Absent either side says nothing. */
const helps = (before: FindingStatus | undefined, after: FindingStatus | undefined): boolean =>
  before !== undefined && after !== undefined && TOWARD_A_VERDICT[after] < TOWARD_A_VERDICT[before];

/**
 * Where every engine check stands. The cheap measurement: 6.8ms, so it can run in a loop.
 *
 * Panel findings are deliberately not here — see the header. They reach the agenda through
 * `openAgenda`, which pays for the panel once.
 */
export function statuses(inputs: ModelInputs): Map<string, FindingStatus> {
  const out = new Map<string, FindingStatus>();
  for (const c of runChecks(inputs, runModel(inputs))) out.set(`check:${c.id}`, c.status);
  return out;
}

/** Failures first, then warnings, then by id — a stable agenda is a reviewable one. */
const bySeverity = (x: Obligation, y: Obligation) =>
  WEIGHT[y.status] - WEIGHT[x.status] || x.id.localeCompare(y.id);

/** What the case owes: every check and finding standing at fail or warn. One panel run. */
/**
 * Where every panel finding stands. 100ms a call against `statuses`' 3.4ms, because it runs
 * the whole model, the private-equity view and every contest between the disciplines.
 *
 * That 30x is the entire reason panel findings were left out of the influence measurement, and
 * why they are measured here for a shortlist rather than for all 113 askable fields: probing
 * the full set would be about half a minute of arithmetic per turn.
 */
function panelStatuses(inputs: ModelInputs): Map<string, FindingStatus> {
  const out = new Map<string, FindingStatus>();
  for (const a of runPanel(inputs, runModel(inputs)).agents) {
    for (const f of a.findings) out.set(`${a.discipline}:${f.id}`, f.status);
  }
  return out;
}

/**
 * How many fields get their panel influence measured, at ~0.2s each.
 *
 * The conversation asks about five fields on a typical case, and this is the shortlist it
 * draws from, so the fields it will actually put are covered. It is an approximation and
 * stated as one: a field outside the shortlist may move a panel finding and not be credited.
 * The alternative is honest about nothing and costs thirty seconds.
 */
const PANEL_SHORTLIST = 6;

export function obligations(inputs: ModelInputs): Obligation[] {
  const results = runModel(inputs);
  const out: Obligation[] = [];
  for (const c of runChecks(inputs, results)) {
    if (owed(c.status)) {
      out.push({ id: `check:${c.id}`, label: c.label, said: spokenName(c.id, c.label), status: c.status, owner: 'engine', detail: c.detail });
    }
  }
  /*
   * A discipline owns the engine checks in its field and re-reports them, so "Minimum DSCR
   * above covenant" arrived twice — once as `check:` and once as `financial:` — and a field
   * that moved it counted the weight of two obligations for settling one. The engine's copy is
   * kept because it is the test; the panel's is the reporter.
   */
  const already = new Set(out.map((o) => o.label));
  for (const a of runPanel(inputs, results).agents) {
    for (const f of a.findings) {
      if (owed(f.status) && !already.has(f.label)) {
        already.add(f.label);
        out.push({ id: `${a.discipline}:${f.id}`, label: f.label, said: spokenName(f.id, f.label), status: f.status, owner: a.discipline, detail: f.detail });
      }
    }
  }
  return out.sort(bySeverity);
}

/** The values to try for a field, to see what it moves. Two probes at most, for cost. */
function probes(field: Field, current: unknown): unknown[] {
  if (field.kind === 'boolean') return [!current];
  if (field.kind === 'option') {
    return Object.keys(field.options ?? {}).filter((v) => v !== String(current)).slice(0, 2);
  }
  if (field.kind === 'text') return [];
  const n = typeof current === 'number' ? current : 0;
  /* A proportional nudge both ways, because a check can bind from either side — a gearing
   * can be too high for the covenant and too low for the return. Zero and null need an
   * absolute probe, since 80% of nothing is nothing and would measure no influence at all. */
  const out: unknown[] = n === 0 ? [1, 10] : [n * 0.8, n * 1.25];
  if (field.nullable && current !== null) out.push(null);
  return out;
}

function write(inputs: ModelInputs, field: Field, value: unknown): ModelInputs {
  const section = (inputs as unknown as Record<string, Record<string, unknown>>)[field.section];
  return {
    ...inputs,
    [field.section]: { ...section, [field.key]: value },
  } as ModelInputs;
}

/** Which way the probe that helped most went, relative to what the case holds now. */
export type Direction = 'lower' | 'higher' | 'different';

/**
 * What the agenda learned about how to answer a field, not just which field to ask.
 *
 * `from` is carried rather than re-read off the inputs, because the question is composed from
 * the agenda and the agenda is a measurement of one case. Reading the value again later would
 * let the sentence quote a figure the probe never saw.
 */
export interface Hint {
  way: Direction;
  from: number | null;
}

/** The direction a probe represents. Anything not on a number line is simply `different`. */
function directionOf(field: Field, current: unknown, probe: unknown): Direction {
  if (field.kind !== 'number' || typeof current !== 'number' || typeof probe !== 'number') return 'different';
  return probe < current ? 'lower' : 'higher';
}

/**
 * How a question is put. Deterministic: no model writes the agenda's wording.
 *
 * The direction is in the sentence because the agent already measured it and withholding it
 * made the conversation actively harmful. It probes each field both ways and knows which way
 * clears the check; the first version then asked a bare "what is X?", so an honest answer had
 * even odds of going the wrong way. Measured over four cases, that cost six net obligations
 * each on three of them. Saying "lower is what clears it" is not proposing the figure — the
 * reader still supplies it, and a threshold is still never offered at all.
 */
/**
 * The sentence said out loud.
 *
 * It holds the same four facts the old one did - which field, what it would settle, how many
 * other things it touches, and which way the figure wants to move - and lets `phrasing.ts`
 * choose the words. The ORDER moves as well as the wording: sometimes the reason leads and
 * the question lands after it, which is how somebody actually asks when they want an answer
 * rather than a form filled in.
 */
function sentence(
  field: Field,
  settles: readonly Obligation[],
  hint: Hint | undefined,
  seed: number,
): { ask: string; because: string } {
  const ask = question(field, seed);
  if (settles.length === 0) return { ask, because: '' };
  const worst = settles[0];
  const why = because(worst.status, worst.said);
  /* Only where the case holds a figure to be relative to. On an empty case "lower than
   * nothing" is nonsense, so the question stands on its own. */
  const told =
    hint && (hint.way === 'lower' || hint.way === 'higher') && hint.from !== null && hint.from !== 0
      ? ` ${nudge(hint.from, hint.way)}`
      : '';
  /*
   * The question lands LAST. Always.
   *
   * The listener's turn comes the moment the sentence stops, so whatever they are being
   * asked for should be the last thing they heard. The previous version led with the reason
   * on every third question and otherwise put the question first with the reason and the
   * nudge after it, on the theory that leading with the reason every time would become a
   * tic. Measured on the Dubai case, that meant the voice kept talking after it had asked in
   * four gate lines out of six: "Where does the electrical land, per megawatt? It's what
   * settles the return. It touches one other thing too." The person starts answering and
   * the voice is still going. The variety belongs in the words, which `phrasing.ts` already
   * rotates by seed, not in where the question sits.
   */
  /*
   * His ruling, 2027-01-02: the agent asks for the inputs and adds nothing. The reason and the
   * direction are measured facts, so they stay on the screen for whoever opens the text; the
   * voice says the question alone.
   */
  return { ask, because: `${why}${told}` };
}

export interface DriverState {
  /** Field paths already put to the reader, whatever they answered. Only grows. */
  asked: ReadonlySet<string>;
}

/**
 * Everything expensive, done once.
 *
 * Separated from `nextQuestion` because the first version measured the whole engine inside
 * the question loop: a hundred and thirteen fields re-probed for every question asked, which
 * on the full askable set is about forty-five minutes of arithmetic to hold one conversation.
 * The measurement belongs to the TURN, not to the question — the case only changes when
 * somebody answers something.
 */
export interface Agenda {
  /** What the case owes, failures first. */
  obligations: readonly Obligation[];
  /** Field path -> the obligation ids it was measured to move. */
  influence: ReadonlyMap<string, readonly string[]>;
  /** Field path -> how to answer it, where probing found a direction that clears. */
  hints: ReadonlyMap<string, Hint>;
  /**
   * Obligation ids no input on the map was measured to move.
   *
   * Reported rather than left silent. Four of the seven panel obligations on a real Dubai
   * case cannot be moved by ANY of the 113 inputs, because they are not about the model at
   * all: an empty procurement list, no baseline programme, a basis nobody has quoted, a fund
   * with no cashflow history. A conversation about model inputs cannot settle those, and
   * finishing without saying so leaves the reader to assume the silence means they passed.
   */
  unreachable: readonly string[];
  /**
   * The panel half of the influence map, kept separately so it can be carried.
   *
   * It costs 2.5s to measure and the checks cost 40ms, so it is measured once per
   * CONVERSATION rather than once per turn. The same reasoning that moved the check
   * measurement out of the question loop and into the turn moves this one out of the turn and
   * into the conversation: 30x the price, and panel findings that turn on cost and price
   * move far more slowly than the question being asked.
   */
  panel: ReadonlyMap<string, readonly string[]>;
  /** Engine runs this agenda cost, for the run ledger's cost line. */
  runs: number;
  /** Milliseconds spent measuring. */
  ms: number;
}

export function openAgenda(inputs: ModelInputs, carry?: ReadonlyMap<string, readonly string[]>): Agenda {
  const started = performance.now();
  const list = obligations(inputs);
  const agendaIds = new Set(list.map((o) => o.id));
  const base = statuses(inputs);
  let runs = 2;
  const influence = new Map<string, readonly string[]>();
  const hints = new Map<string, Hint>();
  const panel = new Map<string, readonly string[]>();
  /* Only the engine's own checks can be measured cheaply, so only they are probed. A panel
   * finding stays on the agenda and out of the influence map; `nextQuestion` therefore never
   * claims a field settles one. */
  const measurable = new Set([...agendaIds].filter((id) => id.startsWith('check:')));
  if (measurable.size > 0) {
    for (const field of ASKABLE) {
      if (isThreshold(field.path)) continue;
      const current = (inputs as unknown as Record<string, Record<string, unknown>>)[field.section]?.[field.key];
      const moved = new Set<string>();
      let bestNet = 0;
      let bestWay: Direction | null = null;
      for (const value of probes(field, current)) {
        runs += 1;
        let after: Map<string, FindingStatus>;
        try {
          after = statuses(write(inputs, field, value));
        } catch {
          /* A probe outside what the engine accepts says nothing about the field, and must
           * not take the conversation down with it. Skip the probe, keep the field. */
          continue;
        }
        const cleared = [...measurable].filter((id) => helps(base.get(id), after.get(id)));
        /* Harm is counted over EVERY check, not just the ones on the agenda. A check that
         * passes today is not an obligation, so it was outside `measurable` and breaking it
         * was invisible: the probe reported what it cleared and never what it cost. That is
         * how a field could be offered as the answer to three failures while quietly turning
         * five passing checks into new ones. */
        const broken = [...base.keys()].filter((id) => helps(after.get(id), base.get(id)));
        const net = cleared.length - broken.length;
        for (const id of cleared) moved.add(id);
        /* The direction worth telling the reader is the one that leaves the case best off on
         * net, not the one that clears the most. A tie keeps the first, the downward probe. */
        if (net > bestNet) {
          bestNet = net;
          bestWay = directionOf(field, current, value);
        }
      }
      /* A field only reaches the agenda if some probe left the case better off on net. One
       * that clears three and breaks five is not an answer to anything, however much it
       * moves. */
      if (moved.size > 0 && bestWay) {
        influence.set(field.path, [...moved].sort());
        hints.set(field.path, { way: bestWay, from: typeof current === 'number' ? current : null });
      }
    }

    /*
     * The panel, for the shortlist only.
     *
     * A panel obligation used to be unreachable by construction: `measurable` admitted only
     * `check:` ids, so a case whose remaining failures were a thin covenant cushion and a
     * development spread had nothing the driver could offer, however many inputs moved them.
     * Measured on Dubai, three of the seven outstanding panel findings move under ordinary
     * cost and price inputs. They are reachable now; the other four are not reachable by
     * anything, and `unreachable` says so rather than leaving them silent.
     */
    const panelOwed = [...agendaIds].filter((id) => !id.startsWith('check:'));
    if (carry) {
      /* Already measured for this conversation. Only ids still outstanding are carried, so a
       * panel finding that has since been settled cannot go on being offered as a reason. */
      for (const [path, ids] of carry) {
        const live = ids.filter((id) => agendaIds.has(id));
        if (live.length > 0) {
          panel.set(path, live);
          influence.set(path, [...new Set([...(influence.get(path) ?? []), ...live])].sort());
        }
      }
    } else if (panelOwed.length > 0) {
      const shortlist = [...influence.keys()]
        .map((path) => ({
          path,
          weight:
            questionFor({ obligations: list, influence, hints, unreachable: [], panel, runs, ms: 0 }, FIELD_BY_PATH.get(path)!)
              ?.weight ?? 0,
        }))
        .sort((a, b) => b.weight - a.weight)
        .slice(0, PANEL_SHORTLIST);
      const basePanel = panelStatuses(inputs);
      runs += 1;
      for (const { path } of shortlist) {
        const field = FIELD_BY_PATH.get(path);
        if (!field) continue;
        const current = (inputs as unknown as Record<string, Record<string, unknown>>)[field.section]?.[field.key];
        const gained = new Set<string>();
        for (const value of probes(field, current)) {
          runs += 1;
          let after: Map<string, FindingStatus>;
          try {
            after = panelStatuses(write(inputs, field, value));
          } catch {
            continue;
          }
          const cleared = panelOwed.filter((id) => helps(basePanel.get(id), after.get(id)));
          const broken = [...basePanel.keys()].filter((id) => helps(after.get(id), basePanel.get(id)));
          /* Same net rule as the checks: clearing two panel findings while breaking three is
           * not an answer. */
          if (cleared.length - broken.length > 0) for (const id of cleared) gained.add(id);
        }
        if (gained.size > 0) {
          panel.set(path, [...gained].sort());
          influence.set(path, [...new Set([...(influence.get(path) ?? []), ...gained])].sort());
        }
      }
    }
  }

  const reached = new Set<string>();
  for (const ids of influence.values()) for (const id of ids) reached.add(id);
  const unreachable = list.map((o) => o.id).filter((id) => !reached.has(id));
  return { obligations: list, influence, hints, unreachable, panel, runs, ms: performance.now() - started };
}

/**
 * The next question, or null when the case owes nothing this driver can ask about.
 *
 * A lookup over an agenda already measured, so it is free to call. Null is the terminal state
 * and a real one: every outstanding obligation is settled, or unreachable by any input the
 * reader has left to give. The caller reads the verdict there rather than inventing a question.
 */
export function nextQuestion(agenda: Agenda, state: DriverState): Question | null {
  if (agenda.obligations.length === 0) return null;
  let best: Question | null = null;
  for (const field of ASKABLE) {
    if (state.asked.has(field.path)) continue;
    const candidate = questionFor(agenda, field, state.asked.size);
    if (candidate && (!best || candidate.weight > best.weight)) best = candidate;
  }
  return best;
}

/**
 * The question for one named field against this agenda, or null where it would move nothing.
 *
 * Separated from the search because a question that was asked and then interrupted has to be
 * put again, and putting the old sentence back would quote an agenda that no longer holds.
 * Asked once, the field stays in `asked` either way, so this cannot reopen the search.
 */
export function questionFor(agenda: Agenda, field: Field, seed = 0): Question | null {
  /* A threshold is not an answer to a failing check. See the header. */
  if (isThreshold(field.path)) return null;
  const ids = agenda.influence.get(field.path);
  if (!ids || ids.length === 0) return null;
  const byId = new Map(agenda.obligations.map((o) => [o.id, o]));
  const settles = ids.map((id) => byId.get(id)).filter((o): o is Obligation => Boolean(o)).sort(bySeverity);
  if (settles.length === 0) return null;
  const weight = settles.reduce((t, o) => t + WEIGHT[o.status], 0)
    /* A phrase somebody actually says beats one derived from the field name, where the two
     * would settle the same amount. A tie-break, not a thumb on the scale. */
    + (field.curated ? 0.5 : 0);
  return {
    field,
    ...sentence(field, settles, agenda.hints.get(field.path), seed),
    settles: settles.map((o) => o.id),
    weight,
    kind: 'case',
  };
}
