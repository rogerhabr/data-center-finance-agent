/**
 * The case ledger: where every input on a case came from, field by field.
 *
 * The provenance register (`provenance.ts`) says what the REFERENCE values stand on — the
 * tariff the Dubai profile carries, the chiller rating point, the fan wall duty. It knows
 * nothing about a particular case. Once the populator has written those references into a
 * case, somebody has typed over three of them, Rodge has dictated two more and a tariff
 * schedule has been read for another, the register can no longer say what the field in
 * front of the reader is standing on. That used to be invisible: the populate preview
 * recomputed the basis it WOULD write from the brief, and showed that as though it were
 * the basis the case held, so a figure typed over an estimate still read "estimated,
 * from the regional reference" and a figure read off a document read the same.
 *
 * This ledger is the per-case record. One entry per written field, keyed by its dotted
 * path, saying its basis, its source, which agent wrote it and when, and — for a figure
 * read off a document — the document, the page and the quote. Every write path records
 * an entry: the populator from its own field list, the single `patch` writer on behalf of
 * a form or the grid, Rodge for a dictated figure, the extractor for a reading. A field
 * with no entry is UNRECORDED, which the grid shows as its own state rather than as an
 * estimate: a case saved before the ledger existed has no entries, and a missing record is
 * not a measurement of "estimated" any more than a missing tariff is a tariff of nought.
 *
 * It holds no numbers. The value lives on the input; the ledger says where it came from.
 * Two copies of a quantity is the defect this repository keeps paying for, and a ledger
 * that carried the figure beside the field would be the next one.
 */
import type { Basis } from './provenance.js';
import type { LedgerEntry, LedgerSection, ModelInputs } from './types.js';

export type { LedgerAgent, LedgerEntry, LedgerSection } from './types.js';

/** The input sections whose fields the ledger records. Scope, schedule, policy and metadata sections are not figures a case is driven by. */
export const FIELD_SECTIONS = ['technical', 'cost', 'commercial', 'energy', 'opex', 'finance', 'criteria'] as const;

export type FieldSection = (typeof FIELD_SECTIONS)[number];

export function isFieldSection(section: string): section is FieldSection {
  return (FIELD_SECTIONS as readonly string[]).includes(section);
}

export function emptyLedger(): LedgerSection {
  return { entries: {} };
}

/** The ledger with one entry written. Never mutates; the section is state. */
export function recordEntry(ledger: LedgerSection | undefined, path: string, entry: LedgerEntry): LedgerSection {
  return { entries: { ...(ledger?.entries ?? {}), [path]: entry } };
}

/** The entry for a field, or null when nothing has recorded one. Null is a state, not an estimate. */
export function entryFor(inputs: Pick<ModelInputs, 'ledger'>, path: string): LedgerEntry | null {
  return inputs.ledger?.entries?.[path] ?? null;
}

/**
 * The entry a hand edit records: no source given, so the only honest basis is an estimate.
 *
 * The grid lets the person state the source and raise the basis afterwards — that is them
 * taking responsibility for the figure, which a text box cannot do on their behalf.
 */
export function handEntry(at: string = new Date().toISOString()): LedgerEntry {
  return { basis: 'estimated', source: 'Entered by hand; no source stated', agent: 'hand', at };
}

/** The entry a dictated figure records: the person said it, and said nothing about where it came from. */
export function rodgeEntry(at: string = new Date().toISOString()): LedgerEntry {
  return { basis: 'estimated', source: 'Dictated to Rodge; no source stated', agent: 'rodge', at };
}

/**
 * The entry a figure read off a document records.
 *
 * `published` is the strongest basis the ledger has, and a figure the extractor found
 * stated in the document, with the quote to prove it, is the one case that earns it on a
 * case: the reviewer can open the page and see the number. The source names the document
 * and carries the quote, so what the grid shows is the evidence rather than the figure.
 */
export function extractEntry(
  document: { id: string; name: string },
  finding: { quote: string | null; page: number | null },
  at: string = new Date().toISOString(),
): LedgerEntry {
  const where = finding.page !== null ? `${document.name}, page ${finding.page}` : document.name;
  return {
    basis: 'published',
    source: finding.quote ? `${where}: “${finding.quote}”` : where,
    agent: 'extract',
    at,
    document: document.id,
    ...(finding.page !== null ? { page: finding.page } : {}),
    ...(finding.quote ? { quote: finding.quote } : {}),
  };
}

/** The entry the populator records for one of its fields: its own basis and source, verbatim. */
export function populateEntry(field: { basis: Basis; source: string }, at: string): LedgerEntry {
  return { basis: field.basis, source: field.source, agent: 'populate', at };
}

/**
 * A whole ledger from the populator's field list, so a populated case carries its bases
 * from the moment it is written rather than recomputing them from a brief it no longer has.
 */
export function ledgerFromFields(
  fields: ReadonlyArray<{ path: string; basis: Basis; source: string }>,
  at: string = new Date().toISOString(),
): LedgerSection {
  const entries: Record<string, LedgerEntry> = {};
  for (const f of fields) {
    const [section] = f.path.split('.');
    if (!isFieldSection(section)) continue;
    entries[f.path] = populateEntry(f, at);
  }
  return { entries };
}

/**
 * One field written on a case, with the ledger kept in step.
 *
 * The single write path the app's `patch` and anything else that sets one field goes
 * through, so the ledger cannot be skipped. A write to a section that holds no figures
 * (the documents checklist, the bill) records nothing; a write that changes nothing
 * records nothing either, so a field blurred unchanged keeps the populator's or the
 * extractor's entry rather than becoming a hand edit with no source.
 */
export function writeField<S extends keyof ModelInputs, K extends keyof ModelInputs[S]>(
  current: ModelInputs,
  section: S,
  key: K,
  value: ModelInputs[S][K],
  origin?: LedgerEntry,
): ModelInputs {
  const next = { ...current, [section]: { ...current[section], [key]: value } };
  const block = current[section] as unknown as Record<string, unknown>;
  if (!isFieldSection(section as string) || block[key as string] === value) return next;
  return { ...next, ledger: recordEntry(current.ledger, `${section as string}.${String(key)}`, origin ?? handEntry()) };
}

/** How many ledger entries carry each basis, and how many of the paths asked about have none. */
export function tallyLedger(inputs: Pick<ModelInputs, 'ledger'>, paths: readonly string[]): Record<Basis | 'unrecorded', number> {
  const out: Record<Basis | 'unrecorded', number> = { published: 0, derived: 0, estimated: 0, unrecorded: 0 };
  for (const path of paths) {
    const entry = entryFor(inputs, path);
    out[entry ? entry.basis : 'unrecorded'] += 1;
  }
  return out;
}
