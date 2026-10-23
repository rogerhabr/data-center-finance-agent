/** Display formatting. The engine never formats; every formatter lives here. */

export function usd(value: number | null, digits = 1): string {
  // Every other formatter here refuses a non-finite number; this one did not,
  // so a per-MW figure divided by a zero load rendered as "$InfinityB/MW" —
  // a number-shaped thing that reads as a magnitude rather than as no answer.
  //
  // Null joins it, for `ratio` and `years`' reason: an unvalued case now returns null for
  // its NPV rather than zero, and "$0.0M" is the same kind of number-shaped thing.
  if (value === null || !Number.isFinite(value)) return 'n/a';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(digits)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(digits)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(0)}k`;
  return `$${value.toFixed(0)}`;
}

export function usdExact(value: number): string {
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

export function num(value: number, digits = 0): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function pct(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? 'n/a' : `${value.toFixed(digits)}%`;
}

export function ratio(value: number | null, digits = 2): string {
  return value === null || !Number.isFinite(value) ? 'n/a' : `${value.toFixed(digits)}×`;
}

export function years(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? 'never' : `${value.toFixed(digits)} yrs`;
}

export function bytes(value: number): string {
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(value / 1024)} KB`;
}
