/**
 * Primavera P6 XER, parsed.
 *
 * XER is P6's native interchange format: tab-delimited plain text, one section
 * per database table. Every line is prefixed by its kind —
 *
 *     ERMHDR  version, export date, user, database, currency
 *     %T      the table that follows
 *     %F      that table's field names, in column order
 *     %R      one row, in the same order
 *     %E      end of file
 *
 * There is no schema beyond what `%F` declares, and P6 emits different columns
 * between versions and between export options. So nothing here indexes by
 * position: every row becomes a record keyed by the field names that table
 * actually declared, and readers ask for the columns they want by name and cope
 * with absence. A parser that assumed column 24 was the finish date would break
 * on the next export from the next version.
 *
 * Text is Windows-1252 in practice, not UTF-8 — P6 is a Windows application and
 * project names carry the odd degree sign, en dash or accented name. The caller
 * decodes; this takes a string.
 */

export interface XerHeader {
  /** P6 version that wrote the file, e.g. "24.12". */
  version: string;
  /** Export date as written, `YYYY-MM-DD`. */
  exportedOn: string;
  user: string;
  database: string;
  currency: string;
}

export interface XerFile {
  header: XerHeader | null;
  /** Table name to its rows, each keyed by the field names that table declared. */
  tables: Record<string, Array<Record<string, string>>>;
}

/** Tab-delimited, and a field is never quoted — a tab cannot appear inside one. */
const SEP = '\t';

export function parseXer(text: string): XerFile {
  const tables: Record<string, Array<Record<string, string>>> = {};
  let header: XerHeader | null = null;
  let table: string | null = null;
  let fields: string[] = [];

  // Split on either line ending: P6 writes CRLF, but a file that has been
  // through a text editor or a git checkout may not have kept it.
  for (const raw of text.split(/\r\n|\n|\r/)) {
    if (!raw) continue;
    const cells = raw.split(SEP);
    switch (cells[0]) {
      case 'ERMHDR':
        header = {
          version: cells[1] ?? '',
          exportedOn: cells[2] ?? '',
          user: cells[4] ?? '',
          database: cells[6] ?? '',
          currency: cells[8] ?? '',
        };
        break;
      case '%T':
        table = cells[1] ?? null;
        fields = [];
        if (table && !tables[table]) tables[table] = [];
        break;
      case '%F':
        fields = cells.slice(1);
        break;
      case '%R': {
        if (!table || fields.length === 0) break;
        const values = cells.slice(1);
        const row: Record<string, string> = {};
        for (let i = 0; i < fields.length; i += 1) {
          // A trailing empty column is simply absent from the row rather than
          // present and empty, which is why this reads past the end safely.
          row[fields[i]] = values[i] ?? '';
        }
        tables[table].push(row);
        break;
      }
      case '%E':
        break;
      default:
        // An unrecognised prefix is not a reason to abandon a 2 MB export. P6
        // has added line kinds before and will again.
        break;
    }
  }

  return { header, tables };
}

/** Rows of a table, or an empty list when the export did not include it. */
export function rowsOf(file: XerFile, table: string): Array<Record<string, string>> {
  return file.tables[table] ?? [];
}

/**
 * A P6 date as an ISO day, or null.
 *
 * P6 writes `YYYY-MM-DD HH:MM`, always local to the project calendar and never
 * with a zone. Everything downstream compares days, so the clock time is dropped
 * rather than being turned into a false instant: parsing "2026-06-27 00:00" as
 * UTC and rendering it in Kuwait would move it to the 26th, which is how a
 * milestone silently slips a day in a report.
 */
export function xerDate(value: string | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** Whole days between two ISO days, positive when `b` is later. */
export function daysBetween(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const MS = 24 * 60 * 60 * 1000;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS);
}

/** A numeric XER column, tolerating blanks and the odd stray character. */
export function xerNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
