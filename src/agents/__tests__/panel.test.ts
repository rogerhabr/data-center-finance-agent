import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs } from '../../engine/defaults';
import { runChecks } from '../../engine/checks';
import { runModel } from '../../engine/model';
import { runPanel } from '../panel';
import { DISCIPLINES } from '../types';
import type { ModelInputs } from '../../engine/types';

const build = (mutate: (i: ModelInputs) => void = () => {}) => {
  const inputs: ModelInputs = JSON.parse(JSON.stringify(defaultInputs('abu-dhabi')));
  mutate(inputs);
  const results = runModel(inputs);
  return { inputs, results, report: runPanel(inputs, results) };
};

/**
 * Prefixes an agent uses for analysis of its own, as opposed to an engine check
 * it has been given ownership of. The distinction matters: a check is something
 * the engine tested, and an agent must never be able to present its own opinion
 * in that costume.
 */
const NATIVE_PREFIXES = ['pe-', 'elec-', 'mech-', 'contest-'];
const isNative = (id: string): boolean => NATIVE_PREFIXES.some((p) => id.startsWith(p));

describe('the panel divides the case between its disciplines', () => {
  const { inputs, results, report } = build();

  it('fields all five specialists', () => {
    expect(report.agents.map((a) => a.discipline)).toEqual(DISCIPLINES);
  });

  it('gives every engine check exactly one owner among the design disciplines', () => {
    // A check nobody owns is a check nobody answers, and a check owned twice is
    // two people each assuming the other has it. The delivery disciplines are
    // excluded because they read a programme and a BOQ, which runChecks has
    // never seen — their findings are their own.
    const checks = runChecks(inputs, results);
    const design = report.agents.filter((a) =>
      ['electrical', 'mechanical', 'financial'].includes(a.discipline),
    );
    // An agent's own analysis is not a check and is prefixed to say so; what
    // has to partition exactly is the engine's checks.
    const owned = design
      .flatMap((a) => a.findings.map((f) => f.id))
      .filter((id) => !isNative(id));
    expect(owned.slice().sort()).toEqual(checks.map((c) => c.id).sort());
    expect(new Set(owned).size).toBe(owned.length);
  });

  it('never lets a design discipline invent a check the engine did not produce', () => {
    // A discipline may add analysis of its own — the private equity agent runs
    // a value bridge, a promote and a set of break-evens that runChecks knows
    // nothing about — but it may not claim an engine check that does not exist.
    // The `pe-` prefix is what keeps the two tellable apart.
    const ids = new Set(runChecks(inputs, results).map((c) => c.id));
    for (const agent of report.agents) {
      if (!['electrical', 'mechanical', 'financial'].includes(agent.discipline)) continue;
      for (const finding of agent.findings) {
        if (isNative(finding.id)) continue;
        expect(ids.has(finding.id), finding.id).toBe(true);
      }
    }
  });

  it('marks its own analysis as its own, so it can never be read as a check', () => {
    // Three disciplines now reason beyond the engine's checks: the sponsor runs
    // a value bridge and a promote, the electrical engineer reads loadings and
    // fault margins, the mechanical engineer reads free-cooling hours, COP and
    // flow off the thermal solve. None may borrow a check id.
    const checkIds = new Set(runChecks(inputs, results).map((c) => c.id));
    const native = report.agents.flatMap((a) => a.findings.filter((f) => isNative(f.id)));
    expect(native.length).toBeGreaterThan(6);
    for (const f of native) expect(checkIds.has(f.id), f.id).toBe(false);
    // And every native finding is still a complete finding.
    for (const f of native) {
      expect(f.label.trim(), f.id).not.toBe('');
      expect(f.value.trim(), f.id).not.toBe('');
      expect(f.detail.length, f.id).toBeGreaterThan(20);
    }
  });

  it('keeps every finding id unique across the whole panel', () => {
    // Two agents reporting under the same id would collide in React keys and in
    // any export, and the second one would silently disappear.
    const all = report.agents.flatMap((a) => a.findings.map((f) => f.id));
    expect(new Set(all).size).toBe(all.length);
  });

  it('gives the delivery disciplines findings of their own', () => {
    const engineIds = new Set(runChecks(inputs, results).map((c) => c.id));
    for (const discipline of ['pmo', 'procurement'] as const) {
      const agent = report.agents.find((a) => a.discipline === discipline)!;
      expect(agent.findings.length).toBeGreaterThan(0);
      for (const f of agent.findings) expect(engineIds.has(f.id)).toBe(false);
    }
  });

  it('takes the panel verdict from the weakest discipline', () => {
    const rank = { pending: 0, blocked: 1, conditional: 2, clear: 3 };
    const worst = report.agents.reduce(
      (acc, a) => (rank[a.verdict] < rank[acc] ? a.verdict : acc),
      'clear' as typeof report.verdict,
    );
    expect(report.verdict).toBe(worst);
  });
});

describe('the hand-offs are real dependencies, not decoration', () => {
  const { report } = build();

  it('connects every edge to a node that exists', () => {
    const nodes = new Set<string>([...DISCIPLINES, 'brief', 'result']);
    for (const h of report.handoffs) {
      expect(nodes.has(h.from)).toBe(true);
      expect(nodes.has(h.to)).toBe(true);
      expect(h.from).not.toBe(h.to);
    }
  });

  it('lists each hand-off on both the sending and the receiving agent', () => {
    // The dashboard reads these two lists independently. If they disagree, one
    // side of the card is describing a hand-off the other does not make.
    for (const agent of report.agents) {
      for (const h of agent.consumes) expect(h.to).toBe(agent.discipline);
      for (const h of agent.produces) expect(h.from).toBe(agent.discipline);
    }
    for (const h of report.handoffs) {
      if (h.from !== 'brief') {
        const sender = report.agents.find((a) => a.discipline === h.from)!;
        expect(sender.produces.map((x) => x.id)).toContain(h.id);
      }
      if (h.to !== 'result') {
        const receiver = report.agents.find((a) => a.discipline === h.to)!;
        expect(receiver.consumes.map((x) => x.id)).toContain(h.id);
      }
    }
  });

  it('carries the case its own numbers on the edges', () => {
    const { results, report: r } = build();
    const heat = r.handoffs.find((h) => h.id === 'electrical-to-mechanical')!;
    expect(heat.value).toContain(Math.round(results.architecture.coolingLoadTons).toLocaleString('en-US'));
    const brief = r.handoffs.find((h) => h.id === 'brief-to-electrical')!;
    expect(brief.value).toContain((results.architecture.deployment.totalItKw / 1000).toFixed(2));
  });

  it('runs every return path backwards, because the work is a loop', () => {
    // The cooling design's own draw landing on the electrical sizing, the analyst
    // pricing each engineering choice back to the engineer who made it, the
    // contingency the analyst will allow procurement, and the long-lead item that
    // comes back at the programme. A panel with no feedback edge is a relay.
    const feedback = report.handoffs.filter((h) => h.feedback);
    expect(feedback.map((h) => h.id).sort()).toEqual([
      'financial-to-electrical',
      'financial-to-mechanical',
      'financial-to-procurement',
      'mechanical-to-electrical',
      'procurement-to-pmo',
    ].sort());
  });

  it('prices a point of PUE by running the model, not by estimating it', () => {
    const cheap = build((i) => {
      i.energy.tariffUsdPerKwh = 0.04;
    });
    const dear = build((i) => {
      i.energy.tariffUsdPerKwh = 0.16;
    });
    const value = (r: ReturnType<typeof runPanel>) =>
      r.handoffs.find((h) => h.id === 'financial-to-mechanical')!.value;
    // Four times the tariff has to make a point of PUE worth visibly more.
    expect(value(cheap.report)).not.toBe(value(dear.report));
  });

  it('prices the redundancy step against a bare N build', () => {
    const lean = build((i) => {
      i.technical.electricalRedundancy = 'N';
    });
    const rich = build((i) => {
      i.technical.electricalRedundancy = '2(N+1)';
    });
    const step = (r: ReturnType<typeof runPanel>) =>
      r.handoffs.find((h) => h.id === 'financial-to-electrical')!.value;
    // N over N is nothing, whatever scale the formatter picks for it.
    expect(step(lean.report)).toMatch(/^\$0 /);
    expect(step(rich.report)).not.toMatch(/^\$0 /);
  });
});

describe('a case nobody has filled in', () => {
  it('reports pending rather than judging an empty page', () => {
    const inputs = blankInputs();
    const report = runPanel(inputs, runModel(inputs));
    expect(report.verdict).toBe('pending');
    for (const agent of report.agents) expect(agent.verdict).toBe('pending');
    // And says what it is waiting for rather than passing judgement on nothing.
    expect(report.summary).toContain('Enter a load');
  });

  it('still produces a complete graph, so the diagram is never half-drawn', () => {
    const inputs = blankInputs();
    const report = runPanel(inputs, runModel(inputs));
    expect(report.handoffs).toHaveLength(14);
    for (const h of report.handoffs) expect(h.value.length).toBeGreaterThan(0);
  });
});

describe('a broken case reaches the discipline that owns it', () => {
  it('blocks on mechanical when the density exceeds the cooling envelope', () => {
    const { report } = build((i) => {
      i.technical.coolingType = 'none';
      i.technical.dlcLoadKw = 40_000;
    });
    const mech = report.agents.find((a) => a.discipline === 'mechanical')!;
    const elec = report.agents.find((a) => a.discipline === 'electrical')!;
    expect(mech.verdict).toBe('blocked');
    expect(mech.findings.some((f) => f.status === 'fail')).toBe(true);
    // The fault belongs to the discipline that made the choice. A topology
    // mismatch is not an electrical failure, and the panel must not read as if
    // every discipline is at fault whenever the case is.
    expect(elec.findings.some((f) => f.status === 'fail')).toBe(false);
    expect(report.verdict).toBe('blocked');
  });

  it('blocks on financial when the covenant is breached', () => {
    const { report } = build((i) => {
      i.finance.dscrCovenant = 9;
    });
    const fin = report.agents.find((a) => a.discipline === 'financial')!;
    expect(fin.verdict).toBe('blocked');
    expect(fin.findings.some((f) => f.id === 'dscr-covenant' && f.status === 'fail')).toBe(true);
  });
});

describe('figures are shown at the scale they actually are', () => {
  it('does not round a five-figure annual saving away to $0.0M', () => {
    // What a point of PUE is worth lands in the tens of thousands on a hall this
    // size. A formatter that only knows millions rendered the most actionable
    // number on the panel as "$0.0M", which reads as "this lever is worth
    // nothing" when it is the cheapest one on the sheet.
    const { report } = build();
    const pue = report.handoffs.find((h) => h.id === 'financial-to-mechanical')!;
    expect(pue.value).not.toContain('$0.0M');
    expect(pue.value).toMatch(/^\$[\d,]+k?\/yr per 0\.01 PUE$/);
  });
});
/**
 * The finding that questions the exit multiple.
 *
 * A short lease book at the exit is not a footnote about the lease schedule: it says
 * the multiple is a claim about the letting market rather than about signed income.
 * The finding exists to put that in front of the reader, so what it must never do is
 * stay quiet on the case where it matters.
 */
describe('the lease term left at the exit', () => {
  const waleFinding = (leaseTermYears: number, exitYear = 10) => {
    const i = defaultInputs('dubai');
    const inputs = {
      ...i,
      commercial: { ...i.commercial, leaseTermYears },
      finance: { ...i.finance, exitYear },
    };
    const report = runPanel(inputs, runModel(inputs));
    const financial = report.agents.find((a) => a.discipline === 'financial');
    expect(financial).toBeDefined();
    const found = financial?.findings.find((f) => f.id === 'pe-wale-at-exit');
    expect(found, `no pe-wale-at-exit finding for a ${leaseTermYears}y lease`).toBeDefined();
    return found!;
  };

  it('fails the sale of an asset whose leases have all expired, and says it is empty', () => {
    const f = waleFinding(5);
    expect(f.status).toBe('fail');
    expect(f.value).toContain('0% let');
    expect(f.detail).toMatch(/sold empty/i);
    // The multiple being paid for income that no longer exists is the whole point,
    // so the detail has to carry it rather than leaving the reader to look it up.
    expect(f.detail).toContain(`${defaultInputs('dubai').finance.exitEbitdaMultiple.toFixed(0)}x`);
  });

  it('fails a book with only a year or two left, without calling it empty', () => {
    const f = waleFinding(9);
    expect(f.status).toBe('fail');
    expect(f.detail).not.toMatch(/sold empty/i);
    expect(f.detail).toMatch(/re-let/i);
  });

  it('passes a book that outlasts the sale by a comfortable margin', () => {
    expect(waleFinding(20).status).toBe('pass');
    expect(waleFinding(15).status).toBe('pass');
  });

  it('notes a rolling book rather than passing or failing it', () => {
    const f = waleFinding(0);
    expect(f.status).toBe('note');
    expect(f.value).toMatch(/rolling/i);
  });

  /*
   * The reference case runs 2.96 years, which prints as "3.0 years". If the status is
   * decided on the float it reads as a failure against a floor the printed figure
   * appears to clear, and a reader who cannot reconcile the two stops believing both.
   */
  it('never puts a verdict beside a figure that contradicts it', () => {
    for (const term of [5, 7, 8, 9, 10, 11, 12, 13, 15, 20]) {
      const f = waleFinding(term);
      const shown = Number(/([\d.]+) years/.exec(f.value)?.[1]);
      expect(shown, `unparseable value ${f.value}`).not.toBeNaN();
      if (f.status === 'fail' && shown > 0) expect(shown).toBeLessThan(3);
      if (f.status === 'warn') {
        expect(shown).toBeGreaterThanOrEqual(3);
        expect(shown).toBeLessThan(5);
      }
      if (f.status === 'pass') expect(shown).toBeGreaterThanOrEqual(5);
    }
  });

  it('warns on the shipped ten-year lease rather than staying silent about it', () => {
    const f = waleFinding(10);
    expect(f.status).toBe('warn');
    expect(f.detail).toMatch(/re-letting risk/i);
  });
});
