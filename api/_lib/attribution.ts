/**
 * Who last changed each input, derived rather than stored.
 *
 * `model_versions` is already append-only and already carries the editor, so
 * walking it in order and comparing each version to the one before it yields
 * field-level authorship without a second write path to keep in step. A stored
 * edit log would have to be maintained by every code path that saves; a derived
 * one cannot fall out of date with the thing it describes.
 */

export interface FieldEdit {
  /** `section.key`, matching how the UI patches inputs. */
  field: string;
  email: string;
  name: string;
  at: string;
  /** Rendered values, so the bubble can say what changed without re-deriving. */
  from: string;
  to: string;
}

interface VersionRow {
  owner_email: string;
  owner_name: string;
  saved_at: Date | string;
  inputs: Record<string, Record<string, unknown>>;
}

const show = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString('en-US') : String(value);
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
};

/**
 * The most recent edit to each field, newest wins.
 *
 * The first version is the model's creation, so its fields are not attributed as
 * edits — everything would be "changed by" whoever created it, which tells a
 * reader nothing. Only differences from a previous state count as a change.
 */
export function lastEditByField(versions: readonly VersionRow[]): Record<string, FieldEdit> {
  const out: Record<string, FieldEdit> = {};
  for (let i = 1; i < versions.length; i += 1) {
    const previous = versions[i - 1];
    const current = versions[i];
    const at =
      current.saved_at instanceof Date ? current.saved_at.toISOString() : String(current.saved_at);

    for (const section of Object.keys(current.inputs ?? {})) {
      const now = current.inputs[section] ?? {};
      const before = previous.inputs?.[section] ?? {};
      for (const key of Object.keys(now)) {
        // itLoadMw is derived from the load split, so it changes whenever they
        // do and attributing it separately would double-report one edit.
        if (key === 'itLoadMw') continue;
        if (Object.is(now[key], before[key])) continue;
        out[`${section}.${key}`] = {
          field: `${section}.${key}`,
          email: current.owner_email,
          name: current.owner_name,
          at,
          from: show(before[key]),
          to: show(now[key]),
        };
      }
    }
  }
  return out;
}
