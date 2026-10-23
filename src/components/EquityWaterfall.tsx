import type { PeriodResult } from '../engine/types.js';

interface Props {
  periods: readonly PeriodResult[];
  /** Equity proceeds on sale, added to the exit year. */
  exitEquityValue: number;
  exitYear: number;
}

/**
 * Equity cash flow by year, as stacked bars with the resulting FCFE traced over
 * them. Drawn as plain SVG rather than pulled from a charting library: the shape
 * is fixed, the data is a few dozen points, and a dependency that ships a
 * hundred kilobytes to draw rectangles is not worth it.
 *
 * Construction years are a single negative bar — equity goes in before anything
 * comes out, and that is the whole story of the first two or three years.
 */
export function EquityWaterfall({ periods, exitEquityValue, exitYear }: Props) {
  const rows = periods.map((p) => {
    const exit = exitYear >= 1 && p.year === exitYear ? exitEquityValue : 0;
    return {
      year: p.year,
      operating: Math.max(0, p.cfads),
      financing: -(p.interest + p.financingFees),
      repayment: -p.principal,
      equityIn: -p.equityInjection,
      exit,
      fcfe: p.equityCashFlow + exit,
    };
  });
  if (!rows.length) return null;

  // One scale for both directions, so a bar's height means the same thing above
  // and below the axis.
  const peak = Math.max(
    ...rows.map((r) => Math.max(r.operating + r.exit, Math.abs(r.financing + r.repayment + r.equityIn))),
    1,
  );

  const W = 1000;
  const H = 300;
  const PAD_L = 8;
  const PAD_B = 26;
  const plotH = H - PAD_B;
  const zeroY = plotH * (peak / (peak * 2));
  const band = (W - PAD_L * 2) / rows.length;
  const barW = Math.max(3, band * 0.62);
  const scale = (value: number) => (value / (peak * 2)) * plotH;

  const x = (index: number) => PAD_L + band * index + (band - barW) / 2;
  const linePoints = rows
    .map((r, i) => `${(x(i) + barW / 2).toFixed(1)},${(zeroY - scale(r.fcfe)).toFixed(1)}`)
    .join(' ');

  const stack = (r: (typeof rows)[number]) => {
    const out: Array<{ key: string; y: number; h: number; fill: string }> = [];
    let up = zeroY;
    for (const [key, value, fill] of [
      ['operating', r.operating, 'var(--mint)'],
      ['exit', r.exit, '#3f9d7f'],
    ] as const) {
      const h = scale(value);
      if (h > 0.4) {
        up -= h;
        out.push({ key, y: up, h, fill });
      }
    }
    let down = zeroY;
    for (const [key, value, fill] of [
      ['financing', r.financing, 'var(--cyan)'],
      ['repayment', r.repayment, '#8f7bd6'],
      ['equityIn', r.equityIn, 'var(--coral)'],
    ] as const) {
      const h = scale(Math.abs(value));
      if (h > 0.4) {
        out.push({ key, y: down, h, fill });
        down += h;
      }
    }
    return out;
  };

  const money = (v: number) => `$${(v / 1e6).toFixed(1)}m`;

  return (
    <section className="formSection">
      <h2>Equity cash flow by year</h2>
      <div className="waterfallScroll">
        <svg viewBox={`0 0 ${W} ${H}`} className="waterfall" role="img"
          aria-label="Equity cash flow by year, stacked by source, with free cash flow to equity traced over it">
          <line x1={0} y1={zeroY} x2={W} y2={zeroY} className="wfAxis" />
          {rows.map((r, i) => (
            <g key={r.year}>
              {stack(r).map((seg) => (
                <rect key={seg.key} x={x(i)} y={seg.y} width={barW} height={seg.h} fill={seg.fill} />
              ))}
              <title>
                {`Year ${r.year} — FCFE ${money(r.fcfe)}`}
              </title>
            </g>
          ))}
          <polyline points={linePoints} className="wfLine" />
          {rows.map((r, i) => (
            <circle key={r.year} cx={x(i) + barW / 2} cy={zeroY - scale(r.fcfe)} r={2.5} className="wfDot" />
          ))}
          {rows.map((r, i) =>
            r.year % 5 === 0 || r.year === 1 ? (
              <text key={r.year} x={x(i) + barW / 2} y={H - 8} className="wfTick">
                {r.year}
              </text>
            ) : null,
          )}
        </svg>
      </div>
      <div className="wfLegend">
        <span data-swatch="mint">Operating cash flow</span>
        <span data-swatch="exit">Exit proceeds</span>
        <span data-swatch="cyan">Interest and fees</span>
        <span data-swatch="violet">Debt repayment</span>
        <span data-swatch="coral">Equity invested</span>
        <span data-swatch="line">FCFE</span>
      </div>
    </section>
  );
}
