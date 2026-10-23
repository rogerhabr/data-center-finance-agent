import { DISCIPLINES, type AgentReport, type Handoff, type PanelReport } from '../types.js';
import type { Contest } from '../contest.js';
import type { Violation } from '../../engine/fuzz/invariants.js';
import type { ModelInputs, ModelResults } from '../../engine/types.js';

/**
 * What must be true of the panel, its agents, and the work passing between them.
 *
 * The engine tier measures arithmetic. This tier measures the layer above it: five
 * specialists each reaching a verdict, handing quantities to one another, and
 * disagreeing in public. The interesting failures there are not wrong numbers but
 * broken joins — a verdict that does not follow from its own findings, an edge
 * that claims a hand-off nobody receives, a disagreement priced at zero because
 * neither side could price it.
 *
 * Every rule below is derived from the code it checks rather than assumed. The
 * verdict rules in particular restate `verdictOf` and `weakest` exactly, so a
 * change to either has to come here and be made deliberately.
 */

const VALID_ENDPOINTS = new Set<string>([...DISCIPLINES, 'brief', 'result']);

/** Text that should never survive into something a reader sees. */
const POISON = /\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]/;

// ------------------------------------------------------------------- structure

function g1Shape(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  if (panel.agents.length !== DISCIPLINES.length) {
    bad.push({ id: 'G1', detail: `${panel.agents.length} agents, expected ${DISCIPLINES.length}` });
    return bad;
  }
  // Order is load-bearing: it is the order the cards read and the diagram replays.
  panel.agents.forEach((a, i) => {
    if (a.discipline !== DISCIPLINES[i]) {
      bad.push({ id: 'G1', detail: `agent ${i} is ${a.discipline}, expected ${DISCIPLINES[i]}` });
    }
  });
  return bad;
}

function g2Populated(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  for (const a of panel.agents) {
    for (const [field, value] of [
      ['name', a.name], ['role', a.role], ['brief', a.brief], ['summary', a.summary],
    ] as const) {
      if (!value || !value.trim()) bad.push({ id: 'G2', detail: `${a.discipline} has an empty ${field}` });
    }
    for (const h of a.headline) {
      if (!h.label?.trim() || !h.value?.trim()) {
        bad.push({ id: 'G2', detail: `${a.discipline} headline "${h.label}" has no value` });
      }
    }
  }
  return bad;
}

/**
 * G3 — a verdict follows from its own findings, and from nothing else.
 *
 * Restates `verdictOf`: any fail blocks, otherwise any warn is conditional,
 * otherwise clear — and `note` never moves it, which is the whole reason that
 * fourth status exists. A verdict that drifts from its findings is worse than a
 * wrong number, because the findings are the evidence shown for it.
 */
function g3VerdictFollowsFindings(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  for (const a of panel.agents) {
    if (a.verdict === 'pending') continue; // a case too empty to judge
    const hasFail = a.findings.some((f) => f.status === 'fail');
    const hasWarn = a.findings.some((f) => f.status === 'warn');
    const expected = hasFail ? 'blocked' : hasWarn ? 'conditional' : 'clear';
    if (a.verdict !== expected) {
      bad.push({
        id: 'G3',
        detail: `${a.discipline} verdict ${a.verdict}, findings imply ${expected} (fail=${hasFail} warn=${hasWarn})`,
      });
    }
  }
  return bad;
}

/** G4 — the panel is only as strong as its worst leg. Restates `weakest`. */
function g4PanelIsWeakest(panel: PanelReport): Violation[] {
  const order = ['pending', 'blocked', 'conditional', 'clear'];
  const worst = panel.agents.reduce(
    (w, a) => (order.indexOf(a.verdict) < order.indexOf(w) ? a.verdict : w),
    'clear' as PanelReport['verdict'],
  );
  return panel.verdict === worst
    ? []
    : [{ id: 'G4', detail: `panel verdict ${panel.verdict}, weakest agent is ${worst}` }];
}

/**
 * G5 — nothing a reader sees may carry a rendering accident.
 *
 * "NaN", "undefined" and "[object Object]" reaching a finding are the visible end
 * of an arithmetic or plumbing fault, and they are what a reviewer notices first.
 */
function g5NoPoisonText(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  const look = (where: string, text: string | undefined) => {
    if (text && POISON.test(text)) {
      bad.push({ id: 'G5', detail: `${where}: ${text.slice(0, 120)}` });
    }
  };
  for (const a of panel.agents) {
    look(`${a.discipline}.summary`, a.summary);
    for (const h of a.headline) look(`${a.discipline}.headline[${h.label}]`, `${h.value} ${h.note ?? ''}`);
    for (const f of a.findings) {
      look(`${a.discipline}.${f.id}.value`, f.value);
      look(`${a.discipline}.${f.id}.detail`, f.detail);
    }
    if (bad.length >= 4) break;
  }
  look('panel.summary', panel.summary);
  return bad;
}

function g6UniqueFindingIds(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  for (const a of panel.agents) {
    const seen = new Set<string>();
    for (const f of a.findings) {
      if (seen.has(f.id)) bad.push({ id: 'G6', detail: `${a.discipline} repeats finding id ${f.id}` });
      seen.add(f.id);
    }
  }
  return bad;
}

// -------------------------------------------------------------------- hand-offs

function endpointsOf(h: Handoff): string[] {
  return [String(h.from), String(h.to)];
}

function h1ValidEndpoints(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  for (const h of panel.handoffs) {
    for (const e of endpointsOf(h)) {
      if (!VALID_ENDPOINTS.has(e)) bad.push({ id: 'H1', detail: `handoff ${h.id} has endpoint "${e}"` });
    }
    if (String(h.from) === String(h.to)) {
      bad.push({ id: 'H1', detail: `handoff ${h.id} runs from ${h.from} to itself` });
    }
  }
  return bad;
}

/**
 * H2 — an edge is a real dependency or it is decoration.
 *
 * What one agent says it produces, the receiving agent must say it consumes. A
 * `produces` with no matching `consumes` is a claim that work was handed over to
 * somebody who never received it, and it is exactly the shape of a dead edge —
 * this repository has already shipped one, a procurement-to-PMO link whose count
 * was always zero because the two sides named different quantities.
 */
function h2EdgesJoin(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  const byDiscipline = new Map<string, AgentReport>(panel.agents.map((a) => [a.discipline, a]));

  for (const a of panel.agents) {
    for (const h of a.produces) {
      const target = byDiscipline.get(String(h.to));
      if (!target) continue; // 'result' is a sink and receives nothing
      if (!target.consumes.some((c) => c.id === h.id)) {
        bad.push({ id: 'H2', detail: `${a.discipline} produces ${h.id} for ${h.to}, which does not consume it` });
      }
    }
    for (const h of a.consumes) {
      const source = byDiscipline.get(String(h.from));
      if (!source) continue; // 'brief' is a source and produces nothing
      if (!source.produces.some((p) => p.id === h.id)) {
        bad.push({ id: 'H2', detail: `${a.discipline} consumes ${h.id} from ${h.from}, which does not produce it` });
      }
    }
    if (bad.length >= 4) break;
  }
  return bad;
}

/** H3 — every edge an agent declares is in the panel's own list, and vice versa. */
function h3PanelListIsComplete(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  const listed = new Set(panel.handoffs.map((h) => h.id));
  for (const a of panel.agents) {
    for (const h of [...a.produces, ...a.consumes]) {
      if (!listed.has(h.id)) {
        bad.push({ id: 'H3', detail: `${a.discipline} names ${h.id}, absent from panel.handoffs` });
      }
    }
    if (bad.length >= 4) break;
  }
  return bad;
}

/** H4 — an edge without its number is decoration, which the type doc says outright. */
function h4EdgesCarryNumbers(panel: PanelReport): Violation[] {
  const bad: Violation[] = [];
  for (const h of panel.handoffs) {
    if (!h.value || !h.value.trim()) {
      bad.push({ id: 'H4', detail: `handoff ${h.id} (${h.label}) carries no value` });
    } else if (POISON.test(h.value)) {
      bad.push({ id: 'H4', detail: `handoff ${h.id} value "${h.value}"` });
    }
    if (!h.why || !h.why.trim()) {
      bad.push({ id: 'H4', detail: `handoff ${h.id} does not say why it is needed` });
    }
    if (bad.length >= 4) break;
  }
  return bad;
}

/**
 * H5 — the graph actually connects.
 *
 * Every discipline must be reachable from the brief, or a specialist is working
 * on a case nothing reached them about. Traversal is forward-only along
 * non-feedback edges, since feedback edges are by definition the return path.
 */
function h5GraphConnects(panel: PanelReport): Violation[] {
  const forward = panel.handoffs.filter((h) => !h.feedback);
  const out = new Map<string, string[]>();
  for (const h of forward) {
    const list = out.get(String(h.from)) ?? [];
    list.push(String(h.to));
    out.set(String(h.from), list);
  }
  const seen = new Set<string>(['brief']);
  const queue = ['brief'];
  while (queue.length) {
    for (const next of out.get(queue.shift()!) ?? []) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return DISCIPLINES.filter((d) => !seen.has(d)).map((d) => ({
    id: 'H5',
    detail: `${d} is not reachable from the brief along forward edges`,
  }));
}

// --------------------------------------------------------------------- contests

/**
 * C1 — a contest is two disciplines with different numbers for one quantity.
 *
 * Both sides named, both different, and the quantity identified. A contest whose
 * two sides are the same discipline is a discipline arguing with itself.
 */
function c1ContestShape(contests: readonly Contest[]): Violation[] {
  const bad: Violation[] = [];
  for (const c of contests) {
    if (c.held.discipline === c.challenged.discipline) {
      bad.push({ id: 'C1', detail: `contest ${c.id} has ${c.held.discipline} on both sides` });
    }
    for (const side of [c.held, c.challenged]) {
      if (!VALID_ENDPOINTS.has(side.discipline)) {
        bad.push({ id: 'C1', detail: `contest ${c.id} names discipline "${side.discipline}"` });
      }
      if (!Number.isFinite(side.value)) {
        bad.push({ id: 'C1', detail: `contest ${c.id} ${side.discipline} holds ${side.value}` });
      }
      if (!side.basis?.trim()) {
        bad.push({ id: 'C1', detail: `contest ${c.id} ${side.discipline} gives no basis` });
      }
    }
    // The gap is the difference between the two positions, by definition.
    const expected = c.challenged.value - c.held.value;
    if (Number.isFinite(expected) && Math.abs(c.gap - expected) > Math.max(1e-6, Math.abs(expected) * 1e-9)) {
      bad.push({ id: 'C1', detail: `contest ${c.id} gap ${c.gap} against challenged-held ${expected}` });
    }
    if (bad.length >= 4) break;
  }
  return bad;
}

/**
 * C2 — an unpriceable disagreement is reported as unpriced, never as free.
 *
 * The defect this repository has already shipped once: with no delivered tariff
 * both sides price at zero, their difference is zero, and the panel reported the
 * argument as costing "$0/yr" — which reads as "it does not matter" and is the
 * opposite of true. A missing measurement is not a measurement of zero.
 */
function c2UnpriceableIsNotFree(contests: readonly Contest[]): Violation[] {
  const bad: Violation[] = [];
  for (const c of contests) {
    if (c.consequenceUsd !== null && !Number.isFinite(c.consequenceUsd)) {
      bad.push({ id: 'C2', detail: `contest ${c.id} consequence is ${c.consequenceUsd}` });
    }
    if (POISON.test(c.soWhat)) {
      bad.push({ id: 'C2', detail: `contest ${c.id} soWhat: ${c.soWhat.slice(0, 100)}` });
    }
    // Priced at exactly zero while claiming a basis is the shape of the old
    // defect: it reads as "this argument is free", which is what an unpriceable
    // gap was reported as before it was fixed.
    if (c.consequenceUsd === 0 && c.consequenceBasis !== null) {
      bad.push({ id: 'C2', detail: `contest ${c.id} prices a disagreement at exactly zero` });
    }
    // A basis without a number, or a number without a basis, is half a claim.
    if ((c.consequenceUsd === null) !== (c.consequenceBasis === null)) {
      bad.push({
        id: 'C2',
        detail: `contest ${c.id} has consequence ${c.consequenceUsd} with basis ${c.consequenceBasis}`,
      });
    }
    if (bad.length >= 4) break;
  }
  return bad;
}

/** C3 — a derived contest names a contest that exists. */
function c3DerivedFromResolves(contests: readonly Contest[]): Violation[] {
  const ids = new Set(contests.map((c) => c.id));
  const bad: Violation[] = [];
  for (const c of contests) {
    if (c.derivedFrom && !ids.has(c.derivedFrom)) {
      bad.push({ id: 'C3', detail: `contest ${c.id} derives from ${c.derivedFrom}, which is not present` });
    }
  }
  return bad;
}

/** Every panel-level invariant that needs one run of one case. */
export function checkPanelInvariants(
  _inputs: ModelInputs,
  _results: ModelResults,
  panel: PanelReport,
): Violation[] {
  return [
    ...g1Shape(panel),
    ...g2Populated(panel),
    ...g3VerdictFollowsFindings(panel),
    ...g4PanelIsWeakest(panel),
    ...g5NoPoisonText(panel),
    ...g6UniqueFindingIds(panel),
    ...h1ValidEndpoints(panel),
    ...h2EdgesJoin(panel),
    ...h3PanelListIsComplete(panel),
    ...h4EdgesCarryNumbers(panel),
    ...h5GraphConnects(panel),
    ...c1ContestShape(panel.contests),
    ...c2UnpriceableIsNotFree(panel.contests),
    ...c3DerivedFromResolves(panel.contests),
  ];
}
