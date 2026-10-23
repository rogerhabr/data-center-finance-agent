import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks.js';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { buildWorkbook } from '../../excel/workbook.js';
import { indexWorkbook, type WorkbookIndex } from '../../excel/index.js';
import { answerWorkbook, asksValue, asksWorkbook, cellFor, through, yearIn } from '../workbookAnswers.js';
import { interpret, respond, emptySession } from '../voice.js';

const inputs = withDerivedInputs(defaultInputs());
const results = runModel(inputs);
let index: WorkbookIndex;
const ask = (said: string, depth = 1) => answerWorkbook(index, said, { inputs, defaultYear: results.stabilisedYear, depth });

beforeAll(() => {
  index = indexWorkbook(buildWorkbook(inputs, results, runChecks(inputs, results)));
});

describe('which sentences are about the workbook', () => {
  it.each([
    'how is the equity irr computed',
    'what formula gives the levelised capacity cost',
    'which sheet has the minimum dscr',
    'where does the delivered tariff come from',
    'what sheets are in the workbook',
    'how is CFADS built up',
    'show me the cell for IDC',
  ])('%s', (said) => expect(asksWorkbook(said)).toBe(true));

  it.each(['what is the equity irr', 'what is pue', 'set the gearing to seventy percent', 'ten megawatts', 'go to the review stage'])('not: %s', (said) =>
    expect(asksWorkbook(said)).toBe(false),
  );

  it('is its own kind in the grammar, ahead of the lexicon and the metric registry', () => {
    expect(interpret('how is the equity irr computed').kind).toBe('workbook');
    expect(interpret('what is the equity irr').kind).toBe('question');
    expect(interpret('what is pue').kind).toBe('explain');
    const reply = respond(emptySession(), interpret('how is the equity irr computed'), results, new Date('2026-10-18T12:00:00Z'));
    expect(reply.workbook).toBe('how is the equity irr computed');
    expect(reply.handoff).toBeNull();
    expect(reply.say).not.toMatch(/\d/);
  });
});

describe('answering from the index', () => {
  it('lists the sheets', () => {
    const a = ask('what sheets are in the workbook');
    expect(a.kind).toBe('sheets');
    expect(a.text).toMatch(/^The workbook has 13 sheets: Cover, /);
  });

  it('says where a figure sits, and where it is repeated', () => {
    const a = ask('which sheet has the minimum dscr');
    expect(a.kind).toBe('where');
    expect(a.text).toContain('Minimum DSCR is on the Returns sheet, row 38, cell C38, in x.');
    expect(a.text).toContain('repeated on Cover row 24');
  });

  it('derives a figure: the formula in words, then the rows it reads with their values', () => {
    const a = ask('how is the energy cost calculated in year 5');
    expect(a.kind).toBe('derive');
    const lines = a.text.split('\n');
    expect(lines[0]).toBe(
      `Energy cost in year 5 is $${Math.round(results.periods[4].energyCostGross).toLocaleString('en-US')}, on the Energy sheet, cell G14. It is computed as [Facility energy consumed, year 5] × 1000 × [Delivered tariff, year 5].`,
    );
    expect(lines[1]).toMatch(/^ {2}Facility energy consumed in year 5 is [\d,]+ MWh, on the Energy sheet, cell G10\. It is computed as /);
    expect(lines[2]).toMatch(/^ {2}Delivered tariff in year 5 is \$0\.\d{4} USD\/kWh, on the Energy sheet, cell G13\./);
  });

  it('follows a Cover cell to the cell it quotes, and reads a literal-percent figure as points', () => {
    const a = ask('how is the equity irr computed');
    expect(a.kind).toBe('derive');
    /*
     * Struck against the engine rather than pinned.
     *
     * It was pinned at 23.05%, which was the default case's return while PUE was entered;
     * the derived PUE moved it to 23.15 and the literal became a figure nobody had
     * recomputed. Reading it off `results` is not circular — the answer comes from the
     * workbook's own formulas and `results` comes from the TypeScript engine, so this
     * asserts the two agree, which is worth more than the constant was.
     */
    // Null would mean the engine could not strike a return at all, which is a different
    // failure and must not quietly become the string "null" inside a passing regex.
    expect(results.equityIrrWithTvPct).not.toBeNull();
    const irr = results.equityIrrWithTvPct!.toFixed(2);
    expect(a.text).toMatch(
      new RegExp(
        `^Levered IRR \\(with TV\\) is ${irr}%, on the Returns sheet, cell C34\\. It is computed as IRR over \\[Equity cash flow including exit, year 1 to year 25\\]`,
      ),
    );
    // The literal-percent trap: 23.15 must not be read as 2315 points.
    expect(a.text).not.toContain(irr.replace('.', ''));
    const cover = index.byRef.get('Cover!B13')!;
    expect(through(index, cover).address).toBe('C34');
  });

  it('reads a fraction as a fraction: the IDC rate is not a percent a hundred times too small', () => {
    const a = ask('how is interest during construction derived');
    expect(a.text).toContain('Rate charged on construction drawings is 0.0725, on the CAPEX sheet, cell C19.');
  });

  it('says an input is an input, with the basis the case records for it', () => {
    const withLedger = structuredClone(inputs);
    withLedger.ledger.entries['energy.tariffUsdPerKwh'] = { basis: 'published', source: 'DEWA tariff schedule 2026, commercial slab', agent: 'hand', at: '2026-10-18T00:00:00Z' };
    const a = answerWorkbook(index, 'where does the delivered tariff come from', { inputs: withLedger, defaultYear: results.stabilisedYear });
    expect(a.text).toContain('Delivered power tariff is $0.0850 USD/kWh, an input on the Inputs sheet, cell B38 (published: DEWA tariff schedule 2026, commercial slab).');
    const bare = ask('where does the delivered tariff come from');
    expect(bare.text).toContain('cell B38 (no basis recorded on this case).');
  });

  it('reads the year the question names, else the first stabilised year', () => {
    expect(yearIn('cfads in year 3')).toBe(3);
    expect(yearIn('cfads')).toBeNull();
    const hit = index.cells.find((c) => c.label === 'CFADS' && c.sheet === 'Cashflow')!;
    const row = { sheet: 'Cashflow', row: hit.row, label: 'CFADS', unit: 'USD', score: 1, cells: index.cells.filter((c) => c.sheet === 'Cashflow' && c.row === hit.row) };
    expect(cellFor(row, 3, 6).header).toBe('year 3');
    expect(cellFor(row, null, 6).header).toBe('year 6');
    expect(ask('how is CFADS built up').text).toMatch(/^CFADS in year \d+ is /);
  });

  it('says so when no row matches, rather than answering about something else', () => {
    const a = ask('how is the plover index computed');
    expect(a.kind).toBe('none');
    expect(a.text).not.toMatch(/\$|\d/);
  });

  it('reads a cached zero as zero, never as missing', () => {
    // `cell.value` drops a falsy cached result; the index reads `cell.result`.
    const a = ask('how is CFADS built up');
    expect(a.text).toContain('Increase in working capital in year');
    expect(a.text).not.toContain('not cached in the file');
    expect(a.text).not.toMatch(/is blank/);
  });
});

describe('a question for a figure, tried on the workbook before any model', () => {
  it.each(['what is the CFADS in year 6', "what's the IDC", 'how much is the energy cost in year 5', 'how many sheets are there'])('%s', (said) => expect(asksValue(said)).toBe(true));
  it.each(['set the gearing to sixty percent', 'ten megawatts', 'go back to the exit', 'why is the dscr thin'])('not: %s', (said) => expect(asksValue(said)).toBe(false));

  it('answers the figure from the row, with its cell', () => {
    const a = ask('what is the CFADS in year 6');
    expect(a.kind).toBe('value');
    expect(a.text).toBe(`CFADS in year 6 is $${Math.round(results.periods[5].cfads).toLocaleString('en-US')}, on the Cashflow sheet, cell H25.`);
  });
});
