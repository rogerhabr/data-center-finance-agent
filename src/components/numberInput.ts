/**
 * A controlled `<input type="number">` does not re-render its own text when the
 * text still parses to the state value. React compares loosely, so "040000" and
 * 40000 are considered equal and the DOM keeps the leading zero the user typed
 * even though the model holds the right number. The digits on screen and the
 * digits in the model then disagree, which is how a soft cost reads as 1500000%
 * without anything looking wrong.
 *
 * Stripping is deliberately narrow: leading zeros only, never trailing text.
 * "0.5", "0" and a half-typed "1." must survive untouched or the field fights
 * the user mid-keystroke.
 */
const LEADING_ZEROS = /^(-?)0+(?=\d)/;

export function stripLeadingZeros(raw: string): string {
  return raw.replace(LEADING_ZEROS, '$1');
}

/**
 * Rewrites the element's own text when it carries leading zeros. Returns the
 * value the model should take. Setting `value` moves the caret to the end,
 * which is where it already was for the append case this exists to fix.
 */
export function readNumberInput(input: HTMLInputElement): number {
  const stripped = stripLeadingZeros(input.value);
  if (stripped !== input.value) input.value = stripped;
  const next = input.valueAsNumber;
  return Number.isFinite(next) ? next : 0;
}
