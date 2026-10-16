/**
 * Whether a figure is actually in the text quoted for it.
 *
 * The gate every quoted figure passes, whoever supplied it: the document extractor
 * (api/_lib/agent/extract.ts) and the knowledge base (src/knowledge/rules.ts) both refuse
 * a figure whose digits are not in its quote, so a number somebody worked out, rounded or
 * remembered cannot be filed as read from a source.
 */

/**
 * The digits of a value, as they would be written in a document, in the forms a reader
 * would accept as the same number: "0.078", ".078", "78" (fils per kWh), "7.8" (cents).
 * The check is that at least one of them occurs in the quote with no digit either side.
 */
export function digitsAppearInQuote(value: number, quote: string): boolean {
  if (!Number.isFinite(value)) return false;
  const q = quote.replace(/[\s,]/g, '');
  const candidates = new Set<string>();
  const abs = Math.abs(value);
  for (const n of [abs, abs * 100, abs * 1000, abs / 100, abs / 1000]) {
    if (!Number.isFinite(n)) continue;
    for (const s of [String(n), n.toFixed(0), n.toFixed(1), n.toFixed(2), n.toFixed(3), n.toFixed(4)]) {
      const trimmed = s.replace(/\.?0+$/, '');
      if (trimmed && trimmed !== '0' && trimmed !== '.') candidates.add(trimmed);
      if (trimmed.startsWith('0.')) candidates.add(trimmed.slice(1));
    }
  }
  for (const c of candidates) {
    const idx = q.indexOf(c);
    if (idx < 0) continue;
    const before = q[idx - 1];
    const after = q[idx + c.length];
    const digit = /\d/;
    if (!(before && digit.test(before)) && !(after && digit.test(after))) return true;
  }
  return false;
}
