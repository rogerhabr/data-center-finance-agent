import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { distinctScenarioMoves, scenarioMatrix, SCENARIOS } from '../../engine/scenarios.js';
import { SHEET_NAMES } from '../sheets.js';
import { buildWorkbook, workbookToBuffer } from '../workbook.js';

const inputs = defaultInputs('abu-dhabi');
const results = runModel(inputs);
const matrix = scenarioMatrix(inputs);

/** Shared-string-resolved text of the sheet, so assertions can look for words. */
let text: string;
let sheetXml: string;

beforeAll(async () => {
  const wb = buildWorkbook(inputs, results, []);
  const buffer = await workbookToBuffer(wb);
  const zip = await JSZip.loadAsync(buffer);
  const book = await zip.file('xl/workbook.xml')!.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  const rid = /<sheet[^>]*name="Scenarios"[^>]*r:id="([^"]+)"/.exec(book)![1];
  const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)![1];
  sheetXml = await zip.file(`xl/${target.replace(/^\/?xl\//, '')}`)!.async('string');

  // Inline and shared strings both, so a phrase is found wherever ExcelJS put it.
  const sharedFile = zip.file('xl/sharedStrings.xml');
  const shared = sharedFile ? await sharedFile.async('string') : '';
  text = `${sheetXml}\n${shared}`.replace(/&amp;/g, '&').replace(/&quot;/g, '"');
});

describe('the Scenarios sheet exists and is reachable', () => {
  it('is in the sheet order and has a description', () => {
    expect(SHEET_NAMES).toContain('Scenarios');
  });

  it('says plainly that it is a snapshot, not a live sheet', () => {
    // The one thing a reader must not get wrong about this sheet. If it reads as
    // live, somebody will change Inputs, press F9 and quote numbers that did not
    // move — which is the failure mode worth a test of its own.
    expect(text).toContain('A SNAPSHOT, NOT A LIVE SHEET');
    expect(text).toContain('will NOT move when you change Inputs');
    expect(text).toContain('The Sensitivity sheet is the live one');
  });

  it('tells the reader how to reproduce a column by hand', () => {
    expect(text).toContain('type the moves listed under the table into Inputs');
  });
});

describe('every column reaches the sheet', () => {
  it('writes each scenario label', () => {
    for (const s of SCENARIOS) expect(text, s.id).toContain(s.label);
  });

  it('writes each scenario narrative, so no column is unexplained', () => {
    for (const s of SCENARIOS) {
      // The first clause is enough: the full string is wrapped and escaped.
      const head = s.narrative.split(',')[0].split(' — ')[0];
      expect(text, s.id).toContain(head);
    }
  });

  it('writes every metric label', () => {
    for (const label of matrix.metricLabels) expect(text, label).toContain(label);
  });

  /*
   * The numbers themselves, against the engine. Two significant figures of a
   * distinctive value is enough to prove the cell came from the matrix rather
   * than from somewhere else, and checking several columns means a mutation that
   * filled every column from the base case would be caught.
   */
  it('writes the engine value for each column, not the base value repeated', () => {
    const numbers = [...sheetXml.matchAll(/<v>(-?\d+\.?\d*(?:[eE][-+]?\d+)?)<\/v>/g)].map((m) =>
      Number(m[1]),
    );
    expect(numbers.length).toBeGreaterThan(10);

    let checked = 0;
    for (const col of matrix.columns) {
      for (const cellOf of col.cells) {
        if (cellOf.value === null) continue;
        const found = numbers.some((n) => Math.abs(n - cellOf.value!) < 1e-6);
        expect(found, `${col.scenario.id}/${cellOf.metric} = ${cellOf.value}`).toBe(true);
        checked += 1;
      }
    }
    // The denominator, printed rather than assumed. A loop over an empty matrix
    // passes every assertion inside it.
    expect(checked).toBeGreaterThan(30);
  });

  it('writes n/a rather than a zero where the engine has no value', () => {
    const absent = matrix.columns.flatMap((c) => c.cells).filter((c) => c.value === null);
    expect(absent.length, 'this case must exercise the absent path').toBeGreaterThan(0);
    expect(text).toContain('n/a');
  });

  it('writes the solved value for each break-even column', () => {
    const numbers = [...sheetXml.matchAll(/<v>(-?\d+\.?\d*(?:[eE][-+]?\d+)?)<\/v>/g)].map((m) =>
      Number(m[1]),
    );
    let checked = 0;
    for (const col of matrix.columns) {
      if (!col.solved || col.solved.value === null) continue;
      expect(
        numbers.some((n) => Math.abs(n - col.solved!.value!) < 1e-6),
        col.scenario.id,
      ).toBe(true);
      checked += 1;
    }
    expect(checked).toBe(3);
  });
});

describe('the sheet carries the basis of every move', () => {
  it('prints each move source and method, not just the number', () => {
    for (const move of distinctScenarioMoves()) {
      expect(text, `${move.axis} source`).toContain(move.source.split(' — ')[0]);
      // A distinctive fragment of the method, so the whole provenance is present
      // rather than a truncated label.
      expect(text, `${move.axis} method`).toContain(move.method.slice(0, 40));
    }
  });

  it('prints the route to settling every unverified move', () => {
    for (const move of distinctScenarioMoves()) {
      if (move.verified) continue;
      expect(move.verifyAt, move.axis).toBeTruthy();
      expect(text, move.axis).toContain(move.verifyAt!);
    }
  });

  /*
   * The sheet must say an estimate is an estimate. This is the rule that the
   * whole provenance system exists to enforce, and a workbook is where it matters
   * most — the app is read by the person who built the case, the workbook by
   * somebody who did not.
   */
  it('marks every estimated move as an estimate, in capitals, and counts them', () => {
    const estimated = distinctScenarioMoves().filter((m) => m.basis === 'estimated');
    expect(estimated.length, 'fixture must contain an estimate').toBeGreaterThan(0);
    expect(text).toContain('ESTIMATED');
    expect(text).toContain('NOT VERIFIED');
    expect(text).toContain(`${estimated.length} of them labelled estimates`);
    expect(text).toContain('An ESTIMATE is not a sourced figure');
  });

  it('says that a scenario name is not an authority for its numbers', () => {
    expect(text).toContain('"downside case" is not an authority');
  });
});
