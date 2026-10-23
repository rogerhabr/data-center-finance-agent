import { useMemo, useState } from 'react';
import {
  AXIS_LABELS,
  METRIC_LABELS,
  defaultColumns,
  runSensitivity,
  solveForTarget,
  type SensitivityAxis,
  type SensitivityMetric,
} from '../engine/sensitivity.js';
import { pairIsIncoherent } from '../engine/sensitivityPack.js';
import { ScenarioTable } from './ScenarioTable.js';
import type { ModelInputs } from '../engine/types.js';
import { ratio } from '../format.js';
import { stageRef, termAxisNote } from './sensitivityNotes.js';

interface Props {
  inputs: ModelInputs;
  onAxesChange: (state: SensitivityState) => void;
  state: SensitivityState;
}

export interface SensitivityState {
  metric: SensitivityMetric;
  columnAxis: SensitivityAxis;
  /** `null` means follow the inputs; an array is the user's own ladder. */
  columns: number[] | null;
  rowAxis: SensitivityAxis;
  rows: number[] | null;
  target: number;
}

/**
 * Axes start on `null` rather than a snapshot. The lease-price ladder is a
 * spread around the entered price, and this state used to be seeded once when
 * the model was opened — so a case built from an empty model froze eight zeros
 * into the axis and every cell in the grid read n/a for the rest of the session,
 * however much was entered afterwards. Holding `null` until the user types their
 * own ladder means the grid follows the model.
 */
export function defaultSensitivityState(_inputs?: ModelInputs): SensitivityState {
  return {
    metric: 'levered-with-tv',
    columnAxis: 'lease-price',
    columns: null,
    rowAxis: 'lease-term',
    rows: null,
    target: 15,
  };
}

/** Resolves the axes against the current inputs, for the grid and the export. */
export function resolveSensitivity(
  inputs: ModelInputs,
  state: SensitivityState,
): {
  metric: SensitivityMetric;
  columnAxis: SensitivityAxis;
  columns: number[];
  rowAxis: SensitivityAxis;
  rows: number[];
} {
  return {
    metric: state.metric,
    columnAxis: state.columnAxis,
    columns: state.columns ?? defaultColumns(inputs, state.columnAxis),
    rowAxis: state.rowAxis,
    rows: state.rows ?? defaultColumns(inputs, state.rowAxis),
  };
}

const AXES: SensitivityAxis[] = [
  'lease-price',
  'yield-on-cost',
  'lease-term',
  'capex-index',
  'interest-rate',
  'exit-multiple',
  'gearing',
];

const METRICS: SensitivityMetric[] = [
  'levered-with-tv',
  'levered-no-tv',
  'unlevered-with-tv',
  'unlevered-no-tv',
  'min-dscr',
  'development-yield',
];

const parseAxis = (text: string): number[] =>
  text
    .split(/[,\s]+/)
    .map((part) => Number(part))
    .filter((value) => Number.isFinite(value));

export function SensitivityStage({ inputs, state, onAxesChange }: Props) {
  const resolved = resolveSensitivity(inputs, state);
  // A draft holds only what is being typed. Otherwise the box shows the ladder
  // the grid actually ran, so an axis on auto visibly follows the inputs and
  // clearing the box hands it back to auto rather than leaving it stuck.
  const [columnDraft, setColumnDraft] = useState<string | null>(null);
  const [rowDraft, setRowDraft] = useState<string | null>(null);
  const columnText = columnDraft ?? resolved.columns.join(', ');
  const rowText = rowDraft ?? resolved.rows.join(', ');

  const grid = useMemo(() => runSensitivity(inputs, resolved), [inputs, state]);

  const isRatio = state.metric === 'min-dscr';

  /**
   * Why a lease-term axis moves the chosen metric a little, or not at all.
   *
   * Three of the six metrics are structurally flat against lease term, and a flat
   * column reads as a broken page rather than as a true answer. This says which it
   * is, per metric, because the reason differs and a single note cannot be right
   * for all three.
   *
   * The note this replaces asserted that *every* term beyond the exit returns the
   * same number. That was true of the whole page when the exit capitalised earnings
   * at a flat multiple, and it is now false for the three metrics that price the
   * exit — so it contradicted the grid beside it, which is worse than silence. It
   * was also the wrong explanation for development yield, which is flat on every
   * row including those inside the exit year, for a reason that has nothing to do
   * with the exit at all.
   */
  // Why a lease-term axis moves the chosen metric a little, or not at all. The
  // reasoning lives in `sensitivityNotes` as a pure function so a test can hold each
  // branch against what the engine actually does; the note it replaced was never
  // tested and went stale the moment the exit learned to see the lease.
  const termNote = useMemo(
    () =>
      termAxisNote(
        inputs,
        state.metric,
        resolved.rowAxis,
        resolved.rows,
        resolved.columnAxis,
        resolved.columns,
      ),
    [inputs, state.metric, resolved],
  );

  // Every cell varies one input against another; if the unmodified case has no
  // answer, neither will any cell, and the axis values are not the reason. The
  // usual cause is a revenue line that is structurally zero — a price on a
  // building nobody occupies earns nothing however high the price goes.
  const emptyReason = useMemo(() => {
    const allNull = grid.rows.every((row) => row.cells.every((cell) => cell === null));
    if (!allNull) return null;

    // A base case that solves while every cell fails means the inputs are fine
    // and the axis is what breaks it. Blaming an input here sends the user to
    // fix something that is not wrong.
    if (grid.base !== null) {
      const termOnAxis = grid.rowAxis === 'lease-term' || grid.columnAxis === 'lease-term';
      if (termOnAxis && inputs.finance.exitYear < 1) {
        return `The base case returns ${grid.base.toFixed(1)}${isRatio ? '×' : '%'}, but every lease term on this grid is shorter than the ${inputs.technical.horizonYears}-year model horizon and there is no exit. The building sits empty from lease expiry to the end of the horizon, paying opex against no revenue, so no term here has a solvable return. Set an Exit year on ${stageRef('assumptions')}, or shorten the horizon to the lease.`;
      }
      return `The base case returns ${grid.base.toFixed(1)}${isRatio ? '×' : '%'}, but no combination on this grid does. The axis values, not the inputs, are what break it — widen or re-centre them.`;
    }

    // Labels exactly as they read on the Assumptions stage. Naming a field the
    // user cannot find is worse than saying nothing. Lease term is deliberately
    // absent: zero there means an evergreen contract, not a missing input.
    const { priceUsdPerKwMonth, targetOccupancyPct } = inputs.commercial;
    const missing: string[] = [];
    if (targetOccupancyPct <= 0) missing.push('Stabilised occupancy');
    // Null joins zero here. The sentence below says the input "is zero on Assumptions",
    // which was accurate when zero was the only way to express it and is not now — so an
    // absent rate is named as not entered and a stated zero still reads as zero.
    if (
      (priceUsdPerKwMonth === null || priceUsdPerKwMonth <= 0) &&
      grid.columnAxis !== 'lease-price' &&
      grid.rowAxis !== 'lease-price'
    )
      missing.push(priceUsdPerKwMonth === null ? 'Contract price (not entered)' : 'Contract price');
    if (missing.length) {
      return `Every cell is n/a because the case earns nothing: ${missing.join(' and ')} ${
        missing.length > 1 ? 'are' : 'is'
      } missing on ${stageRef('assumptions')}. Varying ${grid.columnLabel.split(' (')[0].toLowerCase()} cannot produce a return on revenue that does not exist.`;
    }
    // An absent rate contributes nothing to the sum, which is exactly what it contributes
    // to the funded cost — so the test is unchanged in meaning by the nullability.
    const direct =
      (inputs.cost.shellUsdPerMw ?? 0) +
      (inputs.cost.electricalUsdPerMw ?? 0) +
      (inputs.cost.mechanicalUsdPerMw ?? 0);
    if (direct <= 0)
      return `Every cell is n/a because the case has no capex on ${stageRef('cost')}, so there is no investment to earn a return on.`;
    return `Every cell is n/a: the base case has no solvable return either. Check ${stageRef('assumptions')} — a metric carrying terminal value also needs an exit year and an exit multiple.`;
  }, [grid, inputs, isRatio]);

  const format = (value: number | null) =>
    value === null ? 'n/a' : isRatio ? `${value.toFixed(2)}×` : `${value.toFixed(1)}%`;

  // Break-even on the column axis at the current row settings.
  const breakEven = useMemo(() => {
    const bracket: [number, number] =
      state.columnAxis === 'lease-price'
        ? [1, Math.max(1000, (inputs.commercial.priceUsdPerKwMonth ?? 0) * 5)]
        : state.columnAxis === 'yield-on-cost'
          ? [1, 40]
          : state.columnAxis === 'lease-term'
          ? [1, 40]
          : state.columnAxis === 'interest-rate'
            ? [0.1, 25]
            : state.columnAxis === 'gearing'
              ? [0, 95]
              : state.columnAxis === 'exit-multiple'
                ? [0, 40]
                : [0.3, 4];
    return solveForTarget(inputs, state.columnAxis, state.metric, state.target, bracket);
  }, [inputs, state]);

  const update = (patch: Partial<SensitivityState>) => onAxesChange({ ...state, ...patch });

  return (
    <>
      <section className="formSection">
        <h2>Grid definition</h2>
        <div className="formGrid">
          <label className="engField">
            <span>Metric</span>
            <div>
              <select
                value={state.metric}
                onChange={(event) =>
                  update({ metric: event.target.value as SensitivityMetric })
                }
              >
                {METRICS.map((metric) => (
                  <option key={metric} value={metric}>
                    {METRIC_LABELS[metric]}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="engField">
            <span>Across the top →</span>
            <div>
              <select
                value={state.columnAxis}
                onChange={(event) => {
                  // Changing the axis hands it back to auto; the old ladder
                  // belonged to a different quantity.
                  setColumnDraft(null);
                  const columnAxis = event.target.value as SensitivityAxis;
                  // Choosing an axis that cancels the other one leaves a grid
                  // that is perfectly flat along one side and reads as a
                  // finding. Move the other axis instead of showing that.
                  const rowAxis = pairIsIncoherent(columnAxis, state.rowAxis)
                    ? (AXES.find((a) => !pairIsIncoherent(columnAxis, a)) ?? state.rowAxis)
                    : state.rowAxis;
                  if (rowAxis !== state.rowAxis) setRowDraft(null);
                  update({ columnAxis, columns: null, rowAxis, rows: rowAxis === state.rowAxis ? state.rows : null });
                }}
              >
                {AXES.filter((axis) => !pairIsIncoherent(axis, state.rowAxis) || axis === state.columnAxis).map((axis) => (
                  <option key={axis} value={axis}>
                    {AXIS_LABELS[axis]}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="engField">
            <span>Down the side ↓</span>
            <div>
              <select
                value={state.rowAxis}
                onChange={(event) => {
                  setRowDraft(null);
                  const rowAxis = event.target.value as SensitivityAxis;
                  const columnAxis = pairIsIncoherent(rowAxis, state.columnAxis)
                    ? (AXES.find((a) => !pairIsIncoherent(rowAxis, a)) ?? state.columnAxis)
                    : state.columnAxis;
                  if (columnAxis !== state.columnAxis) setColumnDraft(null);
                  update({ rowAxis, rows: null, columnAxis, columns: columnAxis === state.columnAxis ? state.columns : null });
                }}
              >
                {AXES.filter((axis) => !pairIsIncoherent(axis, state.columnAxis) || axis === state.rowAxis).map((axis) => (
                  <option key={axis} value={axis}>
                    {AXIS_LABELS[axis]}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="engField">
            <span>Break-even target</span>
            <div>
              <input
                type="number"
                step={0.5}
                value={state.target}
                onChange={(event) => update({ target: event.target.valueAsNumber || 0 })}
              />
              <b>{isRatio ? '×' : '%'}</b>
            </div>
          </label>

          <label className="engField axisField">
            <span>
              Column headings — one per {AXIS_LABELS[state.columnAxis].toLowerCase()}
            </span>
            <div>
              <input
                type="text"
                value={columnText}
                onChange={(event) => setColumnDraft(event.target.value)}
                onBlur={() => {
                  const parsed = parseAxis(columnText);
                  update({ columns: parsed.length ? parsed : null });
                  setColumnDraft(null);
                }}
              />
            </div>
            <span className="fieldNote">
              {resolved.columns.length} columns, comma separated.{' '}
              {state.columns === null
                ? 'Following the model — type your own to override.'
                : 'Your own values. Clear the box to follow the model again.'}
            </span>
          </label>

          <label className="engField axisField">
            <span>Row headings — one per {AXIS_LABELS[state.rowAxis].toLowerCase()}</span>
            <div>
              <input
                type="text"
                value={rowText}
                onChange={(event) => setRowDraft(event.target.value)}
                onBlur={() => {
                  const parsed = parseAxis(rowText);
                  update({ rows: parsed.length ? parsed : null });
                  setRowDraft(null);
                }}
              />
            </div>
            <span className="fieldNote">
              {resolved.rows.length} rows, comma separated.{' '}
              {state.rows === null
                ? 'Following the model — type your own to override.'
                : 'Your own values. Clear the box to follow the model again.'}
            </span>
          </label>
        </div>
      </section>

      <section className="formSection">
        <h2>
          {grid.metricLabel} — {grid.columnLabel} against {grid.rowLabel}
        </h2>
        {/* A grid of n/a is a true answer to a question the model cannot answer,
            but on its own it reads as a broken page. Naming the input that has
            to change is the difference between the two. */}
        {emptyReason ? <p className="gridNote">{emptyReason}</p> : null}
        {termNote ? <p className="gridNote">{termNote}</p> : null}
        <div className="gridScroll">
          <table className="sensitivityGrid">
            <thead>
              <tr>
                <th>
                  {grid.rowLabel.split(' (')[0]} ↓ / {grid.columnLabel.split(' (')[0]} →
                </th>
                {grid.columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row) => (
                <tr key={row.value}>
                  <th>{row.value}</th>
                  {row.cells.map((cell, index) => {
                    const meets =
                      cell !== null && (isRatio ? cell >= state.target : cell >= state.target);
                    return (
                      <td
                        key={grid.columns[index]}
                        className={cell === null ? 'na' : meets ? 'meets' : 'misses'}
                      >
                        {format(cell)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ScenarioTable inputs={inputs} />

      <div className="actionBar">
        <div>
          <span>Base case, {grid.metricLabel}</span>
          <b>{format(grid.base)}</b>
        </div>
        <div>
          <span>
            {grid.columnLabel} needed for {isRatio ? ratio(state.target) : `${state.target}%`}
          </span>
          <b>
            {breakEven === null
              ? 'not reachable in range'
              : state.columnAxis === 'lease-price'
                ? `$${breakEven.toFixed(0)}`
                : breakEven.toFixed(2)}
          </b>
        </div>
      </div>
    </>
  );
}
