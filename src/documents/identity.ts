import type { Requirement } from '../../api/_lib/agent/requirements.js';

/*
 * Which two readings are the same requirement, and how a reference stays unique.
 *
 * Sections overlap on purpose — each repeats the previous section's last 400 characters, so
 * that no obligation is cut in half and lost — which means the same obligation is read
 * twice and the two readings have to collapse into one entry. The question this file
 * answers is what makes them the same reading.
 *
 * It is not the reference. A tender numbers its own clauses and the reader falls back to
 * headings where it does not: the first real document read here produced `R-06` and `U-20`,
 * but also sixteen bare section numbers — `1`, `2`, `3.1`. Two unrelated obligations in two
 * distant sections can both land on `3`, and collapsing on the reference discards the
 * second with nothing on screen to say it existed. Silent loss is the one failure a
 * requirements reader cannot be caught in by reading its own output, which is why it is
 * worth a file to get right.
 *
 * It is the quote. The quote is the document's own words, already checked
 * character-for-character against the text the reader was shown, so the same words are the
 * same clause and different words are a different one. This is not perfect either: two
 * sections may quote different extents of one paragraph and leave two entries for one
 * obligation. That over-reports where the reference under-reported, and an extra row is
 * visible on screen while a missing row is not.
 */

/** Whitespace and case carry no meaning in a quote; a re-wrap across a boundary should not read as a new clause. */
function flatten(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The key two readings of one requirement share.
 *
 * A refused requirement may carry no quote at all — having none is one of the things it is
 * refused for — so there the reference and the restatement stand in, which is the most that
 * can identify an entry whose evidence is the thing that was missing.
 */
export function identityOf(requirement: Requirement): string {
  const quote = flatten(requirement.quote);
  if (quote) return `q:${quote}`;
  return `r:${flatten(requirement.ref)}|${flatten(requirement.demand)}`;
}

/**
 * A reference that is already spoken for, kept readable and told apart by where it was read.
 *
 * Everything downstream keys on the reference: the map the panel renders each position
 * through, the enum the position pass is held to, React's own list keys. Two rows sharing
 * one reference would undo at the far end exactly what keying on the quote preserved here.
 * So a requirement that survives de-duplication but whose reference is taken is renamed by
 * the section it came from — which is the thing that genuinely distinguishes two clauses
 * numbered alike in different parts of one document — and only then by a count, for a
 * document that manages to collide twice inside one section.
 */
export function uniqueRef(ref: string, used: ReadonlySet<string>, section: string): string {
  if (!used.has(ref)) return ref;
  const located = `${ref} (section ${section})`;
  if (!used.has(located)) return located;
  for (let n = 2; n <= used.size + 2; n += 1) {
    const numbered = `${located} #${n}`;
    if (!used.has(numbered)) return numbered;
  }
  /* istanbul ignore next -- unreachable: the loop tries more names than the set can hold. */
  return `${located} #${used.size + 3}`;
}
