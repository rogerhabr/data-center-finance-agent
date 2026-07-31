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
  columns: number[];
  rowAxis: SensitivityAxis;
  rows: number[];
  target: number;
}

export function defaultSensitivityState(inputs: ModelInputs): SensitivityState {
  return {
    metric: 'levered-with-tv',
    columnAxis: 'lease-price',
    columns: defaultColumns(inputs, 'lease-price'),
    rowAxis: 'lease-term',
    rows: defaultColumns(inputs, 'lease-term'),
    target: 15,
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
  const [columnText, setColumnText] = useState(state.columns.join(', '));
  const [rowText, setRowText] = useState(state.rows.join(', '));

  const grid = useMemo(
    () =>
      runSensitivity(inputs, {
        metric: state.metric,
        columnAxis: state.columnAxis,
        columns: state.columns,
        rowAxis: state.rowAxis,
        rows: state.rows,
      }),
    [inputs, state],
  );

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
            <span>Columns vary</span>
            <div>
              <select
                value={state.columnAxis}
                onChange={(event) => {
                  const axis = event.target.value as SensitivityAxis;
                  const next = defaultColumns(inputs, axis);
                  setColumnText(next.join(', '));
                  update({ columnAxis: axis, columns: next });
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
            <span>Rows vary</span>
            <div>
              <select
                value={state.rowAxis}
                onChange={(event) => {
                  const axis = event.target.value as SensitivityAxis;
                  const next = defaultColumns(inputs, axis);
                  setRowText(next.join(', '));
                  update({ rowAxis: axis, rows: next });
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
            <span>Target for break-even</span>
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
            <span>Column values — {AXIS_LABELS[state.columnAxis]}</span>
            <div>
              <input
                type="text"
                value={columnText}
                onChange={(event) => setColumnText(event.target.value)}
                onBlur={() => {
                  const parsed = parseAxis(columnText);
                  if (parsed.length) update({ columns: parsed });
                  else setColumnText(state.columns.join(', '));
                }}
              />
            </div>
            <span className="fieldNote">
              Comma separated. Any values you like — these are the columns of the grid below.
            </span>
          </label>

          <label className="engField axisField">
            <span>Row values — {AXIS_LABELS[state.rowAxis]}</span>
            <div>
              <input
                type="text"
                value={rowText}
                onChange={(event) => setRowText(event.target.value)}
                onBlur={() => {
                  const parsed = parseAxis(rowText);
                  if (parsed.length) update({ rows: parsed });
                  else setRowText(state.rows.join(', '));
                }}
              />
            </div>
            <span className="fieldNote">
              {state.rowAxis === 'lease-term'
                ? 'Lease tenor in years — 7, 10, 12, 15, anything. The exit year follows the term when the term is shorter.'
                : 'Comma separated.'}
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
                  {grid.rowLabel.split(' (')[0]} \ {grid.columnLabel.split(' (')[0]}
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
