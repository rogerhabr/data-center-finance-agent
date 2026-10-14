import { LIFECYCLE, documentsFor } from '../agent/documents';
import type { ModelInputs } from '../engine/types';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  patch: Patch;
}

/**
 * The documents a greenfield case rests on, grouped by the step of the project they
 * belong to, with what each would settle and whether it has been provided.
 *
 * Marking one provided records the name and the time and nothing else: the fields it
 * settles keep their labelled estimates until extraction reads the document, which is
 * the layer this list is laid out for. A provided document is a document somebody has.
 */
export function DocumentsChecklist({ inputs, patch }: Props) {
  const docs = documentsFor(inputs);
  const missing = docs.filter((d) => d.status === 'missing').length;

  const mark = (id: string, name: string) => {
    const provided = { ...inputs.documents.provided };
    if (name.trim()) provided[id] = { name: name.trim(), at: new Date().toISOString() };
    else delete provided[id];
    patch('documents', 'provided', provided as never);
  };

  return (
    <details className="agentFindings documentsChecklist" open={missing > 0}>
      <summary>
        Documents that would replace the estimates · {missing} of {docs.length} still to provide
      </summary>
      {LIFECYCLE.map((step) => {
        const here = docs.filter((d) => d.step === step.id);
        if (here.length === 0) return null;
        return (
          <div key={step.id} className="documentsStep">
            <h4>{step.label}</h4>
            <ul>
              {here.map((d) => (
                <li key={d.id} className={d.status === 'missing' ? 'is-warn' : 'is-ok'}>
                  <b>{d.name}</b>
                  <small>
                    {d.why} Settles {d.settles.length} field{d.settles.length === 1 ? '' : 's'}.
                  </small>
                  <label className="documentsMark">
                    <span className={`basisChip is-${d.status === 'missing' ? 'estimated' : 'published'}`}>{d.status}</span>
                    <input
                      type="text"
                      placeholder="File name or reference, once you have it"
                      defaultValue={inputs.documents.provided[d.id]?.name ?? ''}
                      onBlur={(e) => mark(d.id, e.currentTarget.value)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </details>
  );
}
