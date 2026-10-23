import { runChecks } from '../../../src/engine/checks.js';
import { DERIVED_INPUTS, defaultInputs } from '../../../src/engine/defaults.js';
import { buildWorkbook } from '../../../src/excel/workbook.js';
import { cellsOf, colNumber, derive, findRows, indexWorkbook, type Derivation, type IndexedCell, type WorkbookIndex } from '../../../src/excel/index.js';
import { evaluateFormula, type Evaluation } from '../../../src/excel/evaluate.js';
import { cellFor, through } from '../../../src/agent/workbookAnswers.js';
import { runModel } from '../../../src/engine/model.js';
import { REGIONS } from '../../../src/engine/reference.js';
import type { ModelInputs, RegionKey } from '../../../src/engine/types.js';
import { fieldLabel } from '../../../src/grid/labels.js';
import { isExpired, ledgerEntryFor, resolveFigure } from '../../../src/knowledge/rules.js';
import { SOURCE_FORMATS } from '../../../src/knowledge/types.js';
import type { KnowledgeEntry } from '../../../src/knowledge/types.js';

/**
 * Everything the agent is allowed to do to a case, and nothing else.
 *
 * Every tool is deterministic and every tool runs the real engine. That is the point:
 * the agent chooses what to compute and the engine computes it, so a figure on screen was
 * produced by the same code that produces it when a person clicks the button. There is no
 * tool that asks the model for a number, and there is no path by which one could be added
 * without it being obvious in this file.
 *
 * Results are recorded whole and referenced by call id, which is what lets a statement
 * cite a figure rather than restate it. See src/agent/valueRef.ts.
 */

export interface ToolContext {
  /** The run's scratch inputs. Mutated only through set_inputs. */
  scenario: ModelInputs;
  /** The approved knowledge this run may draw on: its case's client's and the shared. */
  knowledge?: RunKnowledge;
}

/**
 * What a run knows beyond the reference tables. Loaded by the route from the knowledge
 * base for the run's case — the client read from the case after an access check, never
 * from the run's own say-so. Absent, get_reference answers as it always has.
 */
export interface RunKnowledge {
  entries: readonly KnowledgeEntry[];
  client: string | null;
  at: Date;
}

/**
 * The knowledge that applies to a region, in the shape get_reference returns it: each
 * figure the case would use (most specific first, as resolveFigure decides) with its
 * citation, and the judgements on record. Figures sit in the result so a conclusion can
 * cite them by ref, like any figure the engine returned.
 */
function knowledgeFor(k: RunKnowledge, region: RegionKey) {
  const live = k.entries.filter((e) => !isExpired(e, k.at) && (e.region === null || e.region === region));
  const paths = [...new Set(live.filter((e) => e.kind === 'figure').map((e) => e.path as string))].sort();
  const figures = paths
    .map((path) => resolveFigure(k.entries as KnowledgeEntry[], { path, client: k.client, region, at: k.at }))
    .filter((e): e is KnowledgeEntry => e !== null)
    .map((e) => ({
      path: e.path,
      label: fieldLabel(e.path as string)?.label ?? e.path,
      value: e.value,
      unit: e.unit,
      basis: e.basis,
      citation: ledgerEntryFor(e, k.at).source,
      validUntil: e.validUntil.slice(0, 10),
    }));
  const statements = live
    .filter((e) => e.kind === 'statement')
    .map((e) => ({
      title: e.title,
      statement: e.statement,
      basis: e.basis,
      citation: ledgerEntryFor(e, k.at).source,
      validUntil: e.validUntil.slice(0, 10),
    }));
  return { figures, statements };
}

export interface ToolResult {
  ok: boolean;
  result: unknown;
}

/** The schema handed to the model. Kept beside the implementations deliberately. */
export const TOOL_SCHEMAS = [
  {
    name: 'get_scenario',
    description:
      'Read the current scratch scenario: every input the engine will run on. Call this before changing anything.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'plan',
    description:
      'State what you intend to do, as a list of short steps, BEFORE doing it. Call this once at the start, and again only if the route genuinely changes — a re-plan is recorded as a change, which is the point. Each step is one line, in the order you mean to take them.',
    input_schema: {
      type: 'object',
      properties: {
        steps: { type: 'array', items: { type: 'string' } },
        why: { type: 'string', description: 'One sentence on the approach, for the reader.' },
      },
      required: ['steps'],
    },
  },
  {
    name: 'set_inputs',
    description:
      'Change one or more inputs on the scratch scenario. Supply a section (technical, cost, commercial, energy, opex, finance, criteria) and the fields to set. Never sets a provenance basis. In autonomous mode only fields the goal names may be changed; a call touching any other field is parked for the owner, so keep named and unnamed fields in separate calls.',
    input_schema: {
      type: 'object',
      properties: {
        section: { type: 'string' },
        values: { type: 'object' },
        why: { type: 'string', description: 'One sentence on why this change, for the reviewer.' },
      },
      required: ['section', 'values', 'why'],
    },
  },
  {
    name: 'run_model',
    description:
      'Run the finance engine on the current scenario and return the full results. This is the only source of a computed figure. The headline figures are top-level keys of the result, spelt exactly as returned: equityIrrWithTvPct, equityIrrNoTvPct, projectIrrWithTvPct, projectNpv, minDscr, minDscrStabilised, avgDscr, equityMoic, stabilisedEbitda, levelisedCostUsdPerKwMonth. Per-year figures are under periods, capex under capex, the plant under architecture.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'run_checks',
    description:
      'Run the engine checks against the current scenario and return each check with its status, value and detail.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_reference',
    description:
      'Read the published reference profile for a region: cost index, tariff, grid intensity, tax, land, pricing and climate band.',
    input_schema: {
      type: 'object',
      properties: { region: { type: 'string' } },
      required: ['region'],
    },
  },
  {
    name: 'explain_workbook',
    description:
      'Read the delivered Excel workbook for the current scenario: where a figure sits (sheet, row, cell), the formula that computes it with every referenced row named, the rows it reads with their values, and for an input its recorded basis. Ask by the row label a reader would use, e.g. "equity IRR", "interest during construction", "CFADS year 6". Returns the derivation as data: cite its figures by path (hits[0].value, hits[0].reads[n].value). Set which to "sheets" to list the sheets. This is the only source for how the workbook computes a figure; do not describe a formula from memory.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The row label, or words from it. "sheets" lists the sheets.' },
        year: { type: 'integer', description: 'The model year to read on a schedule row. Default: the first stabilised year.' },
        depth: { type: 'integer', description: 'How many levels of referenced rows to expand, 0 to 2. Default 1.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_workbook',
    description:
      'Read cells of the delivered Excel workbook for the current scenario, by sheet and range (e.g. sheet "Cashflow", range "C25:AA25") or by row label (label "CFADS", which returns the whole row). Each cell comes back with its label, model year, formula and cached value. Use explain_workbook to find where a figure is; use this to read a region; use eval_formula to compute across cells.',
    input_schema: {
      type: 'object',
      properties: {
        sheet: { type: 'string', description: 'One of the workbook sheets. Required with range.' },
        range: { type: 'string', description: 'An A1 range on that sheet, e.g. "C8:AA8" or "B38".' },
        label: { type: 'string', description: 'A row label, or words from it; returns the matching row(s) on every sheet.' },
      },
      required: [],
    },
  },
  {
    name: 'eval_formula',
    description:
      'Evaluate an Excel formula against the delivered workbook for the current scenario, e.g. "SUM(Energy!E14:L14)", "Cashflow!J8-Debt!J15", "IRR(Returns!C24:AA24)*100", "MAX(Cashflow!C25:AA25)". Unqualified references read the sheet given (default Returns). The result comes back with every cell the formula read, their labels and values, so a figure you compute is "this formula over these cells" and can be cited as result.value. SUM, AVERAGE, MIN, MAX, IF, IRR, NPV, XIRR, XNPV, PMT, PV, FV and the usual arithmetic are available; an unknown function is an error, not a guess. A result that read an uncached cell is refused.',
    input_schema: {
      type: 'object',
      properties: {
        formula: { type: 'string', description: 'The formula, with or without a leading =.' },
        sheet: { type: 'string', description: 'The sheet unqualified references are read on. Default Returns.' },
        why: { type: 'string', description: 'One sentence on what this computes, for the reader.' },
      },
      required: ['formula'],
    },
  },
  {
    name: 'propose_knowledge',
    description:
      'Propose an entry for the knowledge base: something the OWNER HAS TOLD YOU in this run that the organisation should keep — a rate, a lender\'s stated criterion, a constraint somebody put in writing. ' +
      'It is filed as a DRAFT for a person to review. Nothing you propose reaches this case or any other until an approver says so, so proposing it does not let you use it. ' +
      'It is always scoped to this case\'s client and can never be shared knowledge: a public fact first seen in a client\'s papers is shared only by somebody entering it again from its public source. The case must have a client named. ' +
      'You must quote the passage in "source.quote", AND THE QUOTE MUST BE COPIED WORD FOR WORD FROM THE GOAL OR A STEER — it is checked against what the owner actually wrote, and a paraphrase is refused. ' +
      'For a figure, the number must also appear in that quote: you may no more originate a number here than in a conclusion. If nobody wrote it down in this run, do not file it. ' +
      'You do not set the basis; it is filed as an estimate and the reviewer decides what it really is.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['figure', 'statement'] },
        title: { type: 'string', description: 'A short name for the entry, as a reviewer will see it in a list.' },
        region: { type: ['string', 'null'], description: 'The region it applies to, or null if it applies to every region. Required: null is an answer, omitting it is not.' },
        path: { type: 'string', description: 'Figure only: the input it sets, as "section.key".' },
        value: { type: 'number', description: 'Figure only.' },
        unit: { type: 'string', description: "Figure only: the field's own stored unit." },
        statement: { type: 'string', description: 'Statement only: the judgement or fact, in words.' },
        topics: { type: 'array', items: { type: 'string' } },
        validUntil: { type: 'string', description: 'ISO date after which it no longer applies.' },
        source: {
          type: 'object',
          description: 'Where it came from. Required.',
          properties: {
            from: { type: 'string', description: 'Who it came from: a person and organisation, or a publisher.' },
            description: { type: 'string', description: 'What the source is.' },
            format: { type: 'string', enum: [...SOURCE_FORMATS] },
            receivedAt: { type: 'string', description: 'ISO date it was received or published.' },
            url: { type: 'string' },
            document: { type: 'string' },
            page: { type: 'number' },
            quote: { type: 'string', description: 'The passage, verbatim, copied from what the owner wrote in this run. Required. For a figure it must contain the figure.' },
          },
          required: ['from', 'description', 'format', 'receivedAt', 'quote'],
        },
      },
      required: ['kind', 'title', 'region', 'source', 'validUntil'],
    },
  },
  {
    name: 'finish',
    description:
      'End the run with a written conclusion. The conclusion is a list of fragments: {"text": "..."} which MUST contain no number, as digits or as words, or {"ref": {"call": "run_model" | "run_checks" | "<tool_use_id>", "path": "dotted.path", "format": "percent|usd|usdPerUnit|ratio|number|integer|mw|kw|years", "unit": "optional"}}. "usd" is whole dollars; a price per kWh or per unit takes "usdPerUnit", which keeps four decimals. "call" names the tool whose latest result holds the figure; a tool_use id is also accepted. Every figure must be a ref to a run_model or run_checks result. A statement containing a number in text, or a ref that does not resolve, is rejected and the run continues. ' +
      'DO NOT SAY IN TEXT WHICH SIDE OF A THRESHOLD A FIGURE FALLS ON. Phrases like "sits below it", "clears the covenant", "exceeds", "falls short", "lower than" and "at least" are rejected in text for the same reason a numeral is: the reader cannot check them. Use a third fragment instead: {"compare": {"value": {<ref>}, "against": {<ref>}, "claim": "above" | "below" | "at", "label": "the covenant"}}. Both sides are refs, so the threshold is shown rather than asserted — the covenant is on the scenario, e.g. {"call": "get_scenario", "path": "finance.dscrCovenant", "format": "ratio"}. "claim" is which way you believe it falls; it is checked against the two figures and the word the reader sees is worked out from them. If your claim is wrong the conclusion is rejected, you are told which way the figures actually go, and the run continues. "label" is prose and carries no numbers. ' +
      'The design checks are re-run when you finish, whether or not you called run_checks, and every FAILING one is attached to the conclusion for the reader — you cannot leave them out. Deal with them in the prose: say what a failure means for the answer you are giving, and list the ids you addressed in "acknowledged". Acknowledging does not make a failure go away and is not checked; it records what you claim to have dealt with, and a reader will compare it against what you wrote.',
    input_schema: {
      type: 'object',
      properties: {
        fragments: { type: 'array' },
        headline: { type: 'string' },
        acknowledged: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Ids of design checks that fail on the final case and which the conclusion addresses, e.g. "plant-carries-design-day". Recorded beside the failures themselves, for the reader to compare.',
        },
      },
      required: ['fragments'],
    },
  },
] as const;

const SECTIONS = new Set([
  'technical',
  'cost',
  'commercial',
  'energy',
  'opex',
  'finance',
  'criteria',
]);

/**
 * Why a set_inputs call cannot be applied as written, or null when it can.
 *
 * Checked before the call is authorised, because an unknown section, an unknown field or
 * a derived field is not a change to ask anybody about: it is a malformed call, and the
 * useful answer is what was wrong with it, not that the goal does not name it.
 */
export function invalidSetInputs(scenario: ModelInputs, args: Record<string, unknown>): Record<string, unknown> | null {
  const section = typeof args.section === 'string' ? args.section : '';
  if (!SECTIONS.has(section)) {
    return { error: `Unknown section "${section}". Use one of ${[...SECTIONS].join(', ')}.` };
  }
  const values = args.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return { error: 'values must be an object of field: value.' };
  }
  // Via unknown: the sections are specific interfaces with no index signature, and
  // widening them is what lets an agent address a field by name. The unknown-key guard
  // below is what keeps that from being a hole.
  const current = scenario[section as keyof ModelInputs] as unknown as Record<string, unknown>;
  // Checked before the unknown-key guard, and deliberately not conditional on the field
  // existing. A derived field that is still on the section would pass the unknown-key
  // guard and then be overwritten unseen by the engine; one that has been removed
  // altogether would be refused by that guard, but only as a name it does not recognise.
  // Both deserve the same answer: which fields actually move the quantity.
  const derived = Object.keys(values).find((k) => DERIVED_INPUTS[`${section}.${k}`]);
  if (derived) {
    return { error: `${section}.${derived} cannot be set: ${DERIVED_INPUTS[`${section}.${derived}`]}` };
  }
  const unknownKeys = Object.keys(values).filter((k) => !(k in current));
  if (unknownKeys.length) {
    // Refused rather than merged. An unknown key would sit in the scenario doing nothing
    // while the agent believed it had changed something, which is the quiet kind of
    // wrong this project exists to avoid.
    return { error: `No such field on ${section}: ${unknownKeys.join(', ')}.`, available: Object.keys(current) };
  }
  return null;
}

/**
 * Apply a tool call.
 *
 * Returns `ok: false` with a reason rather than throwing, because a bad tool call is
 * ordinary agent behaviour and the correct response is to tell it what was wrong and let
 * it try again — not to fail the run. A thrown engine error is different and is left to
 * propagate, because that is a defect in the engine and should be loud.
 */
export function applyTool(
  ctx: ToolContext,
  tool: string,
  args: Record<string, unknown>,
): ToolResult {
  switch (tool) {
    case 'get_scenario':
      return { ok: true, result: ctx.scenario };

    case 'plan': {
      const steps = Array.isArray(args.steps)
        ? args.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [];
      if (steps.length === 0) {
        return { ok: false, result: { error: 'A plan needs at least one step.' } };
      }
      // Recorded and echoed back, nothing more. Stating a plan does not reserve the
      // right to follow it: every step is still authorised when it is taken, and a
      // plan that promised something the deny set refuses is still refused.
      return {
        ok: true,
        result: { steps, why: typeof args.why === 'string' ? args.why : null, accepted: true },
      };
    }

    case 'set_inputs': {
      const invalid = invalidSetInputs(ctx.scenario, args);
      if (invalid) return { ok: false, result: invalid };
      const section = args.section as string;
      const values = args.values as Record<string, unknown>;
      const current = ctx.scenario[section as keyof ModelInputs] as unknown as Record<string, unknown>;
      const before: Record<string, unknown> = {};
      for (const key of Object.keys(values)) before[key] = current[key];
      Object.assign(current, values);
      return { ok: true, result: { section, before, after: values } };
    }

    case 'run_model': {
      const results = runModel(ctx.scenario);
      return { ok: true, result: results };
    }

    case 'run_checks': {
      const results = runModel(ctx.scenario);
      return { ok: true, result: { checks: runChecks(ctx.scenario, results) } };
    }

    case 'read_workbook': {
      const { index } = workbookFor(ctx.scenario);
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      const sheet = typeof args.sheet === 'string' ? args.sheet.trim() : '';
      const range = typeof args.range === 'string' ? args.range.trim().replace(/\$/g, '').toUpperCase() : '';
      const shape = (c: IndexedCell) => ({ ref: `${c.sheet}!${c.address}`, label: c.label, year: c.header, unit: c.unit, formula: c.formula, value: c.value });
      if (label) {
        const rows = findRows(index, label, 4);
        if (rows.length === 0) return { ok: false, result: { error: `No row in the workbook has "${label}" in its label.` } };
        return { ok: true, result: { rows: rows.map((r) => ({ sheet: r.sheet, row: r.row, label: r.label, unit: r.unit, cells: r.cells.slice(0, 60).map(shape) })) } };
      }
      if (!sheet || !range) return { ok: false, result: { error: 'read_workbook needs a label, or a sheet and a range.', sheets: index.sheets.map((s) => s.name) } };
      if (!index.sheets.some((s) => s.name === sheet)) return { ok: false, result: { error: `No sheet "${sheet}".`, sheets: index.sheets.map((s) => s.name) } };
      const m = range.match(/^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/);
      if (!m) return { ok: false, result: { error: `"${range}" is not an A1 range.` } };
      const cells = cellsOf(index, { sheet, col: colNumber(m[1]), row: Number(m[2]), toCol: m[3] ? colNumber(m[3]) : undefined, toRow: m[4] ? Number(m[4]) : undefined }, 400);
      return { ok: true, result: { sheet, range, cells: cells.map(shape) } };
    }

    case 'eval_formula': {
      const formula = typeof args.formula === 'string' ? args.formula.trim() : '';
      if (!formula) return { ok: false, result: { error: 'eval_formula needs a formula.' } };
      const { index } = workbookFor(ctx.scenario);
      const sheet = typeof args.sheet === 'string' && args.sheet.trim() ? args.sheet.trim() : 'Returns';
      return evalOutcome(evaluateFormula(index, formula, sheet));
    }

    case 'explain_workbook': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return { ok: false, result: { error: 'explain_workbook needs a query: the row label, or "sheets".' } };
      const depth = Math.min(2, Math.max(0, Number.isInteger(args.depth) ? (args.depth as number) : 1));
      const { index, results } = workbookFor(ctx.scenario);
      if (/^sheets?$/i.test(query)) return { ok: true, result: { sheets: index.sheets } };
      const year = Number.isInteger(args.year) ? (args.year as number) : null;
      const hits = findRows(index, query, 3).map((hit) => {
        const cell = through(index, cellFor(hit, year, Math.max(1, results.stabilisedYear)));
        return { ...flatten(derive(index, cell, depth), depth), unit: cell.unit, where: `${cell.sheet}!${cell.address}` };
      });
      if (hits.length === 0) return { ok: false, result: { error: `No row in the workbook has "${query}" in its label.` } };
      return { ok: true, result: { query, hits } };
    }

    case 'get_reference': {
      const region = typeof args.region === 'string' ? args.region : '';
      const profile = (REGIONS as Record<string, unknown>)[region];
      if (!profile) {
        return {
          ok: false,
          result: { error: `No region "${region}".`, available: Object.keys(REGIONS) },
        };
      }
      return { ok: true, result: ctx.knowledge ? { ...(profile as object), knowledge: knowledgeFor(ctx.knowledge, region as RegionKey) } : profile };
    }

    default:
      return { ok: false, result: { error: `No tool called "${tool}".` } };
  }
}

/*
 * The workbook, built and indexed once per scenario state. Building takes about two
 * seconds; a run reads it several times between changes. Keyed by the scenario's content,
 * because set_inputs mutates the scenario object in place.
 */
let built: { key: string; index: WorkbookIndex; results: ReturnType<typeof runModel> } | null = null;
function workbookFor(scenario: ModelInputs): { index: WorkbookIndex; results: ReturnType<typeof runModel> } {
  const key = JSON.stringify(scenario);
  if (built && built.key === key) return built;
  const results = runModel(scenario);
  const index = indexWorkbook(buildWorkbook(scenario, results, runChecks(scenario, results)));
  built = { key, index, results };
  return built;
}

/** What eval_formula hands back: never a figure that read a cell the file does not cache. */
export function evalOutcome(e: Evaluation): ToolResult {
  if (e.error) return { ok: false, result: { formula: e.formula, error: e.error, read: e.read.slice(0, 60) } };
  if (e.uncached.length) return { ok: false, result: { formula: e.formula, error: `The workbook does not cache ${e.uncached.length} of the cells this reads, so the figure cannot be computed from the file.`, uncached: e.uncached.slice(0, 20) } };
  return { ok: true, result: { formula: e.formula, value: e.value, read: e.read.slice(0, 120), cellsRead: e.read.length } };
}

/** A derivation as data the model can cite: label, cell, value, formula in words, and what it reads. */
function flatten(d: Derivation, depth: number): Record<string, unknown> {
  const c = d.cell;
  return {
    label: c.label,
    sheet: c.sheet,
    cell: c.address,
    year: c.header,
    value: c.value,
    formula: c.formula,
    inWords: d.inWords,
    reads: depth > 0 ? d.reads.slice(0, 8).map((r) => flatten(r, depth - 1)) : [],
  };
}

/** A fresh scratch scenario when a run was started without one. */
export function freshScenario(region: RegionKey = 'dubai'): ModelInputs {
  return defaultInputs(region);
}
