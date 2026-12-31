import { describe, expect, it } from 'vitest';
import { runModel } from '../../engine/model.js';
import { runChecks } from '../../engine/checks.js';
import { runPanel } from '../../agents/panel.js';
import { REGIONS } from '../../engine/reference.js';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import type { RegionKey } from '../../engine/types.js';
import { readFileSync } from 'node:fs';
import { derivedName, spokenName } from '../said.js';

/**
 * Every title the voice can be handed.
 *
 * Not a fixture: the labels are collected from the engine and the panel running on every
 * region's defaults and on a blank case, so a check added tomorrow is in the universe the
 * day it is added, and a title that composes itself from the inputs (the hurdle check names
 * its basis) appears in each form it takes.
 */
function universe(): Map<string, string> {
  const seen = new Map<string, string>();
  /*
   * First the registries as written, so a finding that fires only in some state (covenant
   * headroom fires only when the cover is close to the covenant) is in the universe whether
   * or not a default case happens to trip it. Static labels only; the composed ones below
   * come from running the cases.
   */
  for (const file of ['src/engine/checks.ts', 'src/engine/plausibility.ts', 'src/agents/panel.ts', 'src/pmo/pmo.ts', 'src/procurement/agent.ts']) {
    const source = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
    for (const m of source.matchAll(/id: '([a-z][a-z0-9-]*)',\s*\n\s*label: '([^']+)'/g)) seen.set(m[1], m[2]);
  }
  const cases = [
    ...(Object.keys(REGIONS) as RegionKey[]).map((r) => defaultInputs(r)),
    blankInputs('dubai'),
  ];
  for (const inputs of cases) {
    const results = runModel(inputs);
    for (const c of runChecks(inputs, results)) seen.set(`check:${c.id}`, c.label);
    for (const a of runPanel(inputs, results).agents) {
      for (const f of a.findings) seen.set(`${a.discipline}:${f.id}`, f.label);
    }
  }
  return seen;
}

/* A heading-word: fine in a column, never said. */
const HEADING_WORDS = /\b(plausible|workable|achievable|within|consistent|struck|levelised|modelled|converges|appetite|envelope)\b/i;
/* An acronym the voice would have to spell. PUE, UPS, CDU and IT are said as letters by the people who use them, and WACC as a word. */
const SPELLED = /\b(DSCR|ICR|LLCR|IRR|NPV|MOIC|EBITDA|COD|COP|FWS|TCS|DLC|DSRA|LCOE|BOQ|CRAH|MW|kW)\b/;
const MAX_WORDS = 7;

describe('what a check is called out loud', () => {
  const all = universe();

  it('gives every title the platform can produce a name a person would say', () => {
    const rows: string[] = [];
    const failures: string[] = [];
    for (const [id, label] of [...all].sort()) {
      const said = spokenName(id, label);
      const words = said.split(/\s+/).length;
      const why = [
        words > MAX_WORDS ? `${words} words` : '',
        HEADING_WORDS.test(said) ? `heading-word "${said.match(HEADING_WORDS)?.[0]}"` : '',
        SPELLED.test(said) ? `spelled "${said.match(SPELLED)?.[0]}"` : '',
        /^[A-Z][a-z]/.test(said) ? 'capitalised' : '',
        /[.;:]$/.test(said) ? 'punctuated' : '',
      ].filter(Boolean);
      rows.push(`${why.length ? '✗' : ' '} ${id.padEnd(44)} ${label.padEnd(58)} → ${said}${why.length ? `   [${why.join(', ')}]` : ''}`);
      if (why.length) failures.push(`${id}: "${said}" (${why.join(', ')})`);
    }
    console.log(`\n${rows.join('\n')}\n\n${all.size} titles, ${failures.length} unsaid`);
    /* The denominator: the universe is the point, so it is printed and bounded, not assumed. */
    expect(all.size).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  });

  it('derives most names from the title alone, and says how many it could not', () => {
    /* By title, not by id: a discipline re-reports the engine's checks under its own prefix. */
    const titles = new Map<string, string>();
    for (const [id, label] of all) titles.set(label, id);
    let tabled = 0;
    for (const [label, id] of titles) if (spokenName(id, label) !== derivedName(label)) tabled += 1;
    console.log(`${tabled} of ${titles.size} titles are named by the table, ${titles.size - tabled} by the rule`);
    /*
     * A ceiling that only falls, like the palette count. The table is where the rule gave up:
     * 54 of 97 titles on the day this was written, because most column headings do not
     * shorten into speech by a rule — "Operating economics clear levelised cost" has to become
     * "whether the price clears the cost", and no regex knows that. A new check should get its
     * name from the rule where it can; a table entry added without need moves this number up.
     */
    expect(tabled).toBeLessThanOrEqual(54);
  });

  it('keeps an acronym the trade says as letters', () => {
    expect(spokenName('check:pue-vs-topology', 'PUE achievable for cooling topology')).toBe('the PUE for the cooling topology');
    expect(spokenName('electrical:elec-ups-sizing', 'UPS installed against critical load')).toBe('the UPS sizing');
  });

  it('expands the ones it does not', () => {
    expect(spokenName('check:dscr-covenant', 'Minimum DSCR above covenant')).toBe('the debt cover against the covenant');
    expect(spokenName('check:irr-vs-hurdle', 'Project IRR above the WACC')).toBe('the project return against the WACC');
    expect(spokenName('check:irr-vs-hurdle', 'Project IRR above the hurdle')).toBe('the project return against the hurdle');
    expect(spokenName('check:ebitda-margin', 'Stabilised EBITDA margin plausible')).toBe('the stabilised operating margin');
  });

  it('finds a tabled name under any prefix the agenda uses', () => {
    expect(spokenName('financial:pe-j-curve', 'Depth and length of the J-curve')).toBe('the J curve');
    expect(spokenName('pe-j-curve', 'Depth and length of the J-curve')).toBe('the J curve');
  });

  it('never returns the title unchanged', () => {
    for (const [id, label] of all) expect(spokenName(id, label)).not.toBe(label);
  });
});
