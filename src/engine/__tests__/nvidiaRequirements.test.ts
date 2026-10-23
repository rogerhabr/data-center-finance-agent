import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { generateCase } from '../fuzz/generate.js';
import { adviseInputs } from '../advice.js';
import { runPanel } from '../../agents/panel.js';
import { analyseNvidiaRequirements } from '../nvidia/analyse.js';
import {
  NVIDIA_REQUIREMENTS,
  nvidiaProvenance,
  requirementTally,
  type NvidiaRequirement,
} from '../nvidia/requirements.js';

/**
 * The register as it ships, and as it will be once the documents are read.
 *
 * Every path that handles a requirement somebody has actually read is dead code today,
 * because nothing has been read: the documents are in the user's own store and this
 * environment cannot reach it. Dead code that will one day carry a compliance verdict in
 * front of a vendor is exactly the code to test now, on constructed requirements, rather
 * than the first time a real figure lands in it.
 */

const inputs = defaultInputs('dubai');

/** A requirement with whatever value the case under test needs. */
const requirement = (over: Partial<NvidiaRequirement> = {}): NvidiaRequirement => ({
  id: 'nvidia.test.thing',
  architecture: 'rack-scale',
  discipline: 'mechanical',
  label: 'A thing',
  sense: 'max',
  unit: '°C',
  binds: 'technical.fwsLiquidSupplyTempC',
  why: 'Because.',
  value: {
    state: 'sourced',
    value: 99,
    basis: 'published',
    source: 'NVIDIA DSX Reference Rev C, 2026-01',
    method: 'Table 4.1',
    verified: true,
    verifiedOn: '2026-01-15',
  },
  ...over,
});

describe('the NVIDIA register as it ships', () => {
  it('holds requirements and has read none of them', () => {
    const tally = requirementTally();
    expect(tally.total).toBeGreaterThan(0);
    expect(tally.total).toBe(NVIDIA_REQUIREMENTS.length);
    expect(tally.unread).toBe(tally.total);
    expect(tally.sourced).toBe(0);
    // And nothing has been quietly guessed to fill the gap.
    expect(tally.estimated).toBe(0);
  });

  it('gives every requirement a unique id and somewhere to settle it', () => {
    const ids = NVIDIA_REQUIREMENTS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of NVIDIA_REQUIREMENTS) {
      expect(r.id, `${r.id} is not namespaced`).toMatch(/^nvidia\./);
      if (r.value.state === 'unread') {
        expect(r.value.verifyAt, `${r.id} has nowhere to settle it`).toBeTruthy();
        expect(r.value.value, `${r.id} is unread but carries a figure`).toBeNull();
      }
    }
  });

  /*
   * The property the whole design rests on. With requirements unread there is no
   * arrangement of inputs that produces a compliance claim, so no case can ever show a
   * clean NVIDIA sheet on the strength of documents nobody opened.
   */
  it('cannot report compliance on any case while anything is unread', () => {
    for (const region of ['dubai', 'kuwait-city', 'singapore'] as const) {
      const analysis = analyseNvidiaRequirements(defaultInputs(region));
      expect(analysis.compliant, `${region} reported a verdict`).toBeNull();
      expect(analysis.meets).toBe(0);
      expect(analysis.unassessable).toBe(NVIDIA_REQUIREMENTS.length);
      expect(analysis.why).toMatch(/unknown rather than absent/i);
    }
  });

  it('says where each unassessable requirement is settled', () => {
    for (const finding of analyseNvidiaRequirements(inputs).findings) {
      expect(finding.outcome).toBe('unassessable');
      expect(finding.verifyAt, `${finding.id} has no verifyAt on the finding`).toBeTruthy();
      expect(finding.detail).toMatch(/unknown — not assumed/i);
    }
  });

  it('keeps unread requirements out of the provenance register', () => {
    // They carry no figure, so counting them as estimates would inflate the estimate
    // tally with things nobody estimated.
    expect(nvidiaProvenance()).toEqual([]);
  });

  it('does not restate rack power, which platforms.ts already sources', () => {
    for (const r of NVIDIA_REQUIREMENTS) {
      expect(r.id, `${r.id} looks like a second copy of rack power`).not.toMatch(/rackKw|rackPower/i);
    }
  });
});

describe('the register once a requirement has been read', () => {
  it('passes a design inside a maximum', () => {
    const [finding] = analyseNvidiaRequirements(inputs, [requirement()]).findings;
    expect(inputs.technical.fwsLiquidSupplyTempC).toBeLessThan(99);
    expect(finding.outcome).toBe('meets');
    expect(finding.detail).toContain('NVIDIA DSX Reference Rev C');
  });

  it('fails a design over a maximum, and says so as a breach', () => {
    const tight = requirement({
      value: { ...(requirement().value as any), value: 1 },
    });
    const analysis = analyseNvidiaRequirements(inputs, [tight]);
    expect(analysis.findings[0].outcome).toBe('breaches');
    expect(analysis.findings[0].detail).toMatch(/exceeds the maximum/i);
    // A breach is a definite answer, unlike an unread requirement.
    expect(analysis.compliant).toBe(false);
  });

  it('handles a minimum in the other direction', () => {
    const min = requirement({
      sense: 'min',
      value: { ...(requirement().value as any), value: 1 },
    });
    expect(analyseNvidiaRequirements(inputs, [min]).findings[0].outcome).toBe('meets');
    const tooHigh = requirement({
      sense: 'min',
      value: { ...(requirement().value as any), value: 999 },
    });
    const finding = analyseNvidiaRequirements(inputs, [tooHigh]).findings[0];
    expect(finding.outcome).toBe('breaches');
    expect(finding.detail).toMatch(/below the minimum/i);
  });

  it('checks a window at both ends', () => {
    const design = inputs.technical.fwsLiquidSupplyTempC;
    const inside = requirement({
      sense: 'window',
      value: { ...(requirement().value as any), value: [design - 1, design + 1] },
    });
    expect(analyseNvidiaRequirements(inputs, [inside]).findings[0].outcome).toBe('meets');
    for (const band of [
      [design + 1, design + 5],
      [design - 5, design - 1],
    ] as const) {
      const outside = requirement({
        sense: 'window',
        value: { ...(requirement().value as any), value: band },
      });
      expect(
        analyseNvidiaRequirements(inputs, [outside]).findings[0].outcome,
        `band ${band.join('–')} against ${design}`,
      ).toBe('breaches');
    }
  });

  /*
   * A requirement that is a procedure or a materials list has no number to compare, so
   * reading it is progress and is still not a check. Reporting it as met would be the
   * register marking its own homework.
   */
  it('leaves a stated requirement unassessable even once it has been read', () => {
    const stated = requirement({
      sense: 'stated',
      value: { ...(requirement().value as any), value: null },
    });
    const analysis = analyseNvidiaRequirements(inputs, [stated]);
    expect(analysis.findings[0].outcome).toBe('unassessable');
    expect(analysis.findings[0].detail).toMatch(/checked by review/i);
    expect(analysis.compliant).toBeNull();
  });

  it('says a known requirement with no model input is a gap in the model', () => {
    const unbound = requirement({ binds: null });
    const finding = analyseNvidiaRequirements(inputs, [unbound]).findings[0];
    expect(finding.outcome).toBe('unassessable');
    expect(finding.detail).toMatch(/gap in the model, not in the register/i);
  });

  it('reaches a positive verdict only when every requirement is read and met', () => {
    // The state the harness is built to arrive at. Untested, it would be the first thing
    // a real figure exercised.
    const analysis = analyseNvidiaRequirements(inputs, [requirement(), requirement({ id: 'nvidia.test.other' })]);
    expect(analysis.unassessable).toBe(0);
    expect(analysis.breaches).toBe(0);
    expect(analysis.compliant).toBe(true);
    expect(analysis.why).toMatch(/read and met/i);
  });

  it('will not report compliance while one requirement of many is unread', () => {
    const analysis = analyseNvidiaRequirements(inputs, [
      requirement(),
      requirement({
        id: 'nvidia.test.unread',
        value: { state: 'unread', value: null, verifyAt: 'somewhere', method: 'look' },
      }),
    ]);
    expect(analysis.meets).toBe(1);
    expect(analysis.unassessable).toBe(1);
    expect(analysis.compliant).toBeNull();
  });

  it('lets a breach outrank an unread requirement, because a breach is known', () => {
    const analysis = analyseNvidiaRequirements(inputs, [
      requirement({ value: { ...(requirement().value as any), value: 1 } }),
      requirement({
        id: 'nvidia.test.unread',
        value: { state: 'unread', value: null, verifyAt: 'somewhere', method: 'look' },
      }),
    ]);
    expect(analysis.compliant).toBe(false);
  });

  it('carries a read figure into the provenance register, with the document to settle it', () => {
    const [entry] = nvidiaProvenance([requirement()]);
    expect(entry.basis).toBe('published');
    expect(entry.verified).toBe(true);
    expect(entry.verifiedOn).toBe('2026-01-15');
    // No URL exists for a document like this, so the audit's "no url and no verifyAt"
    // rule has to be satisfied by naming the document and its section.
    expect(entry.verifyAt).toContain('NVIDIA DSX Reference Rev C');
    expect(entry.verifyAt).toContain('Table 4.1');
  });

  it('carries an estimate as an estimate, never as published', () => {
    const guessed = requirement({
      value: {
        state: 'estimated',
        value: 40,
        basis: 'estimated',
        source: 'Judgement pending the DSX documents',
        method: 'Nothing published; a placeholder.',
        verifyAt: 'NVIDIA DSX — liquid cooling',
      },
    });
    const [entry] = nvidiaProvenance([guessed]);
    expect(entry.basis).toBe('estimated');
    expect(entry.verified).toBe(false);
    expect(requirementTally([guessed]).estimated).toBe(1);
  });
});

/**
 * The register on the panel.
 *
 * A reference nobody consumes is documentation, not a harness, so the register raises one
 * finding per discipline that owns some of it. Two things have to hold: it stays quiet on
 * a case that is not NVIDIA, and the verdict a discipline shows agrees with the findings
 * it shows. The second caught a real defect — the finding was added to the mechanical
 * agent's list but not to its verdict, so a breached vendor requirement would have
 * printed as a failing row above a verdict that ignored it.
 */
describe('the register on the panel', () => {
  const panelFor = (platformId: string) => {
    const base = defaultInputs('dubai');
    const withPlatform = { ...base, technical: { ...base.technical, platformId } };
    return runPanel(withPlatform, runModel(withPlatform));
  };
  const nvidiaRows = (report: ReturnType<typeof runPanel>) =>
    report.agents.flatMap((a) =>
      a.findings.filter((f) => f.id === 'nvidia-requirements').map((f) => ({ discipline: a.discipline, f })),
    );

  it('says nothing on a case that has not selected an NVIDIA platform', () => {
    expect(nvidiaRows(panelFor(''))).toEqual([]);
    expect(nvidiaRows(panelFor('amd-helios-mi455x'))).toEqual([]);
  });

  it('raises it on an NVIDIA platform, and warns rather than passing', () => {
    const rows = nvidiaRows(panelFor('nvidia-gb200-nvl72'));
    expect(rows.length).toBeGreaterThan(0);
    for (const { f } of rows) {
      expect(f.status).toBe('warn');
      expect(f.value).toMatch(/unchecked/);
      expect(f.detail).toMatch(/unknown, not assumed/i);
    }
  });

  /*
   * Every requirement reaches exactly one discipline. A requirement in no discipline is
   * invisible on the panel however carefully it was written down; one in two is counted
   * twice and makes the register look larger than it is.
   */
  it('partitions the register across the disciplines that own it', () => {
    const rows = nvidiaRows(panelFor('nvidia-gb200-nvl72'));
    const counted = rows.reduce((n, { f }) => n + Number(/of (\d+)/.exec(f.value)?.[1] ?? 0), 0);
    expect(counted).toBe(NVIDIA_REQUIREMENTS.length);
    expect(new Set(rows.map((r) => r.discipline)).size).toBe(rows.length);
  });

  /*
   * The general invariant, asserted for every discipline rather than for this finding.
   * A verdict that disagrees with the findings printed under it is worse than either one
   * alone, because the reader cannot tell which to believe.
   */
  it('shows a verdict that agrees with the findings it shows, on every discipline', () => {
    for (const platformId of ['', 'nvidia-gb200-nvl72', 'amd-helios-mi455x']) {
      for (const agent of panelFor(platformId).agents) {
        const fails = agent.findings.filter((f) => f.status === 'fail').length;
        const warns = agent.findings.filter((f) => f.status === 'warn').length;
        if (fails > 0) {
          expect(agent.verdict, `${agent.discipline} on ${platformId || 'no platform'}`).toBe('blocked');
        } else if (warns > 0) {
          expect(
            agent.verdict,
            `${agent.discipline} on ${platformId || 'no platform'} shows ${warns} warnings`,
          ).not.toBe('clear');
        }
      }
    }
  });
});

/**
 * The one case where the register's verdict is decisive.
 *
 * The mutation this exists for: compute a discipline's verdict from a list that omits the
 * NVIDIA finding while the card still shows it. On any ordinary case it is invisible,
 * because the disciplines are already conditional or blocked for other reasons — measured
 * across 385 cases, only `electrical` ever reaches a clear verdict at all, and only twice.
 *
 * Recorded, not hidden: for `mechanical` and `pmo` this class of defect is **not covered**
 * by any test here. Neither discipline reached a clear verdict on any of those 385 cases,
 * so there is no case on which dropping their NVIDIA finding from the verdict changes an
 * observable answer. What protects them instead is structural — each discipline's findings
 * are bound to one list that feeds both the card and the verdict, so there is no second
 * list to diverge from. That is a stronger guarantee than a test, and it is the reason the
 * duplicated expressions were collapsed rather than tested around.
 */
describe('a verdict that turns on the NVIDIA register', () => {
  /*
   * A stated timeout rather than a tight one. The search runs a full panel per seed until
   * it finds the rare case, which is real work: it passed in six seconds alone and timed
   * out at five in the full suite while a fuzz campaign held all four cores. A test whose
   * result depends on what else the machine is doing is worse than a slow one, and this
   * repository already carries two of those.
   */
  it('flips a clear electrical verdict to conditional, and is therefore counted', () => {
    /*
     * Searched rather than pinned. A seed identifies a case only against a generator
     * version, so `v5/55` would stop being this case the moment the input space is
     * widened; the assertion at the end is what stops the search passing vacuously if
     * the cap becomes too low to find one.
     */
    let found = 0;
    for (let seed = 1n; seed <= 80n && found === 0; seed += 1n) {
      const { inputs } = generateCase(seed);
      if (adviseInputs(inputs).some((a) => a.level === 'stop')) continue;
      const before = runPanel(inputs, runModel(inputs)).agents.find((x) => x.discipline === 'electrical');
      if (before?.verdict !== 'clear') continue;

      found += 1;
      const withNvidia = { ...inputs, technical: { ...inputs.technical, platformId: 'nvidia-gb200-nvl72' } };
      const after = runPanel(withNvidia, runModel(withNvidia)).agents.find((x) => x.discipline === 'electrical');
      expect(after?.findings.some((f) => f.id === 'nvidia-requirements')).toBe(true);
      // The register's warning is the only thing that changed, so it has to be the thing
      // that moved the verdict. If it were left out of the verdict this would stay clear.
      expect(after?.verdict).toBe('conditional');
    }
    expect(
      found,
      'no case within the search had a clear electrical verdict, so this test measured nothing — raise the cap',
    ).toBeGreaterThan(0);
  }, 60_000);
});
