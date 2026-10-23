import { describe, expect, it } from 'vitest';
import { DOCUMENTS, LIFECYCLE } from '../../agent/documents.js';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { extractEntry, handEntry, recordEntry } from '../../engine/ledger.js';
import { populateProject } from '../../agents/populate.js';
import { buildCaseGrid, displayValue, fieldPaths, optionsFor } from '../model.js';

describe('the case grid', () => {
  it('has one row for every field in the figure-bearing sections, and names each of them', () => {
    const inputs = defaultInputs('abu-dhabi');
    const grid = buildCaseGrid(inputs);
    const paths = fieldPaths(inputs);
    expect(grid.rows.map((r) => r.path).sort()).toEqual([...paths].sort());
    expect(new Set(grid.rows.map((r) => r.path)).size).toBe(grid.rows.length);
    // Every row is named by a registry. The denominator is printed so a silent drop shows.
    expect(paths.length).toBeGreaterThan(100);
    expect(grid.unnamed, `unnamed fields: ${grid.unnamed.join(', ')}`).toEqual([]);
    for (const r of grid.rows) expect(r.label, r.path).not.toBe(r.path);
  });

  it('puts the documented fields first, in lifecycle order, under the step of the document that settles them', () => {
    const grid = buildCaseGrid(defaultInputs());
    const stepIds = LIFECYCLE.map((s) => s.id as string);
    const groupIds = grid.groups.map((g) => g.id as string);
    const documented = groupIds.filter((id) => stepIds.includes(id));
    expect(documented).toEqual(stepIds.filter((id) => documented.includes(id)));
    // The documented groups precede every section group.
    const firstSection = groupIds.findIndex((id) => id.startsWith('section:'));
    expect(groupIds.slice(firstSection).every((id) => id.startsWith('section:'))).toBe(true);
    // The tariff sits under the site step, with the utility tariff document beside it.
    const tariff = grid.rows.find((r) => r.path === 'energy.tariffUsdPerKwh')!;
    expect(tariff.group).toBe('site');
    expect(tariff.documents.map((d) => d.id)).toEqual(['utility-tariff']);
    expect(tariff.documents[0].status).toBe('missing');
    // Every settled field is in a lifecycle group, not a section group.
    const settled = new Set(DOCUMENTS.flatMap((d) => d.settles));
    for (const r of grid.rows) {
      if (settled.has(r.path)) expect(stepIds, r.path).toContain(r.group);
      else expect(r.group, r.path).toMatch(/^section:/);
    }
  });

  it('reads basis, source and agent from the ledger, and shows no entry as unrecorded rather than as an estimate', () => {
    const base = defaultInputs('abu-dhabi');
    const unrecorded = buildCaseGrid(base).rows.find((r) => r.path === 'energy.tariffUsdPerKwh')!;
    expect(unrecorded.state).toBe('unrecorded');
    expect(unrecorded.entry).toBeNull();
    expect(unrecorded.standing).toMatch(/No record/);

    const read = extractEntry({ id: 'utility-tariff', name: 'DEWA.pdf' }, { quote: '0.38', page: 1 });
    const withEntry = { ...base, ledger: recordEntry(base.ledger, 'energy.tariffUsdPerKwh', read) };
    const row = buildCaseGrid(withEntry).rows.find((r) => r.path === 'energy.tariffUsdPerKwh')!;
    expect(row.state).toBe('published');
    expect(row.standing).toBe(read.source);
    expect(row.entry?.agent).toBe('extract');

    const hand = { ...base, ledger: recordEntry(base.ledger, 'finance.gearingPct', handEntry()) };
    expect(buildCaseGrid(hand).rows.find((r) => r.path === 'finance.gearingPct')!.state).toBe('estimated');
  });

  it('shows the IT load as derived whatever the ledger says, because nobody writes it', () => {
    const base = defaultInputs();
    const lying = { ...base, ledger: recordEntry(base.ledger, 'technical.itLoadMw', handEntry()) };
    const row = buildCaseGrid(lying).rows.find((r) => r.path === 'technical.itLoadMw')!;
    expect(row.state).toBe('derived');
    expect(row.standing).toMatch(/summed/);
  });

  it('tallies the states over all rows, and a populated case has entries where the populator wrote', () => {
    const blank = buildCaseGrid(blankInputs());
    // Everything unrecorded but the one derived input, the load.
    expect(blank.tally.derived).toBe(1);
    expect(blank.tally.unrecorded).toBe(blank.rows.length - 1);
    const populated = populateProject({ projectName: 'T', region: 'abu-dhabi', itLoadMw: 10, liquidSharePct: 70 }).inputs;
    const grid = buildCaseGrid(populated);
    const recorded = grid.tally.published + grid.tally.derived + grid.tally.estimated;
    expect(recorded).toBeGreaterThan(20);
    expect(recorded + grid.tally.unrecorded).toBe(grid.rows.length);
    // The populator's own tally of figure fields is what the grid counts as recorded, plus the derived load.
    expect(grid.rows.find((r) => r.path === 'technical.coolingType')!.entry?.agent).toBe('populate');
  });

  it('types each cell by its value and the option tables, and writes a value for display', () => {
    const grid = buildCaseGrid(defaultInputs('abu-dhabi'));
    const by = (p: string) => grid.rows.find((r) => r.path === p)!;
    expect(by('finance.gearingPct').kind).toBe('number');
    expect(by('technical.projectName').kind).toBe('text');
    expect(by('technical.electricalRoomsOnCentralPlant').kind).toBe('flag');
    expect(by('technical.coolingType').kind).toBe('option');
    expect(by('technical.coolingType').display).toBe('Hybrid (DLC + air)');
    expect(by('technical.region').display).toMatch(/Abu Dhabi/);
    expect(optionsFor('technical.electricalRedundancy')!.map((o) => o.value)).toContain('4N/3');
    expect(optionsFor('finance.gearingPct')).toBeNull();
    expect(displayValue(1234.5678, null)).toBe('1,234.5678');
    expect(displayValue(Number.NaN, null)).toBeNull();
    expect(displayValue('', null)).toBeNull();
    expect(displayValue(true, null)).toBe('yes');
  });
});
