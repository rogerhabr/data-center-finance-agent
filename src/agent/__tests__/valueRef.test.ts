import { describe, expect, it } from 'vitest';
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY } from '../../engine/reference.js';
import {
  ALLOWED_TOKENS,
  lintFragments,
  renderStatement,
  resolveRef,
  type Fragment,
  type RecordedCall,
} from '../valueRef.js';

const calls: RecordedCall[] = [
  {
    id: 'call_1',
    tool: 'run_model',
    result: {
      returns: { equityIrrPct: 14.237, npvUsd: 48_210_900, dscrMin: 1.42 },
      blendedEnergyCostUsdPerKwh: 0.0985,
      architecture: { coolingLoadTons: null, facilityLoadMw: 13.2 },
      label: 'Dubai 10 MW',
    },
  },
];

describe('the lint on text fragments', () => {
  it('passes prose with no digits', () => {
    // "clears the hurdle" was here until 2026-10-23, and is now a relation finding of its
    // own: it is a claim about which side of a threshold a figure falls on, asserted in
    // prose where nothing can check it. See comparison.test.ts.
    expect(lintFragments([{ text: 'The equity return depends on the exit.' }])).toHaveLength(0);
  });

  it.each([
    ['a bare integer', 'The IRR is 14 percent.'],
    ['a decimal', 'The IRR is 14.2%.'],
    ['a thousands separator', 'Capex is 48,210,900 dollars.'],
    ['a year', 'Closing is in 2027.'],
    ['a count', 'There are 12 chillers.'],
    ['a hedged quantity', 'Roughly 20 megawatts.'],
    ['a digit inside a word', 'Phase2 is funded.'],
  ])('rejects %s', (_label, text) => {
    /*
     * One FIGURE finding, which is what these cases are about. Two of the fixtures hedge
     * with "roughly", which is also a relation finding since 2026-10-23 — a hedge is a
     * claim about distance and the engine can give the distance. Counting only the figure
     * findings keeps the guard against reporting one figure twice while letting the second
     * kind through.
     */
    expect(lintFragments([{ text }]).filter((f) => f.kind === 'figure')).toHaveLength(1);
  });

  // No exceptions for the convenient cases. A rule that lets years and counts through is
  // the rule this one replaces.
  it('offers no allowance for years or counts', () => {
    const findings = lintFragments([{ text: 'In 2027 the 3 banks fund 60 percent.' }]);
    expect(findings).toHaveLength(1);
    expect(findings[0].offending).toContain('2027');
    expect(findings[0].offending).toContain('3');
    expect(findings[0].offending).toContain('60');
  });

  it('never flags a reference, only text', () => {
    const fragments: Fragment[] = [
      { text: 'Equity IRR is ' },
      { ref: { call: 'call_1', path: 'returns.equityIrrPct', format: 'percent' } },
    ];
    expect(lintFragments(fragments)).toHaveLength(0);
  });

  it('reports which fragment offended, so the agent can be told', () => {
    const findings = lintFragments([{ text: 'fine' }, { text: 'not 7 fine' }]);
    expect(findings).toHaveLength(1);
    expect(findings[0].index).toBe(1);
    expect(findings[0].offending).toBe('7');
  });
});

describe('the redundancy topologies, which are names and not quantities', () => {
  it('derives its allowlist from the tables rather than a typed list', () => {
    expect(ALLOWED_TOKENS.length).toBeGreaterThan(0);
    for (const token of ALLOWED_TOKENS) expect(token).toMatch(/\d/);
  });

  it('accepts every digit-bearing topology the product actually offers', () => {
    const keys = [
      ...Object.keys(ELECTRICAL_REDUNDANCY),
      ...Object.keys(MECHANICAL_REDUNDANCY),
    ].filter((k) => /\d/.test(k));
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(lintFragments([{ text: `The plant is ${key} throughout.` }]), key).toHaveLength(0);
    }
  });

  // Longest-first matching. "2(N+1)" must be consumed whole, or its inner "2N"-ish
  // fragments leave stray digits behind and a legitimate term is rejected.
  it('consumes a compound topology whole', () => {
    expect(lintFragments([{ text: 'Electrically 2(N+1), mechanically N+1.' }])).toHaveLength(0);
  });

  it('still rejects a quantity sitting next to a topology', () => {
    expect(lintFragments([{ text: 'N+1 plant at 85 percent load.' }])).toHaveLength(1);
  });
});

describe('resolving a reference', () => {
  it('reads the figure the engine recorded', () => {
    const r = resolveRef({ call: 'call_1', path: 'returns.equityIrrPct', format: 'percent' }, calls);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toBeCloseTo(14.237, 3);
    expect(r.rendered).toBe('14.24%');
  });

  it('refuses a call that was never made', () => {
    const r = resolveRef({ call: 'call_nope', path: 'returns.equityIrrPct' }, calls);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('unknown_call');
  });

  // The case the whole design exists for: the model cites a figure it imagined.
  it('refuses a path the engine never produced', () => {
    const r = resolveRef({ call: 'call_1', path: 'returns.leveredMoic' }, calls);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('missing_path');
  });

  it('refuses a path that is not a number', () => {
    const r = resolveRef({ call: 'call_1', path: 'label' }, calls);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('not_a_number');
  });

  // null is the engine's answer for a quantity it cannot work out. It must reach the
  // reader as unknown — not as zero, and not as a broken reference either.
  it('renders an engine null as unknown rather than zero', () => {
    const r = resolveRef({ call: 'call_1', path: 'architecture.coolingLoadTons' }, calls);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toBeNull();
    expect(r.rendered).toBe('unknown');
    expect(r.rendered).not.toContain('0');
  });

  it('formats without changing the figure', () => {
    const asUsd = resolveRef({ call: 'call_1', path: 'returns.npvUsd', format: 'usd' }, calls);
    const asNumber = resolveRef({ call: 'call_1', path: 'returns.npvUsd' }, calls);
    expect(asUsd.ok && asNumber.ok).toBe(true);
    if (!asUsd.ok || !asNumber.ok) return;
    expect(asUsd.value).toBe(asNumber.value);
    expect(asUsd.rendered).toBe('$48,210,900');
  });

  it('never rounds a sub-dollar price to nothing under usd', () => {
    // The live run of 2026-10-18 said "$0 per kWh" for a blended cost of $0.0985.
    const r = resolveRef({ call: 'call_1', path: 'blendedEnergyCostUsdPerKwh', format: 'usd' }, calls);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rendered).toBe('$0.0985');
    const whole = resolveRef({ call: 'call_1', path: 'returns.npvUsd', format: 'usd' }, calls);
    expect(whole.ok && whole.rendered).toBe('$48,210,900');
  });

  it('appends a unit as a label', () => {
    const r = resolveRef(
      { call: 'call_1', path: 'architecture.facilityLoadMw', format: 'number', unit: 'MW' },
      calls,
    );
    expect(r.ok && r.rendered).toBe('13.2 MW');
  });
});

describe('rendering a whole statement', () => {
  it('interleaves text and resolved figures', () => {
    const out = renderStatement(
      [
        { text: 'Equity IRR is ' },
        { ref: { call: 'call_1', path: 'returns.equityIrrPct', format: 'percent' } },
        { text: ' against a minimum DSCR of ' },
        { ref: { call: 'call_1', path: 'returns.dscrMin', format: 'ratio' } },
        { text: '.' },
      ],
      calls,
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('Equity IRR is 14.24% against a minimum DSCR of 1.42×.');
  });

  // Fail closed, both ways. A statement nine-tenths sourced reads exactly like one that
  // is entirely sourced, so neither is rendered partially.
  it('refuses the whole statement when one reference does not resolve', () => {
    const out = renderStatement(
      [{ text: 'The levered multiple is ' }, { ref: { call: 'call_1', path: 'returns.moic' } }],
      calls,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.unresolved).toHaveLength(1);
    expect(out.unresolved[0].detail).toContain('moic');
  });

  it('refuses the whole statement when text carries a digit', () => {
    const out = renderStatement([{ text: 'The IRR is about 14%.' }], calls);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.lint).toHaveLength(1);
  });

  it('reports lint and unresolved references together, not one at a time', () => {
    const out = renderStatement(
      [{ text: 'Capex 48m and ' }, { ref: { call: 'call_1', path: 'nope' } }],
      calls,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.lint).toHaveLength(1);
    expect(out.unresolved).toHaveLength(1);
  });

  it('renders an unknown figure inside an otherwise good statement', () => {
    const out = renderStatement(
      [
        { text: 'Rejection duty is ' },
        { ref: { call: 'call_1', path: 'architecture.coolingLoadTons', format: 'integer' } },
        { text: '.' },
      ],
      calls,
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe('Rejection duty is unknown.');
  });
});

/*
 * Added after the first live run, which showed the model unable to write a ref: it tried
 * the tool name, "latest" and a step number, said it could not read the tool-use ids, and
 * finished three goals out of five without the figure each was asked for.
 */
describe('naming a call by tool rather than by id', () => {
  const two: RecordedCall[] = [
    { id: 'toolu_a', tool: 'run_model', result: { minDscr: 1.1 } },
    { id: 'toolu_b', tool: 'run_checks', result: { checks: { count: 3 } } },
    { id: 'toolu_c', tool: 'run_model', result: { minDscr: 1.4 } },
  ];

  it('still resolves an id', () => {
    const r = resolveRef({ call: 'toolu_a', path: 'minDscr', format: 'ratio' }, two);
    expect(r).toMatchObject({ ok: true, value: 1.1 });
  });

  it('resolves a tool name to that tool\'s latest result, not its first', () => {
    const r = resolveRef({ call: 'run_model', path: 'minDscr', format: 'ratio' }, two);
    expect(r).toMatchObject({ ok: true, value: 1.4, rendered: '1.40×' });
  });

  it('resolves "latest" to the most recent call of any tool', () => {
    const r = resolveRef({ call: 'latest', path: 'minDscr' }, two);
    expect(r).toMatchObject({ ok: true, value: 1.4 });
  });

  it('refuses a tool that was never called, and a step number', () => {
    expect(resolveRef({ call: 'get_reference', path: 'x' }, two).ok).toBe(false);
    expect(resolveRef({ call: '3', path: 'minDscr' }, two).ok).toBe(false);
  });

  it('prefers an id over a tool of the same name, so an id can never be shadowed', () => {
    const odd: RecordedCall[] = [
      { id: 'run_model', tool: 'run_checks', result: { v: 1 } },
      { id: 'x', tool: 'run_model', result: { v: 2 } },
    ];
    expect(resolveRef({ call: 'run_model', path: 'v' }, odd)).toMatchObject({ ok: true, value: 1 });
  });
});

describe('numbers written as words', () => {
  it.each([
    ['a spelt count', 'the year-ten exit'],
    ['an ordinal', 'the third tier'],
    ['a multiplier', 'roughly double the plant'],
    ['a large round word', 'a hundred racks'],
    ['capitalised', 'Twenty chillers.'],
  ])('rejects %s', (_label, text) => {
    const findings = lintFragments([{ text }]).filter((f) => f.kind === 'figure');
    expect(findings).toHaveLength(1);
  });

  it('names the word that offended', () => {
    expect(lintFragments([{ text: 'the year-ten exit' }])[0].offending).toBe('ten');
  });

  it.each([
    ['one, which is a pronoun', 'one more run and one failure at a time'],
    ['first and second, which are idiom', 'the first stabilised year and a second look'],
    ['half and quarter', 'half the hall and a quarter of the load'],
    ['a word that contains a number word', 'the tenant and the attendance'],
    ['a topology name', 'the plant is 2N'],
  ])('passes %s', (_label, text) => {
    expect(lintFragments([{ text }])).toHaveLength(0);
  });

  it('reports digits and words together', () => {
    const [f] = lintFragments([{ text: 'twelve of the 40 racks' }]);
    expect(f.offending).toContain('40');
    expect(f.offending).toContain('twelve');
  });
});
