/**
 * Cutting a document into sections small enough to be read inside one request.
 *
 * A function on this plan is killed at 60 seconds. Reading a tender end to end means
 * generating a quote and a demand for every obligation in it, which for a real document
 * runs to minutes, so the whole-document read cannot finish however the ceiling is set:
 * the first live attempt died with "Task timed out after 60 seconds". Sections are not an
 * optimisation, they are what makes the read possible at all.
 *
 * The split is by paragraph, never mid-sentence, because every requirement must be quoted
 * verbatim and a quote cut in half fails the gate that checks it against its source — the
 * reader would simply lose that obligation. For the same reason each section repeats the
 * tail of the one before it: an obligation that straddles a boundary then sits whole
 * inside at least one section. The repetition is what makes the overlap worth its cost.
 *
 * Duplicates that come back from the overlap are the caller's to drop, by reference.
 */

/** Characters per section. Sized so one section's reply is generated well inside 60s. */
export const SECTION_CHARS = 4_000;

/** Characters of the previous section repeated at the head of the next. */
export const SECTION_OVERLAP = 400;

export interface Section {
  /** 1-based, for telling someone which section is being read. */
  index: number;
  text: string;
}

/**
 * The sections of a document, in order.
 *
 * A document that already fits is returned as a single section, so the caller has one
 * path rather than two.
 */
export function splitIntoSections(
  text: string,
  maxChars: number = SECTION_CHARS,
  overlap: number = SECTION_OVERLAP,
): Section[] {
  const body = text.trim();
  if (!body) return [];
  if (body.length <= maxChars) return [{ index: 1, text: body }];

  // Paragraphs first, then any paragraph longer than a section on its own lines. A single
  // line longer than a section is kept whole: cutting it would cut a sentence.
  const blocks: string[] = [];
  for (const para of body.split(/\n\s*\n/)) {
    if (para.length <= maxChars) {
      if (para.trim()) blocks.push(para);
      continue;
    }
    let run: string[] = [];
    let runLength = 0;
    for (const line of para.split('\n')) {
      if (runLength + line.length > maxChars && run.length) {
        blocks.push(run.join('\n'));
        run = [];
        runLength = 0;
      }
      run.push(line);
      runLength += line.length + 1;
    }
    if (run.length) blocks.push(run.join('\n'));
  }

  const sections: Section[] = [];
  let current: string[] = [];
  let length = 0;
  const flush = () => {
    if (!current.length) return;
    const joined = current.join('\n\n');
    const previous = sections[sections.length - 1];
    const tail = previous && overlap > 0 ? previous.text.slice(-overlap) : '';
    sections.push({ index: sections.length + 1, text: tail ? `${tail}\n\n${joined}` : joined });
    current = [];
    length = 0;
  };
  for (const block of blocks) {
    if (length + block.length > maxChars && current.length) flush();
    current.push(block);
    length += block.length + 2;
  }
  flush();
  return sections;
}
