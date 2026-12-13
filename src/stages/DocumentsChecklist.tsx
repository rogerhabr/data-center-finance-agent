import { useState } from 'react';
import { LIFECYCLE, documentsFor } from '../agent/documents.js';
import { httpClient, ExtractUnavailable, type ExtractClient } from '../agent/client.js';
import { applyBlocker, changesFromFindings, type Finding } from '../agent/extraction.js';
import { fieldsFor } from '../agent/fieldHints.js';
import { extractEntry } from '../engine/ledger.js';
import type { ModelInputs } from '../engine/types.js';
import type { Patch } from './types.js';

interface Props {
  inputs: ModelInputs;
  patch: Patch;
  /** Injected so the checklist can be driven without a server. */
  client?: ExtractClient;
}

/** What one document's reading came back with, kept beside it until applied. */
interface Reading {
  name: string;
  findings: Finding[] | null;
  note: string | null;
  busy: boolean;
}

/** Base64 of a file with no newlines, as the API wants it. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'));
    reader.onload = () => {
      const url = String(reader.result ?? '');
      resolve(url.slice(url.indexOf(',') + 1).replace(/\s+/g, ''));
    };
    reader.readAsDataURL(file);
  });
}

/**
 * The documents a greenfield case rests on, grouped by the step of the project they
 * belong to, with what each would settle and whether it has been provided.
 *
 * Marking one provided records the name and the time and nothing else: the fields it
 * settles keep their labelled estimates until extraction reads the document, which is
 * the layer this list is laid out for. A provided document is a document somebody has.
 */
export function DocumentsChecklist({ inputs, patch, client = httpClient }: Props) {
  const docs = documentsFor(inputs);
  const missing = docs.filter((d) => d.status === 'missing').length;
  const [readings, setReadings] = useState<Record<string, Reading>>({});

  const setProvided = (id: string, name: string, status?: 'provided' | 'extracted' | 'confirmed') => {
    const provided = { ...inputs.documents.provided };
    const prior = provided[id];
    provided[id] = { name, at: prior?.at ?? new Date().toISOString(), ...(status ? { status } : {}) };
    patch('documents', 'provided', provided as never);
  };

  /*
   * Read a file: provided the moment it is chosen, extracted once the server has read it.
   * Nothing is written to a field here. Each finding is shown with its quote and page and
   * applied one by one, which is the same confirmation a dictated figure costs.
   */
  const read = async (id: string, file: File) => {
    setReadings((r) => ({ ...r, [id]: { name: file.name, findings: null, note: 'Reading…', busy: true } }));
    setProvided(id, file.name);
    try {
      const mediaType =
        file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
          ? 'application/pdf'
          : /^image\/(png|jpeg|webp)$/.test(file.type)
            ? (file.type as 'image/png' | 'image/jpeg' | 'image/webp')
            : 'text/plain';
      const base64 = await fileToBase64(file);
      const outcome = await client.extract({ document: { name: file.name, mediaType, base64 }, fields: fieldsFor(id) });
      if (outcome.kind === 'unclear') {
        setReadings((r) => ({ ...r, [id]: { name: file.name, findings: null, note: `Could not read it: ${outcome.why}.`, busy: false } }));
        return;
      }
      const found = outcome.findings.filter((f) => f.found).length;
      setReadings((r) => ({ ...r, [id]: { name: file.name, findings: outcome.findings, note: found ? null : 'Read it, and found none of these figures stated in it.', busy: false } }));
      setProvided(id, file.name, 'extracted');
    } catch (error) {
      const why = error instanceof ExtractUnavailable ? error.message : 'the server could not be reached';
      setReadings((r) => ({ ...r, [id]: { name: file.name, findings: null, note: `Not read: ${why}`, busy: false } }));
    }
  };

  const applyFinding = (id: string, finding: Finding) => {
    const [change] = changesFromFindings([finding], readings[id]?.name ?? 'the document');
    if (!change) return;
    const name = readings[id]?.name ?? inputs.documents.provided[id]?.name ?? 'the document';
    patch(change.section as never, change.key as never, change.value as never, extractEntry({ id, name }, finding));
    setProvided(id, readings[id]?.name ?? inputs.documents.provided[id]?.name ?? '', 'confirmed');
    setReadings((r) => ({ ...r, [id]: { ...r[id], findings: (r[id]?.findings ?? []).filter((f) => f.path !== finding.path) } }));
  };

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
                    <input
                      type="file"
                      accept="application/pdf,text/plain,image/png,image/jpeg,image/webp,.pdf,.txt,.png,.jpg,.jpeg,.webp"
                      aria-label={`Read ${d.name}`}
                      disabled={readings[d.id]?.busy}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        if (file) void read(d.id, file);
                      }}
                    />
                  </label>
                  {readings[d.id]?.note ? <small className="documentsNote">{readings[d.id].note}</small> : null}
                  {readings[d.id]?.findings?.some((f) => f.found) ? (
                    <ul className="documentsFindings">
                      {readings[d.id].findings!.filter((f) => f.found).map((f) => {
                        const mismatch = applyBlocker(f);
                        return (
                          <li key={f.path} className={mismatch ? 'is-warn' : undefined}>
                            <b>{f.path}</b> = <span className="num">{f.value}{f.unit ? ` ${f.unit}` : ''}</span>
                            <small>“{f.quote}”{f.page !== null ? ` — page ${f.page}` : ''}</small>
                            {mismatch ? <small className="documentsNote documentsMismatch">{mismatch}</small> : null}
                            <button
                              type="button"
                              className="populateApply"
                              disabled={mismatch !== null}
                              title={mismatch ?? undefined}
                              onClick={() => applyFinding(d.id, f)}
                            >
                              Apply
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </details>
  );
}
