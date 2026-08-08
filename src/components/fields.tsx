import type { ReactNode } from 'react';
import { readNumberInput } from './numberInput';
import type { Advice } from '../engine/advice';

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
  onApplyAdvice,
  onChange,
}: NumberFieldProps) {
  return (
    <label className={advice ? `engField has-advice is-${advice.level}` : 'engField'}>
      <span>{label}</span>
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
  onChange: (value: number) => void;
}

export function AssumptionRow({
  label,
  hint,
  value,
  unit,
  step = 0.1,
  advice,
  onChange,
}: AssumptionRowProps) {
  return (
    <div className={advice ? `assumptionRow has-advice is-${advice.level}` : 'assumptionRow'}>
      <span>
        <b>{label}</b>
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
