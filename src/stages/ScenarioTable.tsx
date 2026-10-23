import { useMemo } from 'react';
import {
  MATRIX_METRICS,
  describeMove,
  distinctScenarioMoves,
  scenarioMatrix,
} from '../engine/scenarios.js';
import { METRIC_FORMATS } from '../engine/sensitivity.js';
import type { ModelInputs } from '../engine/types.js';

interface Props {
  inputs: ModelInputs;
}

/**
 * How a metric is written, read off the Excel number format.
 *
 * The workbook and the screen must agree to the digit, and the formats already
 * encode the decision — `0.00"x"` for a cover, `0.0"%"` for a return. Deriving
 * from them rather than keeping a second table is the same rule as everywhere
 * else here: two descriptions of one thing drift, and this one would drift in the
 * place a reviewer compares the app against the file.
 */
function formatMetric(value: number | null, format: string): string {
  if (value === null) return 'n/a';
  const body = value.toFixed(decimalsOf(format));
  if (format.includes('%')) return `${body}%`;
  if (format.includes('x')) return `${body}×`;
  return body;
}

/**
 * How many decimals a metric is written to, off its Excel number format.
 *
 * The delta used to be hard-coded at one decimal while the value followed the
 * format, so minimum DSCR printed `1.01x` against a base of `1.07x` with a delta
 * of `-0.1`. The real difference is 0.06; at one decimal it reads as 0.1, which
 * is a different number beside two figures that show it is not. A delta must be
 * written to the same precision as the quantity it is a difference of.
 */
function decimalsOf(format: string): number {
  return (format.match(/0\.(0+)/)?.[1] ?? '').length;
}

/**
 * Named scenarios and solved break-evens, side by side.
 *
 * The grid above answers "what if this one thing moves". This answers "what if
 * several move together", which is the only question a credit committee asks,
 * because nothing goes wrong one variable at a time.
 *
 * The three right-hand columns are solved rather than assumed: the engine
 * bisects for the value that puts a named metric exactly on the threshold the
 * case's own criteria set. Those columns carry no market assumption at all, which
 * is why they are the ones to lead with in a room — there is nothing in them to
 * dispute except the threshold, and the user set that.
 *
 * Every assumed move carries its basis, shown under the table and in the title of
 * the chip on the column. Most of them are labelled estimates, because the
 * publishers that carry the figures could not be reached from the environment
 * this was built in, and a scenario whose move size has no stated authority is
 * arithmetic over a guess.
 */
export function ScenarioTable({ inputs }: Props) {
  // Eight columns, each a model run, and three of them sixty runs of bisection.
  // That is far too much to redo on every keystroke of an unrelated field.
  const matrix = useMemo(() => scenarioMatrix(inputs), [inputs]);
  const moves = useMemo(() => distinctScenarioMoves(), []);
  const estimated = moves.filter((m) => m.basis === 'estimated');

  const skippedAnywhere = matrix.columns.flatMap((c) => c.skipped);

  return (
    <section className="formSection scenarioSection">
      <h2>Scenarios — several assumptions at once</h2>
      <p className="gridNote">
        The grid above moves one assumption or two. These columns move several together, and
        the three on the right are <b>solved, not assumed</b>: the engine finds the value at
        which the measure named reaches the threshold your own criteria set. Deltas are against
        the base column.
      </p>

      {skippedAnywhere.length > 0 ? (
        <p className="gridNote is-warning">
          Some moves could not be applied because this case has not entered the assumption they
          act on ({[...new Set(skippedAnywhere.map((s) => s.axis))].join(', ')}). Those columns
          are partial scenarios — the move was skipped rather than applied to a blank.
        </p>
      ) : null}

      <div className="gridScroll">
        <table className="scenarioGrid">
          <thead>
            <tr>
              <th>Measure</th>
              {matrix.columns.map((col) => (
                <th key={col.scenario.id} title={col.scenario.narrative}>
                  {col.scenario.label}
                  {col.scenario.breakEven ? <span className="scenarioTag">solved</span> : null}
                </th>
              ))}
            </tr>
            <tr className="scenarioMoveRow">
              <th>Move from this case</th>
              {matrix.columns.map((col) => (
                <th key={col.scenario.id}>
                  {col.solved ? (
                    col.solved.value === null ? (
                      <span className="scenarioUnreached" title={col.solved.unknownBecause}>
                        not reached
                      </span>
                    ) : (
                      <span title={solveTitle(col.solved)}>
                        {col.solved.axisLabel.split(' (')[0]} {formatSolved(col.solved)}
                        {col.solved.movePct === null
                          ? ''
                          : ` (${col.solved.movePct >= 0 ? '+' : ''}${col.solved.movePct.toFixed(1)}%)`}
                      </span>
                    )
                  ) : col.scenario.moves.length === 0 ? (
                    <span className="scenarioBase">as entered</span>
                  ) : (
                    col.scenario.moves.map((m) => (
                      <span
                        key={m.axis}
                        className={m.basis === 'estimated' ? 'scenarioMove is-estimate' : 'scenarioMove'}
                        title={`${m.basis.toUpperCase()}${m.verified ? '' : ', NOT VERIFIED'} — ${m.source}. ${m.method}`}
                      >
                        {m.axis.replace(/-/g, ' ')} {describeMove(m)}
                      </span>
                    ))
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX_METRICS.map((metric, m) => (
              <tr key={metric}>
                <th>{matrix.metricLabels[m]}</th>
                {matrix.columns.map((col) => {
                  const cell = col.cells[m];
                  return (
                    <td
                      key={col.scenario.id}
                      className={cell.value === null ? 'na' : undefined}
                      title={
                        cell.value === null
                          ? cell.unknownBecause
                          : cell.delta === null || cell.delta === 0
                            ? undefined
                            : `${cell.delta >= 0 ? '+' : ''}${cell.delta.toFixed(decimalsOf(METRIC_FORMATS[metric]))} against the base case`
                      }
                    >
                      {formatMetric(cell.value, METRIC_FORMATS[metric])}
                      {cell.value !== null && cell.delta !== null && cell.delta !== 0 ? (
                        <span className={cell.delta > 0 ? 'scenarioDelta is-up' : 'scenarioDelta is-down'}>
                          {cell.delta >= 0 ? '+' : ''}
                          {cell.delta.toFixed(decimalsOf(METRIC_FORMATS[metric]))}
                        </span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/*
        The basis, on screen and not only in the workbook. A reader who is about
        to quote one of these columns has to be able to see what its move sizes
        rest on without opening the file.
      */}
      <details className="scenarioBasis">
        <summary>
          Where the move sizes came from — {moves.length} distinct moves,{' '}
          {estimated.length > 0 ? (
            <b className="scenarioEstimateCount">{estimated.length} labelled estimates</b>
          ) : (
            'all sourced'
          )}
        </summary>
        <p>
          A scenario is a set of numbers, and &ldquo;downside case&rdquo; is not an authority for
          any of them. An estimate here means the publication named could not be opened from the
          environment this model was built in, so the figure is attributed rather than read, and
          the column it drives inherits that.
        </p>
        <ul>
          {moves.map((move) => (
            <li key={`${move.axis}-${move.kind}-${move.amount}`}>
              <b>
                {move.axis.replace(/-/g, ' ')} {describeMove(move)}
              </b>{' '}
              <span className={move.basis === 'estimated' ? 'scenarioBadge is-estimate' : 'scenarioBadge'}>
                {move.basis}
                {move.verified ? '' : ', not verified'}
              </span>
              <br />
              <span className="scenarioSource">{move.source}</span>
              <br />
              <span className="scenarioMethod">{move.method}</span>
              {move.verifyAt ? (
                <>
                  <br />
                  <span className="scenarioVerifyAt">Settle at: {move.verifyAt}</span>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

type Solved = NonNullable<ReturnType<typeof scenarioMatrix>['columns'][number]['solved']>;

function formatSolved(solved: Solved): string {
  if (solved.value === null) return 'n/a';
  return solved.axis === 'lease-price' ? `$${solved.value.toFixed(0)}` : solved.value.toFixed(2);
}

/**
 * The residual, in the tooltip. A bisection converges to a tolerance, not to a
 * point, so the achieved value is shown next to the target rather than the target
 * being printed as if it had been hit exactly.
 */
function solveTitle(solved: Solved): string {
  return (
    `${solved.axisLabel} solved so the ${solved.targetLabel} reaches ${solved.target}. ` +
    `Achieved ${solved.achieved?.toFixed(4) ?? 'n/a'}.`
  );
}
