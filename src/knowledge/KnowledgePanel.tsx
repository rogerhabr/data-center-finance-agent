import { useCallback, useEffect, useMemo, useState } from 'react';
import { httpClient } from '../agent/client.js';
import { REGIONS } from '../engine/reference.js';
import type { RegionKey } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import { remoteEnabled } from '../remote.js';
import { toExtractable } from './files.js';
import { draftsFromFindings, knowledgeFields } from './intake.js';
import { decideKnowledge, listKnowledge, setCaseClient, submitKnowledge } from './remote.js';
import { problemsWith } from './rules.js';
import { SOURCE_FORMATS, type KnowledgeDraft, type KnowledgeEntry, type SourceFormat } from './types.js';
import { describeEntry, draftFromForm, emptyForm, matches, orderForList, type KnowledgeForm } from './view.js';

interface Props {
  /** The open case, if it has been saved: captures from it are kept with its client. */
  modelId: string | null;
  onClose: () => void;
  /** Called after anything changes what cases may draw on. */
  onChanged?: () => void;
}

type Tab = 'browse' | 'add' | 'file' | 'approve';

const FORMAT_LABEL: Readonly<Record<SourceFormat, string>> = {
  document: 'Document',
  email: 'Email',
  meeting: 'Meeting',
  call: 'Call',
  web: 'Web page',
  note: 'Own note',
  other: 'Other',
};

/**
 * The knowledge base on screen: what cases draw on, adding to it from any source, and —
 * for the approver — deciding. Every decision it shows is made in view.ts, intake.ts and
 * rules.ts, which are tested; this draws them.
 */
export function KnowledgePanel({ modelId, onClose, onChanged }: Props) {
  const [tab, setTab] = useState<Tab>('browse');
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [approver, setApprover] = useState(false);
  const [client, setClient] = useState<string | null>(null);
  const [clientDraft, setClientDraft] = useState('');
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const now = useMemo(() => new Date(), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const load = useCallback(() => {
    if (!remoteEnabled) return;
    void listKnowledge(modelId).then((r) => {
      if (!r.ok || !r.data) {
        setNote(r.error ?? 'Could not read the knowledge base.');
        return;
      }
      setEntries(r.data.entries);
      setApprover(r.data.approver);
      setClient(r.data.client);
      setClientDraft(r.data.client ?? '');
    });
  }, [modelId]);
  useEffect(load, [load]);

  const changed = () => {
    load();
    onChanged?.();
  };

  const saveClient = () => {
    if (!modelId) return;
    void setCaseClient(modelId, clientDraft).then((r) => {
      setNote(r.ok ? (r.data?.client ? `This case now belongs to ${r.data.client}.` : 'This case is now unassigned.') : r.error ?? 'Could not set the client.');
      if (r.ok) changed();
    });
  };

  const shown = useMemo(() => orderForList(entries.filter((e) => matches(e, query)), now), [entries, query, now]);
  const waiting = useMemo(() => entries.filter((e) => e.status === 'submitted'), [entries]);

  return (
    <div className="helpOverlay" role="dialog" aria-modal="true" aria-label="Knowledge base">
      <div className="helpShell">
        <header className="helpHeader">
          <div>
            <span className="eyebrow">KNOWLEDGE</span>
            <h2>What cases draw on</h2>
          </div>
          <div className="helpTabs">
            <button type="button" className={tab === 'browse' ? 'is-active' : ''} onClick={() => setTab('browse')}>
              Entries
            </button>
            <button type="button" className={tab === 'add' ? 'is-active' : ''} onClick={() => setTab('add')}>
              Add
            </button>
            <button type="button" className={tab === 'file' ? 'is-active' : ''} onClick={() => setTab('file')}>
              From a file
            </button>
            {approver ? (
              <button type="button" className={tab === 'approve' ? 'is-active' : ''} onClick={() => setTab('approve')}>
                Approve{waiting.length ? ` (${waiting.length})` : ''}
              </button>
            ) : null}
            <button type="button" className="helpClose" onClick={onClose} aria-label="Close the knowledge base">
              Close
            </button>
          </div>
        </header>

        <div className="helpBody">
          {!remoteEnabled ? (
            <p className="shareEmpty">
              The knowledge base is kept on the server and needs sign-in, which this build does not have. Cases here run on
              the reference tables, as before.
            </p>
          ) : (
            <>
              <p className="shareEmpty">
                Two layers. <b>Shared expertise</b> is loaded directly — industry sources, utility schedules, your own notes —
                and every case can use it. Anything <b>captured from a client&apos;s case</b> stays with that client&apos;s cases
                only. Nothing reaches a case until the approver approves it, and every figure a case takes from here is cited
                in its ledger.
              </p>
              {modelId ? (
                <div className="shareInvite knowledgeClient">
                  <input
                    type="text"
                    value={clientDraft}
                    placeholder="Client this case belongs to"
                    aria-label="Client this case belongs to"
                    onChange={(e) => setClientDraft(e.target.value)}
                  />
                  <button type="button" className="outlineButton" onClick={saveClient}>
                    {client ? 'Change client' : 'Set client'}
                  </button>
                </div>
              ) : (
                <p className="shareEmpty">Save the case to give it a client; until then it draws on the shared expertise only.</p>
              )}
              {note ? <p className="shareNote">{note}</p> : null}

              {tab === 'browse' ? (
                <section>
                  <div className="shareInvite">
                    <input type="search" value={query} placeholder="Search entries" aria-label="Search entries" onChange={(e) => setQuery(e.target.value)} />
                  </div>
                  {shown.length === 0 ? (
                    <p className="shareEmpty">{entries.length === 0 ? 'Nothing on record yet.' : 'Nothing matches that search.'}</p>
                  ) : (
                    <ul className="shareList knowledgeList">
                      {shown.map((e) => (
                        <EntryRow key={e.id} entry={e} now={now} />
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}

              {tab === 'add' ? <AddForm modelId={modelId} client={client} onFiled={changed} /> : null}
              {tab === 'file' ? <FromFile modelId={modelId} client={client} onFiled={changed} /> : null}
              {tab === 'approve' && approver ? <Approvals waiting={waiting} entries={entries} now={now} onDecided={changed} /> : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function EntryRow({ entry, now, children }: { entry: KnowledgeEntry; now: Date; children?: React.ReactNode }) {
  const v = describeEntry(entry, now);
  return (
    <li className={v.live ? 'is-live' : 'is-idle'}>
      <div>
        <b>
          #{v.id} {v.title}
        </b>
        <span className="knowledgeBody">{v.body}</span>
        <small>
          {v.basis} · {v.scope} · {v.region} · until {entry.validUntil.slice(0, 10)}
        </small>
        <small>{v.source}</small>
        <small>{v.submitted}</small>
        {v.note ? <small className="knowledgeWhy">{v.note}</small> : null}
      </div>
      {children}
    </li>
  );
}

function Problems({ problems }: { problems: string[] }) {
  if (!problems.length) return null;
  return (
    <ul className="knowledgeProblems" aria-live="polite">
      {problems.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

function AddForm({ modelId, client, onFiled }: { modelId: string | null; client: string | null; onFiled: () => void }) {
  const [form, setForm] = useState<KnowledgeForm>(() => emptyForm(new Date()));
  const [serverProblems, setServerProblems] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const set = <K extends keyof KnowledgeForm>(key: K, value: KnowledgeForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDone(null);
    setServerProblems([]);
  };
  const draft = draftFromForm(form, { modelId, client });
  const problems = problemsWith(draft, new Date());
  const fields = useMemo(() => knowledgeFields(), []);

  const submit = () => {
    void submitKnowledge(draft, form.scope === 'case' ? modelId : null).then((r) => {
      if (r.ok) {
        setDone(`Filed as #${r.data?.entry.id}. It reaches cases once it is approved.`);
        setForm(emptyForm(new Date()));
        onFiled();
      } else setServerProblems(r.problems ?? [r.error ?? 'Could not file it.']);
    });
  };

  return (
    <section className="knowledgeForm">
      <label>
        <span>Kind</span>
        <select value={form.kind} onChange={(e) => set('kind', e.target.value as KnowledgeForm['kind'])}>
          <option value="figure">A figure for one input</option>
          <option value="statement">A statement or judgement</option>
        </select>
      </label>
      <label>
        <span>Title</span>
        <input type="text" value={form.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      <label>
        <span>Kept for</span>
        <select value={form.scope} onChange={(e) => set('scope', e.target.value as KnowledgeForm['scope'])}>
          <option value="shared">Shared expertise — every case</option>
          <option value="case" disabled={!modelId}>
            This case&apos;s client only{client ? ` (${client})` : ''}
          </option>
        </select>
      </label>
      <label>
        <span>Region</span>
        <select value={form.region} onChange={(e) => set('region', e.target.value as RegionKey | '')}>
          <option value="">Every region</option>
          {Object.entries(REGIONS).map(([key, r]) => (
            <option key={key} value={key}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      {form.kind === 'figure' ? (
        <>
          <label>
            <span>Input</span>
            <select value={form.path} onChange={(e) => set('path', e.target.value)}>
              {fields.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Value, in {fieldLabel(form.path)?.unit ?? 'the field’s unit'}</span>
            <input type="text" inputMode="decimal" value={form.value} onChange={(e) => set('value', e.target.value)} />
          </label>
        </>
      ) : (
        <>
          <label className="is-wide">
            <span>Statement</span>
            <textarea rows={3} value={form.statement} onChange={(e) => set('statement', e.target.value)} />
          </label>
          <label>
            <span>Topics, comma-separated</span>
            <input type="text" value={form.topics} onChange={(e) => set('topics', e.target.value)} />
          </label>
        </>
      )}
      <label>
        <span>Basis</span>
        <select value={form.basis} onChange={(e) => set('basis', e.target.value as KnowledgeForm['basis'])}>
          <option value="published">Published — read from a source someone can find</option>
          <option value="derived">Derived — worked out, working shown</option>
          <option value="estimated">Estimate — neither</option>
        </select>
      </label>
      {form.basis === 'derived' ? (
        <label className="is-wide">
          <span>Derivation</span>
          <input type="text" value={form.derivation} onChange={(e) => set('derivation', e.target.value)} />
        </label>
      ) : null}
      <label>
        <span>From whom</span>
        <input type="text" value={form.from} placeholder="Person and organisation, or publisher" onChange={(e) => set('from', e.target.value)} />
      </label>
      <label>
        <span>What the source is</span>
        <input type="text" value={form.description} onChange={(e) => set('description', e.target.value)} />
      </label>
      <label>
        <span>Arrived as</span>
        <select value={form.format} onChange={(e) => set('format', e.target.value as SourceFormat)}>
          {SOURCE_FORMATS.map((f) => (
            <option key={f} value={f}>
              {FORMAT_LABEL[f]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Received or published</span>
        <input type="date" value={form.receivedAt} onChange={(e) => set('receivedAt', e.target.value)} />
      </label>
      <label>
        <span>Document name</span>
        <input type="text" value={form.document} onChange={(e) => set('document', e.target.value)} />
      </label>
      <label>
        <span>Page</span>
        <input type="text" inputMode="numeric" value={form.page} onChange={(e) => set('page', e.target.value)} />
      </label>
      <label>
        <span>URL</span>
        <input type="url" value={form.url} onChange={(e) => set('url', e.target.value)} />
      </label>
      <label className="is-wide">
        <span>Quote, verbatim</span>
        <textarea rows={2} value={form.quote} onChange={(e) => set('quote', e.target.value)} />
      </label>
      <label>
        <span>Applies until</span>
        <input type="date" value={form.validUntil} onChange={(e) => set('validUntil', e.target.value)} />
      </label>
      <div className="is-wide">
        <Problems problems={serverProblems.length ? serverProblems : problems} />
        <button type="button" className="actionPrimary" disabled={problems.length > 0} onClick={submit}>
          Submit for approval
        </button>
        {done ? <p className="shareNote">{done}</p> : null}
      </div>
    </section>
  );
}

function FromFile({ modelId, client, onFiled }: { modelId: string | null; client: string | null; onFiled: () => void }) {
  const [from, setFrom] = useState('');
  const [format, setFormat] = useState<SourceFormat>('document');
  const [keepWith, setKeepWith] = useState<'shared' | 'case'>('shared');
  const [region, setRegion] = useState<RegionKey | ''>('');
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<KnowledgeDraft[]>([]);
  const [held, setHeld] = useState<Array<{ path: string; why: string }>>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [filed, setFiled] = useState<string | null>(null);

  const read = async (file: File) => {
    setBusy(true);
    setWhy(null);
    setDrafts([]);
    setHeld([]);
    setFiled(null);
    try {
      const doc = await toExtractable(file);
      if (!doc.ok) {
        setWhy(doc.why);
        return;
      }
      const outcome = await httpClient.extract({ document: doc.document, fields: knowledgeFields() }).catch((error: unknown) => ({
        kind: 'unclear' as const,
        why: error instanceof Error && /no model/i.test(error.message)
          ? 'This deployment has no language model, so figures cannot be read out of files here. Enter them on the Add tab with their quote, or paste the text as a statement.'
          : 'The file could not be read just now.',
      }));
      if (outcome.kind !== 'findings') {
        setWhy(outcome.why);
        return;
      }
      const today = new Date();
      const until = new Date(today);
      until.setUTCFullYear(until.getUTCFullYear() + 1);
      const result = draftsFromFindings(outcome.findings, {
        document: file.name,
        from: from.trim(),
        format,
        receivedAt: today.toISOString().slice(0, 10),
        scope: keepWith === 'case' ? { kind: 'client', client: client ?? '' } : { kind: 'shared' },
        origin: keepWith === 'case' && modelId ? { kind: 'case', modelId } : { kind: 'direct' },
        region: region === '' ? null : region,
        validUntil: until.toISOString().slice(0, 10),
      });
      setDrafts(result.drafts);
      setHeld(result.held);
      setChosen(new Set(result.drafts.map((_, i) => i)));
      if (!result.drafts.length && !result.held.length) setWhy('No figure the model uses was found stated in that file.');
    } finally {
      setBusy(false);
    }
  };

  const submitChosen = async () => {
    let ok = 0;
    const refused: string[] = [];
    for (const [i, d] of drafts.entries()) {
      if (!chosen.has(i)) continue;
      const r = await submitKnowledge(d, keepWith === 'case' ? modelId : null);
      if (r.ok) ok += 1;
      else refused.push(`${d.title}: ${(r.problems ?? [r.error ?? 'refused']).join(' ')}`);
    }
    setFiled(`${ok} filed for approval.${refused.length ? ` Refused: ${refused.join(' · ')}` : ''}`);
    if (ok) onFiled();
  };

  const now = new Date();
  return (
    <section>
      <p className="shareEmpty">
        PDF, images, Word, Excel, email or text. Figures are read only where the file states them, with the line quoted; you
        choose which to submit, and the approver decides.
      </p>
      <div className="knowledgeForm">
        <label>
          <span>From whom</span>
          <input type="text" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>Arrived as</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as SourceFormat)}>
            {SOURCE_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Kept for</span>
          <select value={keepWith} onChange={(e) => setKeepWith(e.target.value as 'shared' | 'case')}>
            <option value="shared">Shared expertise — every case</option>
            <option value="case" disabled={!modelId}>
              This case&apos;s client only{client ? ` (${client})` : ''}
            </option>
          </select>
        </label>
        <label>
          <span>Region</span>
          <select value={region} onChange={(e) => setRegion(e.target.value as RegionKey | '')}>
            <option value="">Every region</option>
            {Object.entries(REGIONS).map(([key, r]) => (
              <option key={key} value={key}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="is-wide">
          <span>File</span>
          <input
            type="file"
            disabled={busy || !from.trim()}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.eml,.txt,.csv,.md,.json,.html"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void read(file);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {!from.trim() ? <p className="shareEmpty">Say who it came from first; every figure filed from it will carry that.</p> : null}
      {busy ? <p className="shareNote">Reading…</p> : null}
      {why ? <p className="shareNote">{why}</p> : null}
      {drafts.length ? (
        <ul className="shareList knowledgeList">
          {drafts.map((d, i) => {
            const problems = problemsWith(d, now);
            return (
              <li key={`${d.path}-${i}`}>
                <label className="knowledgePick">
                  <input
                    type="checkbox"
                    checked={chosen.has(i)}
                    disabled={problems.length > 0}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(i);
                      else next.delete(i);
                      setChosen(next);
                    }}
                  />
                  <span>
                    <b>
                      {d.value} {d.unit} — {fieldLabel(d.path ?? '')?.label}
                    </b>
                    <small>
                      “{d.source.quote}”{d.source.page ? `, p. ${d.source.page}` : ''} · {d.basis}
                    </small>
                    <Problems problems={problems} />
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}
      {held.length ? (
        <ul className="knowledgeProblems">
          {held.map((h, i) => (
            <li key={`${h.path}-${i}`}>
              {fieldLabel(h.path)?.label ?? h.path}: {h.why}
            </li>
          ))}
        </ul>
      ) : null}
      {drafts.length ? (
        <button type="button" className="actionPrimary" disabled={chosen.size === 0} onClick={() => void submitChosen()}>
          Submit {chosen.size} for approval
        </button>
      ) : null}
      {filed ? <p className="shareNote">{filed}</p> : null}
    </section>
  );
}

function Approvals({ waiting, entries, now, onDecided }: { waiting: KnowledgeEntry[]; entries: KnowledgeEntry[]; now: Date; onDecided: () => void }) {
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const approved = entries.filter((e) => e.status === 'approved');

  const decide = (id: number, action: 'approve' | 'reject' | 'supersede', extra: { note?: string; supersededBy?: number } = {}) => {
    void decideKnowledge(id, action, extra).then((r) => {
      setNote(r.ok ? `#${id} ${action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'superseded'}.` : r.error ?? 'Could not decide.');
      if (r.ok) onDecided();
    });
  };

  return (
    <section>
      {note ? <p className="shareNote">{note}</p> : null}
      {waiting.length === 0 ? <p className="shareEmpty">Nothing waiting.</p> : null}
      <ul className="shareList knowledgeList">
        {waiting.map((e) => (
          <EntryRow key={e.id} entry={e} now={now}>
            <div className="knowledgeDecide">
              <button type="button" className="outlineButton" onClick={() => decide(e.id, 'approve')}>
                Approve
              </button>
              <input
                type="text"
                placeholder="Reason, to reject"
                aria-label={`Reason to reject #${e.id}`}
                value={reasons[e.id] ?? ''}
                onChange={(ev) => setReasons((r) => ({ ...r, [e.id]: ev.target.value }))}
              />
              <button type="button" className="outlineButton" disabled={!(reasons[e.id] ?? '').trim()} onClick={() => decide(e.id, 'reject', { note: reasons[e.id] })}>
                Reject
              </button>
            </div>
          </EntryRow>
        ))}
      </ul>
      {approved.length ? (
        <>
          <p className="shareEmpty">
            To replace an approved entry, approve its successor first, then supersede the old one with it here. The successor
            must be for the same field and kept for the same scope.
          </p>
          <ul className="shareList knowledgeList">
            {approved.map((e) => {
              const successors = approved.filter(
                (o) => o.id !== e.id && o.kind === e.kind && o.path === e.path && JSON.stringify(o.scope) === JSON.stringify(e.scope),
              );
              return (
                <EntryRow key={e.id} entry={e} now={now}>
                  {successors.length ? (
                    <div className="knowledgeDecide">
                      <select
                        aria-label={`Supersede #${e.id} with`}
                        defaultValue=""
                        onChange={(ev) => {
                          if (ev.target.value) decide(e.id, 'supersede', { supersededBy: Number(ev.target.value) });
                        }}
                      >
                        <option value="">Supersede with…</option>
                        {successors.map((o) => (
                          <option key={o.id} value={o.id}>
                            #{o.id} {o.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </EntryRow>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}
