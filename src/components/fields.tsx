import type { ReactNode } from 'react';
import { readNumberInput } from './numberInput';
import type { Advice } from '../engine/advice';
import { initials, since, type FieldEdit } from '../collab';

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
  return (
    <span className="infoHint">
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

interface NumberFieldProps {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  note?: ReactNode;
  advice?: Advice;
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
  edit,
  onApplyAdvice,
  onChange,
}: NumberFieldProps) {
  return (
    <label className={advice ? `engField has-advice is-${advice.level}` : 'engField'}>
      <span>
        {label}
        {edit ? <EditMarker edit={edit} /> : null}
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
  edit?: FieldEdit;
  /** An explainer for a field whose name does not give it away. */
  info?: ReactNode;
  onChange: (value: number) => void;
}

export function AssumptionRow({
  label,
  hint,
  value,
  unit,
  step = 0.1,
  advice,
  edit,
  info,
  onChange,
}: AssumptionRowProps) {
  return (
    <div className={advice ? `assumptionRow has-advice is-${advice.level}` : 'assumptionRow'}>
      <span>
        <b>
          {label}
          {info ? <InfoHint label={label}>{info}</InfoHint> : null}
          {edit ? <EditMarker edit={edit} /> : null}
        </b>
        <small>{hint}</small>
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
