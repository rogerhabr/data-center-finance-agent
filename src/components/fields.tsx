import type { ReactNode } from 'react';

interface NumberFieldProps {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  note?: ReactNode;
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
  onChange,
}: NumberFieldProps) {
  return (
    <label className="engField">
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
          // on focus makes the first keystroke replace rather than extend.
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            const next = event.target.valueAsNumber;
            onChange(Number.isFinite(next) ? next : 0);
          }}
        />
        {unit ? <b>{unit}</b> : null}
      </div>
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
  onChange: (value: T) => void;
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  groups,
  note,
  onChange,
}: SelectFieldProps<T>) {
  return (
    <label className="engField">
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
  onChange: (value: number) => void;
}

export function AssumptionRow({
  label,
  hint,
  value,
  unit,
  step = 0.1,
  onChange,
}: AssumptionRowProps) {
  return (
    <div className="assumptionRow">
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const next = event.target.valueAsNumber;
          onChange(Number.isFinite(next) ? next : 0);
        }}
      />
      <em>{unit}</em>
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
