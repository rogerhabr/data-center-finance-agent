import { useMemo, useState } from 'react';
import {
  AXIS_LABELS,
  METRIC_LABELS,
  defaultColumns,
  runSensitivity,
  solveForTarget,
  type SensitivityAxis,
  type SensitivityMetric,
} from '../engine/sensitivity';
import type { ModelInputs } from '../engine/types';
import { ratio } from '../format';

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
  const format = (value: number | null) =>
    value === null ? 'n/a' : isRatio ? `${value.toFixed(2)}×` : `${value.toFixed(1)}%`;

  // Break-even on the column axis at the current row settings.
  const breakEven = useMemo(() => {
    const bracket: [number, number] =
      state.columnAxis === 'lease-price'
        ? [1, Math.max(1000, inputs.commercial.priceUsdPerKwMonth * 5)]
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
                  update({ columnAxis: event.target.value as SensitivityAxis, columns: null });
                }}
              >
                {AXES.map((axis) => (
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
                  update({ rowAxis: event.target.value as SensitivityAxis, rows: null });
                }}
              >
                {AXES.map((axis) => (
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
