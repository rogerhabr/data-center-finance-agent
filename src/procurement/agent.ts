import type { AgentFinding, Verdict } from '../agents/types.js';
import type { TarpsSchedule } from './tarps.js';
import type { ProcurementPosition } from './engine.js';
import { PACKAGE_STATUS_LABEL } from './types.js';

/**
 * The procurement agent's reading of the position.
 *
 * The engine already computes the alerts; this turns them into the same kind of
 * finding the other disciplines report, so one verdict can be taken across all
 * five. It adds the things that are true of the *portfolio* rather than of any
 * package: how much of the BOQ is priced at all, how much is committed, and
 * whether the whole thing still reconciles to the cost basis the case was built
 * on.
 */

function money(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${Math.round(v / 1e3).toLocaleString('en-US')}k`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

export function procurementFindings(position: ProcurementPosition): AgentFinding[] {
  if (position.empty) {
    return [
      {
        id: 'proc-empty',
        label: 'Bill of quantities loaded',
        status: 'warn',
        value: 'none',
        detail:
          'Nothing is under control until the BOQ is in. Until then the case is carrying the ' +
          'cost basis from 04 Cost basis as though it were a priced position, which it is not.',
      },
      // The cost basis is a procurement plan whether or not anyone has written
      // one out. Reporting only "no BOQ" until someone loads a file left the
      // longest-lead exposure on the case unstated, on the section whose whole
      // job is to state it.
      ...unpricedExposure(position),
    ];
  }

  const findings: AgentFinding[] = [];
  const late = position.packages.filter((p) => !p.ordered && (p.daysToOrderBy ?? 1) < 0);
  const unpriced = position.packages.filter((p) => p.quoteCount === 0);
  const single = position.packages.filter((p) => p.quoteCount === 1 && !p.ordered);

  findings.push({
    id: 'proc-order-by',
    label: 'Packages past their order-by date',
    status: late.length > 0 ? 'fail' : 'pass',
    value: `${late.length} of ${position.packages.length}`,
    detail:
      late.length > 0
        ? `Worst is ${late
            .slice()
            .sort((a, b) => (a.daysToOrderBy ?? 0) - (b.daysToOrderBy ?? 0))[0].pkg.name} at ` +
          `${Math.abs(late[0].daysToOrderBy ?? 0)} days past. Either the lead time comes down or the phase moves.`
        : 'Every package still has time to be ordered against the phase it serves.',
  });

  findings.push({
    id: 'proc-against-budget',
    label: 'Forecast against the design-freeze budget',
    status:
      position.budget > 0 && position.variance / position.budget > 0.1
        ? 'fail'
        : position.variance > 0
          ? 'warn'
          : 'pass',
    value: `${money(position.forecast)} vs ${money(position.budget)}`,
    detail:
      position.variance === 0
        ? 'On budget.'
        : `${money(Math.abs(position.variance))} ${position.variance > 0 ? 'over' : 'under'}, ` +
          `${position.contingency > 0 ? `${position.contingencyUsedPct.toFixed(0)}% of the contingency` : 'with no contingency in the funded cost'}.`,
  });

  findings.push({
    id: 'proc-coverage',
    label: 'Packages with a price against them',
    status: unpriced.length === 0 ? 'pass' : unpriced.length > position.packages.length / 2 ? 'fail' : 'warn',
    value: `${position.packages.length - unpriced.length} of ${position.packages.length}`,
    detail:
      unpriced.length === 0
        ? 'Every package carries at least one quote.'
        : `${unpriced.length} still forecast at their design-freeze budget, which is an assumption rather than a price.`,
  });

  if (single.length > 0) {
    findings.push({
      id: 'proc-single-source',
      label: 'Packages with a single quote',
      status: 'warn',
      value: `${single.length}`,
      detail: 'One price is not a market, and it is not a negotiating position either.',
    });
  }

  findings.push({
    id: 'proc-committed',
    label: 'Committed against the programme',
    status: 'note',
    value: `${position.committedPct.toFixed(0)}% awarded`,
    detail:
      `${money(position.committed)} signed of ${money(position.forecast)} forecast. ` +
      'The rest is still exposed to the market.',
  });

  // Reconciliation to the case is the one a cost controller is really asked for.
  for (const d of position.byDiscipline) {
    if (d.packages === 0 || d.assumption <= 0) continue;
    const over = d.againstAssumption / d.assumption;
    if (over > 0.05) {
      findings.push({
        id: `proc-vs-${d.discipline}`,
        label: `${d.label} against its cost assumption`,
        status: over > 0.15 ? 'fail' : 'warn',
        value: `${(over * 100).toFixed(0)}% above`,
        detail: `${money(d.forecast)} forecast against ${money(d.assumption)} in the case.`,
      });
    }
  }

  return findings;
}

export function procurementVerdict(position: ProcurementPosition, pending: boolean): Verdict {
  if (pending) return 'pending';
  const findings = procurementFindings(position);
  if (findings.some((f) => f.status === 'fail')) return 'blocked';
  if (findings.some((f) => f.status === 'warn')) return 'conditional';
  return 'clear';
}

export function procurementSummary(position: ProcurementPosition): string {
  if (position.empty) {
    return 'No bill of quantities loaded. Import one and every package gets an order-by date off the delivery programme.';
  }
  const critical = position.alerts.filter((a) => a.level === 'critical').length;
  const packages = position.packages.length;
  const statuses = new Map<string, number>();
  for (const p of position.packages) {
    statuses.set(p.pkg.status, (statuses.get(p.pkg.status) ?? 0) + 1);
  }
  const breakdown = [...statuses.entries()]
    .map(([s, n]) => `${n} ${PACKAGE_STATUS_LABEL[s as keyof typeof PACKAGE_STATUS_LABEL].toLowerCase()}`)
    .join(', ');
  return (
    `${packages} packages worth ${money(position.forecast)} forecast against ${money(position.budget)} budgeted — ` +
    `${breakdown}. ${critical > 0 ? `${critical} need attention now.` : 'Nothing is past its order-by date.'}`
  );
}


/**
 * What the cost basis already says about the buy, before a BOQ exists.
 *
 * Every capex line implies scope, and some of that scope has a sixty-week lead
 * time attached to it. A procurement section that waits for a bill of
 * quantities before saying anything has stayed silent through exactly the
 * period when the orders needed placing.
 */
function unpricedExposure(position: ProcurementPosition): AgentFinding[] {
  const out: AgentFinding[] = [];
  const lines = position.byDiscipline.filter((d) => d.assumption > 0);
  const total = lines.reduce((a, d) => a + d.assumption, 0);
  if (total <= 0) return out;

  // Electrical carries the transformers, the switchgear and the generators, and
  // those are the three things that decide whether a shell stands finished and
  // empty.
  const electrical = lines.find((d) => d.discipline === 'electrical');
  const mechanical = lines.find((d) => d.discipline === 'mechanical');
  const longLead = (electrical?.assumption ?? 0) + (mechanical?.assumption ?? 0);
  const longLeadShare = (longLead / total) * 100;

  out.push({
    id: 'proc-long-lead-exposure',
    label: 'Cost sitting behind a long lead time',
    status: longLeadShare > 65 ? 'warn' : 'note',
    value: `${money(longLead)} · ${longLeadShare.toFixed(0)}% of direct cost`,
    detail:
      `Electrical ${money(electrical?.assumption ?? 0)} and mechanical ${money(mechanical?.assumption ?? 0)} ` +
      'of the direct cost. Transformers, HV switchgear, generators and chillers are the packages that run ' +
      'forty to sixty weeks, and they are ordered off a design freeze rather than off a finished drawing. ' +
      'Until this is a priced BOQ with dates against it, that exposure is carried on an allowance.',
  });

  out.push({
    id: 'proc-basis-quality',
    label: 'What the forecast is standing on',
    status: 'warn',
    value: `${money(total)} of allowances`,
    detail:
      lines
        .map((d) => `${d.label} ${money(d.assumption)}`)
        .join('; ') +
      '. Every one of these is a rate per MW from the cost basis, not a number a vendor has stood behind. ' +
      'The variance against them cannot be measured until there is something to measure.',
  });

  if (position.contingency > 0) {
    out.push({
      id: 'proc-contingency-cover',
      label: 'Contingency against the unpriced position',
      status: position.contingency / total < 0.05 ? 'warn' : 'note',
      value: `${money(position.contingency)} · ${((position.contingency / total) * 100).toFixed(1)}% of direct cost`,
      detail:
        'This is the whole of the cover available for the difference between an allowance and a quote, ' +
        'across every package on the job. On an unpriced position it is the only thing between the cost ' +
        'basis and a funding request.',
    });
  }

  return out;
}

/**
 * What the tracking schedule adds that the commercial position cannot.
 *
 * The findings above are about money: budget against committed against forecast,
 * and the contingency between them. These are about time, and specifically about
 * the front of the procurement chain rather than the back. A package is late when
 * its *requisition* date has passed, which is knowable months before the delivery
 * date slips — and it is the only point at which anything can still be done about
 * it.
 *
 * Kept separate from `procurementFindings` because it needs the programme, and the
 * commercial position does not. A caller with no programme still gets the money
 * findings rather than getting nothing.
 */
export function tarpsFindings(tarps: TarpsSchedule): AgentFinding[] {
  if (tarps.empty) return [];
  const out: AgentFinding[] = [];
  const plural = (n: number) => (n === 1 ? '' : 's');

  out.push({
    id: 'proc-tarps-late',
    label: 'Packages late to start',
    status: tarps.lateCount > 0 ? 'fail' : 'pass',
    value: `${tarps.lateCount} of ${tarps.rows.length}`,
    detail:
      tarps.lateCount > 0
        ? `${tarps.lateCount} package${plural(tarps.lateCount)} cannot reach site in time even if the ` +
          'tender started today: the lead time plus the tender cycle is longer than the time left before ' +
          'the installation needs them. Named on the TARPS tab, worst first.'
        : 'Every package still has time to run its tender and be delivered before the activity that ' +
          'installs it starts.',
  });

  if (tarps.tightCount > 0) {
    out.push({
      id: 'proc-tarps-tight',
      label: 'Packages with less than one tender period of cover',
      status: 'warn',
      value: String(tarps.tightCount),
      detail:
        `${tarps.tightCount} package${plural(tarps.tightCount)} could still be ordered in time, but the ` +
        'cover is shorter than the tender period itself — so any slip in specification or approval makes ' +
        'them late. These are the ones to start now rather than to watch.',
    });
  }

  out.push({
    id: 'proc-tarps-worst-float',
    label: 'Worst float to a requisition date',
    status: tarps.worstFloatDays < 0 ? 'fail' : tarps.worstFloatDays <= 20 ? 'warn' : 'pass',
    value: `${tarps.worstFloatDays} d`,
    detail:
      'Working days between today and the day the tightest package has to have its requisition raised. ' +
      'Measured at the front of the chain rather than at delivery, because a log that reports a late ' +
      'transformer on the day it was due on site reports nothing anyone can act on.',
  });

  if (tarps.planningLeadTimeCount > 0) {
    out.push({
      id: 'proc-tarps-planning-lead-times',
      label: 'Dates resting on a planning lead time',
      status: 'warn',
      value: `${tarps.planningLeadTimeCount} of ${tarps.rows.length}`,
      detail:
        `${tarps.planningLeadTimeCount} package${plural(tarps.planningLeadTimeCount)} ha${
          tarps.planningLeadTimeCount === 1 ? 's' : 've'
        } no vendor-quoted lead time, so every date in ${
          tarps.planningLeadTimeCount === 1 ? 'its' : 'their'
        } row is worked back from an allowance. A tracking log built on allowances is a plan, not a ` +
        'tracker — and lead times on major electrical plant have been the thing that moves most.',
    });
  }

  if (tarps.unscheduled > 0) {
    out.push({
      id: 'proc-tarps-unscheduled',
      label: 'Packages with no date at all',
      status: 'fail',
      value: String(tarps.unscheduled),
      detail:
        `${tarps.unscheduled} package${plural(tarps.unscheduled)} ` +
        `${tarps.unscheduled === 1 ? 'is' : 'are'} tagged to a delivery phase the programme does not ` +
        'have, so no on-site date can be worked back from it. Check the phase on the package against the ' +
        'phases in the programme — the log says so rather than inventing a date.',
    });
  }

  return out;
}
