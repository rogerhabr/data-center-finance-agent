import { runChecks } from '../../../src/engine/checks.js';
import { DERIVED_INPUTS, defaultInputs } from '../../../src/engine/defaults.js';
import { buildWorkbook } from '../../../src/excel/workbook.js';
import { derive, findRows, indexWorkbook, type Derivation } from '../../../src/excel/index.js';
import { cellFor, through } from '../../../src/agent/workbookAnswers.js';
import { runModel } from '../../../src/engine/model.js';
import { REGIONS } from '../../../src/engine/reference.js';
import type { ModelInputs, RegionKey } from '../../../src/engine/types.js';
import { fieldLabel } from '../../../src/grid/labels.js';
import { isExpired, ledgerEntryFor, resolveFigure } from '../../../src/knowledge/rules.js';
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
    name: 'finish',
    description:
      'End the run with a written conclusion. The conclusion is a list of fragments: {"text": "..."} which MUST contain no number, as digits or as words, or {"ref": {"call": "run_model" | "run_checks" | "<tool_use_id>", "path": "dotted.path", "format": "percent|usd|usdPerUnit|ratio|number|integer|mw|kw|years", "unit": "optional"}}. "usd" is whole dollars; a price per kWh or per unit takes "usdPerUnit", which keeps four decimals. "call" names the tool whose latest result holds the figure; a tool_use id is also accepted. Every figure must be a ref to a run_model or run_checks result. A statement containing a number in text, or a ref that does not resolve, is rejected and the run continues.',
    input_schema: {
      type: 'object',
      properties: { fragments: { type: 'array' }, headline: { type: 'string' } },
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
  // A derived field exists on the section, so the unknown-key guard would let it through,
  // and the engine would then overwrite it unseen. Refused by name, with the fields that
  // actually move it.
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

    case 'explain_workbook': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return { ok: false, result: { error: 'explain_workbook needs a query: the row label, or "sheets".' } };
      const depth = Math.min(2, Math.max(0, Number.isInteger(args.depth) ? (args.depth as number) : 1));
      const results = runModel(ctx.scenario);
      const index = indexWorkbook(buildWorkbook(ctx.scenario, results, runChecks(ctx.scenario, results)));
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
