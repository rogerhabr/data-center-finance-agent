import Anthropic from '@anthropic-ai/sdk';
import { AUDIT_TAGS, type AuditTag } from './auditTags.js';
import type { IntegrityResult, StoredInputs, StoredResults } from './integrity.js';

/**
 * The financial-analysis plugin's audit-xls method, applied to a saved case.
 *
 * Division of labour: arithmetic is never asked of the model. The engine
 * computed the numbers, `runIntegrity` proved the identities, the engine's own
 * checks graded the covenants. Claude reads all three and does the part a
 * reviewer does — reasonableness, logic, assumptions that drive the answer,
 * and the model-type bugs a DC project-finance case is prone to — reporting in
 * the skill's findings-table shape. It is told to cite published figures and
 * never to recompute them, which is the failure mode every false positive in
 * this codebase has shared.
 */

export const AUDIT_MODEL = 'claude-opus-5-5';

export interface AuditFinding {
  severity: 'critical' | 'warning' | 'info';
  /** One of AUDIT_TAGS — what the evaluation scores against. */
  tag: AuditTag;
  category: string;
  /** Sheet, metric or input the finding is about, e.g. "Returns / Levered IRR" or "Inputs / Gearing". */
  location: string;
  issue: string;
  suggestedFix: string;
}

export interface AuditReport {
  overall: 'clean' | 'minor issues' | 'major issues';
  summary: string;
  findings: AuditFinding[];
}

const SCHEMA = {
  type: 'object',
  properties: {
    overall: { type: 'string', enum: ['clean', 'minor issues', 'major issues'] },
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['critical', 'warning', 'info'] },
          tag: { type: 'string', enum: [...AUDIT_TAGS] },
          category: { type: 'string' },
          location: { type: 'string' },
          issue: { type: 'string' },
          suggestedFix: { type: 'string' },
        },
        required: ['severity', 'tag', 'category', 'location', 'issue', 'suggestedFix'],
        additionalProperties: false,
      },
    },
  },
  required: ['overall', 'summary', 'findings'],
  additionalProperties: false,
} as const;

// Frozen, so it caches across every audit on the deployment.
export const AUDIT_SYSTEM = `You audit data-center project-finance models the way an investment committee's model reviewer would, following the audit-xls method at MODEL scope: integrity first, then logic and reasonableness, then model-type-specific bugs.

You receive one saved case as JSON: its inputs, headline results, an annual schedule, the engine's covenant and design checks, and a battery of integrity identities already computed to the cent.

Rules:
- Never recompute a figure that is published. Quote it. If you think a published figure is wrong, say which identity or input contradicts it and cite both numbers.
- An integrity result with status "fail" is always a critical finding. Explain what it breaks downstream.
- An integrity result with status "warn" (e.g. debt still owed when a held case's horizon ends) is at least a warning: say what it overstates and by how much.
- Respect the model's conventions; they are deliberate: gearing is an input that the app's sizing solves to the highest level clearing the DSCR covenant, capped at the case's maximum-gearing covenant (inputs.criteria) — a gearing that breaches its own covenant is a finding; debt is drawn pro-rata with capex and amortised straight-line; interest during construction is capitalised once; lease-up "rentFree" means capacity is committed at COD and only billing is deferred; leaseTermYears 0 means evergreen and exitYear 0 means hold to horizon; the levelised cost of capacity takes no exit credit; yield on cost is a revenue yield; discountRatePct is a hurdle unless discountRateBasis is "wacc"; minimum DSCR during lease-up is not a covenant test — minDscrStabilised is.
- Logic and reasonableness: flag what would make a reviewer stop — growth, margins, PUE, capex per MW, tariff, occupancy, exit multiple or terminal-value dominance outside what a GCC hyperscale/colocation market supports; covenant headroom; a return that rests on one assumption; edge cases (zero or negative values that switch something off).
- Be specific: every finding names a location (sheet / metric / input) and a concrete fix. No generic advice. If the case is clean, say so and return few or no findings.
- severity: critical = a wrong or unsupportable output; warning = risky or likely to mislead; info = presentation or best practice.
- tag: the one area the finding is about (data-integrity, exit-valuation, returns, covenant, debt-structure, reserve, horizon, revenue-pricing, occupancy, capex, energy-pue, opex, tax, technical-design).`;

function compactPeriods(r: StoredResults) {
  const keys = [
    'year', 'revenue', 'opexTotal', 'ebitda', 'tax', 'cfads', 'capex', 'debtDrawn', 'debtBalance',
    'interest', 'principal', 'debtService', 'dsraBalance', 'equityCashFlow',
  ] as const;
  return {
    columns: [...keys, 'dscr'],
    rows: r.periods.map((p) => {
      const row: Array<number | null> = keys.map((k) => Math.round((p as unknown as Record<string, number>)[k]));
      const dscr = (p as unknown as { dscr: number | null }).dscr;
      row.push(dscr === null ? null : Math.round(dscr * 1000) / 1000);
      return row;
    }),
  };
}

function headline(r: Record<string, unknown>) {
  const keys = [
    'equityIrrWithTvPct', 'equityIrrNoTvPct', 'projectIrrWithTvPct', 'projectIrrNoTvPct', 'projectNpv',
    'equityMoic', 'equityPaybackYears', 'minDscr', 'minDscrStabilised', 'avgDscr', 'minInterestCover',
    'peakDebtToEbitda', 'debtFunded', 'equityFunded', 'yieldOnCostPct', 'developmentYieldPct',
    'buildMultiple', 'effectivePriceUsdPerKwMonth', 'effectivePue', 'stabilisedYear', 'stabilisedEbitdaMarginPct',
    'exitEnterpriseValue', 'exitEquityValue', 'levelisedCostUsdPerKwMonth', 'levelisedRevenueUsdPerKwMonth',
    'waccPct', 'discountRatePctUsed', 'peakDsraBalance', 'dsraAlwaysFunded', 'leaseExpiryYear',
  ];
  const out: Record<string, unknown> = { capex: r.capex, equityReturnTiming: r.equityReturnTiming };
  for (const k of keys) out[k] = r[k];
  return out;
}

export interface AuditArgs {
  name: string;
  inputs: StoredInputs & Record<string, unknown>;
  results: StoredResults & Record<string, unknown>;
  checks: unknown;
  /** Lender criteria (financing.ts), when the caller can compute them. */
  criteria?: unknown;
  integrity: IntegrityResult[];
}

/**
 * What the reviewer is shown about a case. Shared by the API call, the nightly
 * batch and the on-demand review in Claude Code (scripts/audit/packet.ts), so
 * every route judges the same evidence.
 */
export function auditPacket(args: AuditArgs) {
  return {
    case: args.name,
    inputs: args.inputs,
    results: headline(args.results),
    annual: compactPeriods(args.results),
    engineChecks: args.checks,
    lenderCriteria: args.criteria ?? null,
    integrity: args.integrity,
  };
}

/**
 * The request body, shared by the interactive call and the nightly batch so the
 * two cannot drift. Plain Messages API params: the batch endpoint rejects the
 * server-side fallback, so the interactive path adds that on top.
 */
export function auditParams(args: AuditArgs) {
  const packet = auditPacket(args);
  return {
    model: AUDIT_MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium' as const, format: { type: 'json_schema' as const, schema: SCHEMA } },
    system: [{ type: 'text' as const, text: AUDIT_SYSTEM, cache_control: { type: 'ephemeral' as const } }],
    messages: [
      {
        role: 'user' as const,
        content: `Audit this case. Return the findings JSON only.

${JSON.stringify(packet)}`,
      },
    ],
  };
}

/** A finished audit message, checked and parsed. Throws on refusal or truncation. */
export function parseAuditMessage(message: {
  stop_reason: string | null;
  stop_details?: { category?: string | null } | null;
  content: Array<{ type: string; text?: string }>;
}): AuditReport {
  if (message.stop_reason === 'refusal') {
    throw new Error(`Audit declined (${message.stop_details?.category ?? 'no category'}).`);
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('Audit output was cut off at the token limit.');
  }
  const text = message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
  return JSON.parse(text) as AuditReport;
}

export async function runAudit(args: AuditArgs): Promise<{ report: AuditReport; model: string; usage: unknown }> {
  const client = new Anthropic();
  const response = await client.beta.messages
    .stream({
      ...auditParams(args),
      // A refusal on financial content is unlikely, but a silent empty audit is
      // worse than a rerouted one.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })
    .finalMessage();
  return { report: parseAuditMessage(response), model: response.model, usage: response.usage };
}
