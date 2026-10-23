import { useRef, useState, type ReactNode } from 'react';
import { readNumberInput } from './numberInput.js';
import type { Advice } from '../engine/advice.js';
import { formatBenchmark, type BenchmarkGap } from '../engine/benchmark.js';
import { initials, since, type FieldEdit } from '../collab.js';

/**
 * Who last changed this input. A marker sits on the field permanently — a
 * collaborator needs to see at a glance that a number is not theirs — and the
 * detail opens only when the field is focused or hovered, so a shared model does
 * not read as a wall of annotations.
 */
export function EditMarker({ edit }: { edit: FieldEdit }) {
  return (
    <span className="editMarker" tabIndex={0} aria-label={`Last changed by ${edit.name}`}>
      <i>{initials(edit.name, edit.email)}</i>
      <span className="editDetail" role="note">
        <b>{edit.name}</b>
        <em>{edit.email}</em>
        {edit.from} → {edit.to}
        <small>{since(edit.at)}</small>
      </span>
    </span>
  );
}

/**
 * A flag attached to a field, with the value it suggests. Advice never blocks
 * and never rewrites anything on its own — the recommendation is one click away
 * and ignoring it is a design decision, not an error.
 */
export function AdviceBubble({ advice, onApply }: { advice: Advice; onApply: () => void }) {
  return (
    <span className={`adviceBubble is-${advice.level}`} role="note">
      <b>{advice.level === 'stop' ? 'Needs a value' : 'Worth checking'}</b>
      {advice.message}
      {advice.recommended === undefined ? null : (
        <button type="button" onClick={onApply}>
          Use {formatRecommended(advice.recommended)}
        </button>
      )}
      <small>{advice.basis}</small>
    </span>
  );
}

/**
 * An explainer attached to a label, opened by the reader rather than pushed at
 * them.
 *
 * Distinct from `AdviceBubble`, which is the model telling you something is
 * wrong with a value. This one answers "what is this field, and what am I
 * choosing between" — it carries no judgement, never appears on its own, and
 * stays shut until someone asks. Anything a reader would otherwise have to open
 * the lexicon for belongs here instead.
 */
export function InfoHint({ label, children }: { label: string; children: ReactNode }) {
  const host = useRef<HTMLSpanElement>(null);
  const [align, setAlign] = useState<'centre' | 'left' | 'right'>('centre');

  /**
   * Which way the bubble opens.
   *
   * The stylesheet clamps the bubble's *width* to the viewport but not its
   * *position*: anchored at `left: 50%` and pulled back by half its own width, a
   * bubble on a field near either edge still hangs past it, and an absolutely
   * positioned child past the edge extends the document's scroll width — so
   * hovering a hint on the right-hand column gave the whole page a horizontal
   * scrollbar. Which side has room is a question about layout, and layout is not
   * knowable in CSS, so it is measured here on open.
   */
  const place = () => {
    const el = host.current;
    if (!el) return;
    const centre = el.getBoundingClientRect().left + el.offsetWidth / 2;
    const half = Math.min(320, window.innerWidth - 32) / 2;
    const margin = 16;
    if (centre + half > window.innerWidth - margin) setAlign('right');
    else if (centre - half < margin) setAlign('left');
    else setAlign('centre');
  };

  return (
    <span
      className={`infoHint is-${align}`}
      ref={host}
      onPointerEnter={place}
      onFocusCapture={place}
    >
      <button type="button" aria-label={`What is ${label}?`} tabIndex={0}>
        ?
      </button>
      <span className="infoBubble" role="note">
        <b>{label}</b>
        {children}
      </span>
    </span>
  );
}

function formatRecommended(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 2)}M`;
  if (value >= 1000) return value.toLocaleString('en-US');
  return String(value);
}

/**
 * How far this value sits from the reference, shown on the field itself.
 *
 * Always present when a benchmark exists, not only when something is wrong. A
 * value on the reference says so; a value off it says by how much and against
 * what. The source and the date it was last checked are on the chip's title,
 * because a benchmark nobody can date is a benchmark nobody can argue with —
 * and these are versioned tables carried in the repository, not a live feed.
 */
export function BenchmarkChip({ gap }: { gap: BenchmarkGap }) {
  const b = gap.benchmark;
  const reference = formatBenchmark(b.value, b.unit);
  const band = b.band
    ? `${formatBenchmark(b.band[0], b.unit)}–${formatBenchmark(b.band[1], b.unit)}`
    : null;

  const headline =
    gap.standing === 'at'
      ? 'on reference'
      : gap.standing === 'inside'
        ? 'in band'
        : gap.deltaPct === null
          ? gap.standing
          : `${gap.deltaPct > 0 ? '+' : '\u2212'}${Math.abs(gap.deltaPct).toFixed(Math.abs(gap.deltaPct) >= 10 ? 0 : 1)}%`;

  // A live figure and a bundled one age completely differently, so the chip says
  // which it is rather than presenting both as "the reference".
  const provenance =
    b.provenance === 'live'
      ? `Live from ${b.source}, data as at ${b.checkedOn}.`
      : `${b.source}, reference table checked ${b.checkedOn}.`;
  const superseded = b.supersededBy
    ? ` A wider ${b.supersededBy.source} figure of ${formatBenchmark(b.supersededBy.value, b.unit)} (${b.supersededBy.asOf}) is not used here: ${b.supersededBy.why}`
    : '';

  return (
    <span
      className={`benchGap is-${gap.standing} from-${b.provenance}`}
      title={`${b.label}: ${reference}${band ? ` (band ${band})` : ''} — ${provenance} ${gap.note}${superseded}`}
    >
      <i aria-hidden="true" />
      {b.provenance === 'live' ? <b className="benchLive">LIVE</b> : null}
      <em>{headline}</em>
      {/* "+25% 0.92" reads as two unrelated numbers; the reference needs saying
          it is the thing being departed from. */}
      <small>
        {gap.standing === 'at' || gap.standing === 'inside' ? '' : 'vs '}
        {band ?? reference}
      </small>
    </span>
  );
}

interface NumberFieldProps {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  note?: ReactNode;
  advice?: Advice;
  /** How far the entered value sits from the reference for this case. */
  gap?: BenchmarkGap;
  /** Who last changed this input, on a shared model. */
  edit?: FieldEdit;
  onApplyAdvice?: (value: number) => void;
  onChange: (value: number) => void;
}

export function NumberField({
  label,
  value,
  unit,
  step = 1,
  min,
  max,
  note,
  advice,
  gap,
  edit,
  onApplyAdvice,
  onChange,
}: NumberFieldProps) {
  return (
    <label
      className={[
        'engField',
        advice ? `has-advice is-${advice.level}` : '',
        gap ? `has-gap gap-${gap.standing}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>
        {label}
        {edit ? <EditMarker edit={edit} /> : null}
        {gap ? <BenchmarkChip gap={gap} /> : null}
      </span>
      <div>
        <input
          type="number"
          value={Number.isFinite(value) ? value : ''}
          step={step}
          min={min}
          max={max}
          // A blank model starts every number at zero, and typing into a field
          // showing "0" appends to it: "5" becomes "05", "15" becomes "015".
          // Harmless in a USD field, catastrophic in a percentage one. Selecting
          // on focus makes the first keystroke replace rather than extend; the
          // strip on change clears any zero that survives another route in.
          onFocus={(event) => event.target.select()}
          onChange={(event) => onChange(readNumberInput(event.target))}
        />
        {unit ? <b>{unit}</b> : null}
      </div>
      {advice ? (
        <AdviceBubble
          advice={advice}
          onApply={() => (onApplyAdvice ?? onChange)(advice.recommended ?? value)}
        />
      ) : null}
      {note ? <span className="fieldNote">{note}</span> : null}
    </label>
  );
}

interface NullableNumberFieldProps extends Omit<NumberFieldProps, 'value' | 'onChange'> {
  value: number | null;
  onChange: (value: number | null) => void;
  /** What an empty field means, shown in the box. Defaults to naming the absence. */
  placeholder?: string;
}

/**
 * A number that may genuinely not have been entered.
 *
 * The difference between this and `NumberField` is the whole point of it: an empty box is
 * `null`, not zero. A tariff nobody has typed is unknown, and the model must be able to
 * say so rather than reporting free power — which it did, all the way into the exported
 * workbook, until this existed.
 *
 * The placeholder is the visible half of that. An empty number input looks like an empty
 * number input; saying "not entered" in it is what stops somebody reading the blank as a
 * zero they already dealt with.
 */
export function NullableNumberField({
  label,
  value,
  unit,
  step = 1,
  min,
  max,
  note,
  advice,
  gap,
  edit,
  onApplyAdvice,
  onChange,
  placeholder = 'not entered',
}: NullableNumberFieldProps) {
  /*
   * Applying a recommendation always produces a number, never a null.
   *
   * `onApplyAdvice` is typed `(value: number) => void` because every other field's is, and
   * a recommendation is by definition a value somebody is proposing — there is no such
   * thing as recommending that a field be left empty. So the fallback when there is no
   * recommendation is the current value only if it is set, and the advice is otherwise not
   * applicable.
   */
  const apply = () => {
    const recommended = advice?.recommended ?? value;
    if (recommended === null) return;
    (onApplyAdvice ?? onChange)(recommended);
  };
  return (
    <label
      className={[
        'engField',
        advice ? `has-advice is-${advice.level}` : '',
        gap ? `has-gap gap-${gap.standing}` : '',
        value === null ? 'is-unentered' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>
        {label}
        {edit ? <EditMarker edit={edit} /> : null}
        {gap ? <BenchmarkChip gap={gap} /> : null}
      </span>
      <div>
        <input
          type="number"
          value={value === null ? '' : value}
          placeholder={placeholder}
          step={step}
          min={min}
          max={max}
          onFocus={(event) => event.target.select()}
          /*
           * Empty means null, and nothing else does.
           *
           * Deliberately not `readNumberInput`, which exists to coerce a blank to zero for
           * the fields where zero is the right reading. Here that coercion is the defect:
           * clearing the box has to produce an absence, not a measurement of nothing.
           */
          onChange={(event) =>
            onChange(event.target.value === '' ? null : readNumberInput(event.target))
          }
        />
        {unit ? <b>{unit}</b> : null}
      </div>
      {advice ? <AdviceBubble advice={advice} onApply={apply} /> : null}
      {note ? <span className="fieldNote">{note}</span> : null}
    </label>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  note?: ReactNode;
  onChange: (value: string) => void;
}

export function TextField({ label, value, note, onChange }: TextFieldProps) {
  return (
    <label className="engField">
      <span>{label}</span>
      <div>
        <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
      </div>
      {note ? <span className="fieldNote">{note}</span> : null}
    </label>
  );
}

/**
 * A calendar date, ISO `YYYY-MM-DD`. Its own component rather than a TextField
 * with a pattern: the native picker is what stops someone typing a date the
 * XIRR cannot read, and an empty value is passed through untouched so clearing
 * the field does not write `Invalid Date` into the model.
 */
export function DateField({ label, value, note, onChange }: TextFieldProps) {
  return (
    <label className="engField">
      <span>{label}</span>
      <div>
        <input type="date" value={value} onChange={(event) => onChange(event.target.value)} />
      </div>
      {note ? <span className="fieldNote">{note}</span> : null}
    </label>
  );
}

interface SelectFieldProps<T extends string> {
  label: string;
  value: T;
  /** Flat list, or grouped when the list is long enough to need headings. */
  options?: Array<{ value: T; label: string }>;
  groups?: Array<{ label: string; options: Array<{ value: T; label: string }> }>;
  note?: ReactNode;
  /** A choice can be wrong too — a liquid load under an air-only topology. */
  advice?: Advice;
  onChange: (value: T) => void;
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  groups,
  note,
  advice,
  onChange,
}: SelectFieldProps<T>) {
  return (
    <label className={advice ? `engField has-advice is-${advice.level}` : 'engField'}>
      <span>{label}</span>
      <div>
        <select value={value} onChange={(event) => onChange(event.target.value as T)}>
          {groups
            ? groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              ))
            : options?.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
        </select>
      </div>
      {advice ? <AdviceBubble advice={advice} onApply={() => undefined} /> : null}
      {note ? <span className="fieldNote">{note}</span> : null}
    </label>
  );
}

interface AssumptionRowProps {
  label: string;
  hint: string;
  value: number;
  unit: string;
  step?: number;
  advice?: Advice;
  /** How far the entered value sits from the reference for this case. */
  gap?: BenchmarkGap;
  edit?: FieldEdit;
  /** An explainer for a field whose name does not give it away. */
  info?: ReactNode;
  onChange: (value: number) => void;
}

interface NullableAssumptionRowProps extends Omit<AssumptionRowProps, 'value' | 'onChange'> {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
}

/**
 * An assumption that may genuinely not have been entered.
 *
 * Same row, one difference that matters: an empty box is `null`, not zero. The tariff
 * needed it because an unentered power price was being read as free power all the way into
 * the exported workbook, and the other money inputs on this stage will need it for the
 * same reason as the sentinel fix extends.
 *
 * `is-unentered` on the row is what makes the absence visible without reading — a blank
 * number input looks like a number input somebody has dealt with.
 */
export function NullableAssumptionRow({
  label,
  hint,
  value,
  unit,
  step = 0.1,
  advice,
  gap,
  edit,
  info,
  onChange,
  placeholder = 'not entered',
}: NullableAssumptionRowProps) {
  return (
    <div
      className={[
        'assumptionRow',
        advice ? `has-advice is-${advice.level}` : '',
        gap ? `has-gap gap-${gap.standing}` : '',
        value === null ? 'is-unentered' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>
        <b>
          {label}
          {info ? <InfoHint label={label}>{info}</InfoHint> : null}
          {edit ? <EditMarker edit={edit} /> : null}
        </b>
        <small>{hint}</small>
        {gap ? <BenchmarkChip gap={gap} /> : null}
      </span>
      <input
        type="number"
        step={step}
        value={value === null ? '' : value}
        placeholder={placeholder}
        onFocus={(event) => event.target.select()}
        // Empty is null. Not `readNumberInput` alone, which coerces a blank to zero —
        // the coercion is the defect here, not the convenience.
        onChange={(event) =>
          onChange(event.target.value === '' ? null : readNumberInput(event.target))
        }
      />
      <em>{unit}</em>
      {advice ? (
        <AdviceBubble
          advice={advice}
          onApply={() => {
            // A recommendation is always a value; there is no recommending emptiness.
            const recommended = advice.recommended ?? value;
            if (recommended !== null) onChange(recommended);
          }}
        />
      ) : null}
    </div>
  );
}

export function AssumptionRow({
  label,
  hint,
  value,
  unit,
  step = 0.1,
  advice,
  gap,
  edit,
  info,
  onChange,
}: AssumptionRowProps) {
  return (
    <div
      className={[
        'assumptionRow',
        advice ? `has-advice is-${advice.level}` : '',
        gap ? `has-gap gap-${gap.standing}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>
        <b>
          {label}
          {info ? <InfoHint label={label}>{info}</InfoHint> : null}
          {edit ? <EditMarker edit={edit} /> : null}
        </b>
        <small>{hint}</small>
        {gap ? <BenchmarkChip gap={gap} /> : null}
      </span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(readNumberInput(event.target))}
      />
      <em>{unit}</em>
      {advice ? (
        <AdviceBubble advice={advice} onApply={() => onChange(advice.recommended ?? value)} />
      ) : null}
    </div>
  );
}

export function FormSection({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className ? `formSection ${className}` : 'formSection'}>
      <h2>{title}</h2>
      <div className="formGrid">{children}</div>
    </section>
  );
}

interface DerivedFieldProps {
  label: string;
  /** Already formatted: this component does not decide precision. */
  value: string;
  unit?: string;
  /** What it was computed from, so the reader can go and change that instead. */
  note: string;
}

/**
 * A value the model works out, shown where an input used to be.
 *
 * Added for PUE, which stopped being an input: it is derived from the loop temperatures
 * and the climate, so there is nothing to type. Rendering it as a disabled `NumberField`
 * would have been quicker and would have lied about its nature — a greyed-out box reads
 * as a field somebody has locked, not as a quantity the model computes.
 *
 * It carries no advice and no benchmark chip, deliberately. Both of those offer a value to
 * apply to the field they sit on, and there is no field here to apply anything to. What it
 * carries instead is the note saying what the number came from, because the only way to
 * change a derived value is to change its inputs.
 */
export function DerivedField({ label, value, unit, note }: DerivedFieldProps) {
  return (
    <div className="engField is-derived">
      <span>
        {label}
        <i className="derivedTag">derived</i>
      </span>
      <div>
        <output>{value}</output>
        {unit ? <b>{unit}</b> : null}
      </div>
      <span className="fieldNote">{note}</span>
    </div>
  );
}
