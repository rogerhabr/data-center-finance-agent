import type ExcelJS from 'exceljs';
import JSZip from 'jszip';

/**
 * Excel two-variable data tables, written into the serialised workbook.
 *
 * A sensitivity grid is a full model re-run per cell, and the only thing in a
 * spreadsheet that can express that is a data table: Excel substitutes one value
 * into each of two input cells, recalculates the whole book, and stores the
 * result. ExcelJS cannot write one — its formula model knows `normal`, `master`
 * and `shared` and nothing else — so the element is injected here, after ExcelJS
 * has produced the file and before it reaches the caller.
 *
 * Two constraints shape everything around this:
 *
 * 1. **The input cells must be on the same sheet as the table.** That is an
 *    Excel rule, not a choice. It is why the axis overrides sit on the
 *    Sensitivity sheet and the Inputs sheet reads back from them.
 * 2. **Excel alone can evaluate it.** LibreOffice parses the element but does
 *    not substitute, and its own export writes a literal `TABLE()` call that
 *    Excel has no function for — so no engine available here can check the
 *    result. Every interior cell therefore keeps the value the engine computed,
 *    which is what the file displays before anything recalculates, and each grid
 *    carries a self-check that compares the table's base-case cell against the
 *    same metric computed directly. If Excel substitutes the two axes the wrong
 *    way round, or ignores the table, the check says so on the sheet instead of
 *    leaving a plausible wrong number to be read as a right one.
 */
export interface DataTableSpec {
  /** Worksheet the table and both its input cells live on. */
  sheet: string;
  /** Top-left cell of the interior, which is where the element is written. */
  anchor: string;
  /** The whole interior, e.g. `D8:K13`. */
  ref: string;
  /** Cell the values along the top row are substituted into, e.g. `$B$8`. */
  rowInput: string;
  /** Cell the values down the left column are substituted into. */
  colInput: string;
}

const REGISTRY = new WeakMap<ExcelJS.Workbook, DataTableSpec[]>();

/** Records the tables to inject when this workbook is serialised. */
export function registerDataTables(wb: ExcelJS.Workbook, specs: DataTableSpec[]): void {
  REGISTRY.set(wb, specs);
}

export function dataTablesFor(wb: ExcelJS.Workbook): DataTableSpec[] {
  return REGISTRY.get(wb) ?? [];
}

/**
 * Resolves a sheet name to the part that holds it.
 *
 * Via the relationship id rather than by position: ExcelJS happens to write
 * sheets in order today, and a layout that silently targets the wrong sheet
 * would be very hard to see in the output.
 */
async function sheetPart(zip: JSZip, sheetName: string): Promise<string> {
  const book = await zip.file('xl/workbook.xml')?.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!book || !rels) throw new Error('workbook part missing');
  const escaped = sheetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sheet = new RegExp(`<sheet[^>]*name="${escaped}"[^>]*r:id="([^"]+)"`).exec(book);
  if (!sheet) throw new Error(`sheet ${sheetName} not found in workbook.xml`);
  const target = new RegExp(`<Relationship[^>]*Id="${sheet[1]}"[^>]*Target="([^"]+)"`).exec(rels);
  if (!target) throw new Error(`relationship ${sheet[1]} not found`);
  const path = target[1].replace(/^\/?xl\//, '').replace(/^\//, '');
  return `xl/${path}`;
}

/**
 * Rewrites the anchor cell to carry the data table element.
 *
 * The cached `<v>` is kept: until Excel recalculates, and in every other reader,
 * that value is what the grid shows, and it is the engine's own figure.
 */
function injectOne(xml: string, spec: DataTableSpec): string {
  const cell = new RegExp(`<c r="${spec.anchor}"([^>]*?)(/>|>([\\s\\S]*?)</c>)`);
  const match = cell.exec(xml);
  if (!match) throw new Error(`anchor cell ${spec.sheet}!${spec.anchor} not found`);
  const attrs = match[1] ?? '';
  const body = match[3] ?? '';
  const value = /<v>[\s\S]*?<\/v>/.exec(body)?.[0] ?? '';
  const formula =
    `<f t="dataTable" ref="${spec.ref}" dt2D="1" dtr="0"` +
    ` r1="${spec.rowInput}" r2="${spec.colInput}"/>`;
  const replacement = `<c r="${spec.anchor}"${attrs}>${formula}${value}</c>`;
  // A replacement *function*, never a string. The input cells are absolute
  // references — `$B$11` — and in a string replacement `$11` is read as a
  // capture group, which silently rewrote `r2="$B$11"` as `r2="$B s="66"1"`
  // and produced a file Excel would have refused.
  return xml.replace(cell, () => replacement);
}

/**
 * Serialises the workbook and writes any registered data tables into it.
 *
 * Every write goes through here, so a grid cannot reach a user as a block of
 * dead numbers because one caller forgot the injection step.
 */
export async function workbookToBuffer(wb: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const buffer = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const specs = dataTablesFor(wb);
  if (specs.length === 0) return buffer;

  try {
    const zip = await JSZip.loadAsync(buffer);
    const bySheet = new Map<string, DataTableSpec[]>();
    for (const spec of specs) {
      const list = bySheet.get(spec.sheet) ?? [];
      list.push(spec);
      bySheet.set(spec.sheet, list);
    }
    for (const [sheetName, sheetSpecs] of bySheet) {
      const path = await sheetPart(zip, sheetName);
      let xml = await zip.file(path)!.async('string');
      for (const spec of sheetSpecs) xml = injectOne(xml, spec);
      zip.file(path, xml);
    }
    zip.file('xl/workbook.xml', holdTablesOnLoad(await zip.file('xl/workbook.xml')!.async('string')));
    return await zip.generateAsync({ type: 'arraybuffer' });
  } catch {
    // A grid that is merely not live is a far better outcome than a download
    // that fails or a file that will not open: the interior already holds the
    // engine's own figures, which is exactly what this sheet used to ship. The
    // self-check on the sheet is what tells the reader which of the two they
    // have, so failing quietly here does not leave anyone misled.
    return buffer;
  }
}

/**
 * Sets Excel's calculation to "Automatic except for data tables".
 *
 * Every cell of every grid is a complete re-run of the workbook, and the pack
 * carries hundreds of them. Left on plain automatic with `fullCalcOnLoad`, Excel
 * would run the entire model once per cell before it would show anyone
 * anything — the file would appear to hang on opening, which is how a correct
 * workbook gets thrown away.
 *
 * This is the setting Excel itself offers for exactly this case. Everything else
 * in the book still recalculates on load, so the model is live the moment it
 * opens; the grids hold the values the engine computed until the reader presses
 * F9, and the banner on the sheet says so. Without it the choice would be
 * between a slow file and dead grids, and this is neither.
 */
export function holdTablesOnLoad(workbookXml: string): string {
  const existing = /<calcPr[^>]*\/?>/.exec(workbookXml);
  if (!existing) {
    return workbookXml.replace(
      '</workbook>',
      '<calcPr calcId="171027" calcMode="autoNoTable" fullCalcOnLoad="1"/></workbook>',
    );
  }
  const tag = existing[0];
  if (tag.includes('calcMode=')) {
    return workbookXml.replace(tag, () => tag.replace(/calcMode="[^"]*"/, 'calcMode="autoNoTable"'));
  }
  // A replacement function, never a string: the tag can carry attribute values
  // with `$` in them and a string replacement would read those as backreferences.
  return workbookXml.replace(tag, () => tag.replace('<calcPr', '<calcPr calcMode="autoNoTable"'));
}
