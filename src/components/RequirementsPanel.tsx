import { useCallback, useMemo, useRef, useState } from 'react';
import { ExtractUnavailable, httpClient, type RequirementsClient } from '../agent/client.js';
import { base64Of, convert } from '../documents/convert.js';
import { splitIntoSections } from '../documents/sections.js';
import { identityOf, restatementOf, uniqueRef } from '../documents/identity.js';

/**
 * Requirements per call when taking positions.
 *
 * Small enough that a batch is answered well inside the 60 seconds a function here is
 * given, which is the same constraint that makes the document itself be read in sections.
 */
export const POSITION_BATCH = 15;
import {
  STANCE_LABEL,
  STANCE_ORDER,
  TOPIC_LABEL,
  summarise,
  type KnownFact,
  type Position,
  type Requirement,
} from '../agent/requirements.js';

/**
 * The employer's requirements, read and answered.
 *
 * A provider is sent a document — a request for proposal, a specification, a schedule of
 * requirements — and has to say, requirement by requirement, where it stands. Doing that
 * by hand is a day's work and the part that gets skipped is the part that matters: the
 * requirements nobody here can actually evidence.
 *
 * So this screen is built around the open questions rather than the answers. A document is
 * read into requirements, each carrying the document's own words; each requirement is
 * answered against the facts the team has supplied, and anything the facts do not settle
 * comes back as a question. Answering a question adds a fact, and the answer is taken
 * again — the loop the whole thing exists for.
 *
 * The screen cannot talk itself into a position. The server's gate downgrades any claim
 * that cites no fact, and this shows the downgrade rather than hiding it, so a model that
 * wanted to assert a certification is visible as having wanted to.
 */

interface RequirementsPanelProps {
  /** Defaulted so the tests can script the server, as the documents checklist does. */
  client?: RequirementsClient;
  onClose: () => void;
}

type Phase = 'idle' | 'reading' | 'answering';

interface Rejected {
  name: string;
  why: string;
}

/** A fact's id is generated: the person writes what is true, not a key for it. */
let factCounter = 0;
const nextFactId = (): string => `f${++factCounter}`;

export function RequirementsPanel({ client = httpClient, onClose }: RequirementsPanelProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState<string | null>(null);
  const [documentName, setDocumentName] = useState<string | null>(null);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [refusedRequirements, setRefusedRequirements] = useState<Requirement[]>([]);
  const [rejected, setRejected] = useState<Rejected[]>([]);
  const [facts, setFacts] = useState<KnownFact[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [answering, setAnswering] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => summarise(requirements, positions), [requirements, positions]);
  const byRef = useMemo(() => new Map(requirements.map((r) => [r.ref, r])), [requirements]);

  const read = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setPhase('reading');
      setNote(null);
      setRejected([]);
      const accepted: Array<{ name: string; mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp'; base64: string }> = [];
      const refusedFiles: Rejected[] = [];
      // The characters of the first document that had any, for cutting it into sections.
      let source: string | null = null;
      for (const file of Array.from(files)) {
        const outcome = await convert({ name: file.name, mediaType: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
        if (outcome.kind === 'converted') {
          accepted.push({ name: outcome.document.name, mediaType: outcome.document.mediaType, base64: outcome.document.base64 });
          if (source === null) source = outcome.document.text;
        }
        else refusedFiles.push({ name: file.name, why: outcome.why });
      }
      setRejected(refusedFiles);
      if (accepted.length === 0) {
        setPhase('idle');
        setProgress(null);
        setNote('Nothing could be read. Provide the requirements as PDF, Word, Excel or text.');
        return;
      }
      // One document per pass: a requirement cites the document it came from, and merging
      // two employers' documents into one list loses which of them asked for what.
      const document = accepted[0];
      if (accepted.length > 1) setNote(`Read "${document.name}". Provide the others one at a time — a requirement belongs to the document that states it.`);

      /*
       * A document that reached us as text is read in sections; anything else goes whole.
       *
       * A function on this plan is killed at 60 seconds, and reading a real tender end to
       * end takes minutes — the first live attempt died exactly there. Sections are what
       * make the read possible, so this is not a fast path and a slow path but the only
       * path for the documents that need it. A PDF cannot be cut this way without losing
       * the pages a quote is checked against, so it is still sent whole and is still
       * subject to the same ceiling.
       */
      const queue =
        document.mediaType === 'text/plain' && typeof source === 'string'
          ? splitIntoSections(source).map((section) => ({ label: String(section.index), text: section.text, depth: 0 }))
          : [{ label: '1', text: null as string | null, depth: 0 }];
      const total = queue.length;

      const gathered: Requirement[] = [];
      const gatheredRefused: Requirement[] = [];
      // What has been read, by the document's own words rather than by its numbering, and
      // which references are already spoken for. See src/documents/identity.ts for why.
      const read = new Set<string>();
      const listedAsRefused = new Set<string>();
      const usedRefs = new Set<string>();
      // Where each of the document's own references has already been read, so a later reading under
      // that reference can be checked against the earlier one before it becomes a second row.
      const seenUnder = new Map<string, number[]>();
      const failures: string[] = [];
      let finished = 0;
      setProgress(total > 1 ? { done: 0, total } : null);
      while (queue.length > 0) {
        const section = queue.shift()!;
        const payload =
          section.text === null
            ? document
            : { ...document, base64: base64Of(new TextEncoder().encode(section.text)) };
        try {
          const outcome = await client.requirements(payload);
          if (outcome.kind === 'unclear') {
            /*
             * A section cut short is one whose obligations outrun a single reply, not one
             * that cannot be read. Halving it and reading each half is the answer that
             * costs only the sections that need it: a sparse document still goes at full
             * section size, and a dense one is subdivided exactly where it is dense.
             * Twice is the limit — a third failure is a real failure, and saying so beats
             * splitting until something fits.
             */
            if (outcome.why.includes('cut short') && section.text !== null && section.depth < 2) {
              const cut = Math.floor(section.text.length / 2);
              const breakAt = section.text.lastIndexOf('\n', cut);
              const at = breakAt > section.text.length / 4 ? breakAt : cut;
              queue.unshift(
                { label: `${section.label}a`, text: section.text.slice(0, at), depth: section.depth + 1 },
                { label: `${section.label}b`, text: section.text.slice(at), depth: section.depth + 1 },
              );
              continue;
            }
            failures.push(`section ${section.label}: ${outcome.why}`);
          } else {
            /*
             * The overlap between sections repeats text on purpose, so the same requirement
             * comes back twice and the first reading of it wins. Sameness is the quote, not
             * the reference — two clauses in different sections can carry the same bare
             * number, and collapsing those would lose one of them silently.
             */
            for (const r of outcome.requirements) {
              const id = identityOf(r);
              if (read.has(id)) continue;
              read.add(id);
              /*
               * A document states an obligation once as a clause and often again in a summary
               * table under the same reference. That is one obligation to answer, so the table's
               * wording is folded into the clause instead of standing as a second row — and it is
               * folded, never dropped, so that a wrong call costs a redundant line rather than an
               * obligation. Two clauses sharing a reference are still two requirements.
               */
              const siblings = seenUnder.get(r.ref) ?? [];
              let folded = false;
              for (const at of siblings) {
                const verdict = restatementOf(r.quote, gathered[at].quote);
                if (verdict === 'separate') continue;
                if (verdict === 'candidate') {
                  gathered[at] = { ...gathered[at], alsoStated: [...(gathered[at].alsoStated ?? []), r.quote] };
                } else {
                  // The earlier reading was the table's; this one is the clause, so it takes over
                  // the row and keeps the reference the rest of the panel already knows it by.
                  const wasThere = gathered[at];
                  gathered[at] = {
                    ...r,
                    ref: wasThere.ref,
                    alsoStated: [...(wasThere.alsoStated ?? []), wasThere.quote],
                  };
                }
                folded = true;
                break;
              }
              if (folded) continue;
              const ref = uniqueRef(r.ref, usedRefs, section.label);
              usedRefs.add(ref);
              seenUnder.set(r.ref, [...siblings, gathered.length]);
              gathered.push(ref === r.ref ? r : { ...r, ref });
            }
            /*
             * A requirement read in one section and refused in another section's overlap
             * belongs in the list it was read into, not in both.
             */
            for (const r of outcome.refused) {
              const id = identityOf(r);
              if (read.has(id) || listedAsRefused.has(id)) continue;
              listedAsRefused.add(id);
              const ref = uniqueRef(r.ref, usedRefs, section.label);
              usedRefs.add(ref);
              gatheredRefused.push(ref === r.ref ? r : { ...r, ref });
            }
          }
        } catch (error) {
          failures.push(`section ${section.label}: ${error instanceof ExtractUnavailable ? error.message : 'could not be read'}`);
        }
        if (section.depth === 0) finished += 1;
        setProgress(total > 1 ? { done: finished, total } : null);
      }
      setProgress(null);

      if (gathered.length === 0) {
        setPhase('idle');
        setNote(`The document could not be read: ${failures[0] ?? 'nothing was found in it'}`);
        return;
      }
      setDocumentName(document.name);
      setRequirements(gathered);
      setRefusedRequirements(gatheredRefused);
      setPositions([]);
      setPhase('idle');
      // A section that failed is said plainly rather than passed off as a complete read:
      // what is on screen is then known to be part of the document, not all of it.
      if (failures.length > 0) {
        setNote(
          `${failures.length} of ${total} sections could not be read, so this list is incomplete. ${failures[0]}`,
        );
      }
    },
    [client],
  );

  const answer = useCallback(
    async (withFacts: readonly KnownFact[]) => {
      if (requirements.length === 0) return;
      setPhase('answering');
      setNote(null);

      /*
       * Positions are taken a batch at a time, for the same reason the document is read a
       * section at a time: one call carrying every requirement runs past the 60 seconds a
       * function here is given. Every batch is shown the whole set of facts, because a
       * fact that settles a requirement may have been given for a different one, and the
       * requirements are what is divided, never the evidence.
       */
      const batches: Requirement[][] = [];
      for (let i = 0; i < requirements.length; i += POSITION_BATCH) {
        batches.push(requirements.slice(i, i + POSITION_BATCH));
      }
      const taken: Position[] = [];
      const failures: string[] = [];
      setProgress(batches.length > 1 ? { done: 0, total: batches.length } : null);
      for (const [i, batch] of batches.entries()) {
        try {
          const outcome = await client.assess({ requirements: batch, facts: withFacts });
          if (outcome.kind === 'unclear') failures.push(`batch ${i + 1}: ${outcome.why}`);
          else taken.push(...outcome.positions);
        } catch (error) {
          failures.push(`batch ${i + 1}: ${error instanceof ExtractUnavailable ? error.message : 'could not be answered'}`);
        }
        setProgress(batches.length > 1 ? { done: i + 1, total: batches.length } : null);
      }
      setProgress(null);

      if (taken.length > 0) setPositions(taken);
      if (failures.length > 0) {
        setNote(
          taken.length === 0
            ? `The requirements could not be answered: ${failures[0]}`
            : `${failures.length} of ${batches.length} batches could not be answered, so some requirements are unanswered. ${failures[0]}`,
        );
      }
      setPhase('idle');
    },
    [client, requirements],
  );

  const addFact = useCallback(
    (statement: string) => {
      const trimmed = statement.trim();
      if (!trimmed) return;
      const fact: KnownFact = { id: nextFactId(), statement: trimmed, source: 'told to it by the team' };
      const next = [...facts, fact];
      setFacts(next);
      setDraft('');
      setAnswering(null);
      void answer(next);
    },
    [answer, facts],
  );

  const ordered = useMemo(() => {
    const rank = (p: Position) => STANCE_ORDER.indexOf(p.stance);
    return [...positions].sort((a, b) => rank(a) - rank(b) || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  }, [positions]);

  const busy = phase !== 'idle';

  return (
    <div className="reqOverlay" role="dialog" aria-modal="true" aria-label="Employer's requirements">
      <div className="reqPanel">
        <header className="reqHeader">
          <div>
            <p className="reqEyebrow">EMPLOYER'S REQUIREMENTS</p>
            <h2>{documentName ?? 'Read a requirements document'}</h2>
          </div>
          <button type="button" className="outlineButton" onClick={onClose}>
            Close
          </button>
        </header>

        {requirements.length === 0 ? (
          <section className="reqDrop">
            <p>
              Provide the document the employer sent — a request for proposal, a specification, a schedule of
              requirements. PDF, Word, Excel, text and photographed pages are read.
            </p>
            <input
              ref={fileInput}
              type="file"
              className="reqFile"
              multiple
              onChange={(event) => void read(event.target.files)}
              disabled={busy}
              aria-label="Requirements document"
            />
            <button type="button" className="primaryButton" disabled={busy} onClick={() => fileInput.current?.click()}>
              {phase === 'reading'
                ? progress
                  ? `Reading section ${progress.done + 1} of ${progress.total}…`
                  : 'Reading the document…'
                : 'Choose a document'}
            </button>
            <p className="reqAside">
              It reads what the document obliges a provider to do, quoting the document for each requirement. It does
              not decide whether any of it is met — that comes next, and only from facts you give it.
            </p>
          </section>
        ) : (
          <>
            <section className="reqSummary">
              <p className="reqCount">
                <strong>{requirements.length}</strong> requirements read
                {refusedRequirements.length ? <> · <span className="reqRefused">{refusedRequirements.length} refused for want of evidence</span></> : null}
              </p>
              {positions.length === 0 ? (
                <button type="button" className="primaryButton" disabled={busy} onClick={() => void answer(facts)}>
                  {phase === 'answering'
                    ? progress
                      ? `Answering ${progress.done + 1} of ${progress.total}…`
                      : 'Answering…'
                    : facts.length
                      ? 'Answer them'
                      : 'Answer them with nothing known yet'}
                </button>
              ) : (
                <ul className="reqTally">
                  {STANCE_ORDER.map((stance) => (
                    <li key={stance} className={`reqTally-${stance}`}>
                      <strong>{summary.byStance[stance]}</strong> {STANCE_LABEL[stance]}
                    </li>
                  ))}
                </ul>
              )}
              {positions.length > 0 && summary.openMandatory > 0 ? (
                <p className="reqVerdict">
                  <strong>{summary.openMandatory}</strong> mandatory {summary.openMandatory === 1 ? 'requirement is' : 'requirements are'} not
                  settled. A response cannot be sent while that is true.
                </p>
              ) : null}
              {positions.length > 0 && summary.openMandatory === 0 ? (
                <p className="reqVerdict reqVerdict-clear">Every mandatory requirement has a position resting on a stated fact.</p>
              ) : null}
            </section>

            {ordered.length > 0 ? (
              <ol className="reqList">
                {ordered.map((position) => {
                  const requirement = byRef.get(position.ref);
                  return (
                    <li key={position.ref} className={`reqItem reqItem-${position.stance}`}>
                      <div className="reqItemHead">
                        <span className="reqRef">{position.ref}</span>
                        <span className={`reqStance reqStance-${position.stance}`}>{STANCE_LABEL[position.stance]}</span>
                        {requirement ? <span className="reqTopic">{TOPIC_LABEL[requirement.topic]}</span> : null}
                        {requirement?.obligation === 'mandatory' ? <span className="reqMust">MANDATORY</span> : null}
                      </div>
                      {requirement ? <p className="reqDemand">{requirement.demand}</p> : null}
                      {requirement ? (
                        <blockquote className="reqQuote">
                          “{requirement.quote}”{requirement.page ? <cite> — page {requirement.page}</cite> : null}
                        </blockquote>
                      ) : null}
                      {requirement?.alsoStated?.length ? (
                        <p className="reqAlsoStated">
                          Also stated as: {requirement.alsoStated.map((q) => `“${q}”`).join(' · ')}
                        </p>
                      ) : null}
                      {position.because ? <p className="reqBecause">{position.because}</p> : null}
                      {position.cites.length > 0 ? (
                        <p className="reqCites">
                          Resting on: {position.cites.map((id) => facts.find((f) => f.id === id)?.statement ?? id).join(' · ')}
                        </p>
                      ) : null}
                      {position.downgraded ? (
                        <p className="reqDowngraded">Held back: {position.downgraded}.</p>
                      ) : null}
                      {position.question ? (
                        answering === position.ref ? (
                          <form
                            className="reqAnswer"
                            onSubmit={(event) => {
                              event.preventDefault();
                              addFact(draft);
                            }}
                          >
                            <label htmlFor={`answer-${position.ref}`}>{position.question}</label>
                            <textarea
                              id={`answer-${position.ref}`}
                              value={draft}
                              rows={3}
                              onChange={(event) => setDraft(event.target.value)}
                              placeholder="What is true, and what evidences it."
                            />
                            <div className="reqAnswerActions">
                              <button type="submit" className="primaryButton" disabled={busy || !draft.trim()}>
                                Add it and answer again
                              </button>
                              <button type="button" className="outlineButton" onClick={() => { setAnswering(null); setDraft(''); }}>
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <p className="reqQuestion">
                            <span>{position.question}</span>
                            <button type="button" className="linkButton" disabled={busy} onClick={() => { setAnswering(position.ref); setDraft(''); }}>
                              Answer this
                            </button>
                          </p>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            ) : null}

            {refusedRequirements.length > 0 ? (
              <details className="reqRefusedList">
                <summary>{refusedRequirements.length} refused for want of evidence</summary>
                <ul>
                  {refusedRequirements.map((r, i) => (
                    <li key={`${r.ref}-${i}`}>
                      <strong>{r.ref}</strong> — {r.refused}. {r.demand ? <em>{r.demand}</em> : null}
                    </li>
                  ))}
                </ul>
                <p className="reqAside">
                  These were stated and then dropped: for a document read as text, a requirement whose words are not in
                  the file does not survive. They are shown so a document that produces many of them is visible as one.
                </p>
              </details>
            ) : null}

            {facts.length > 0 ? (
              <details className="reqFacts">
                <summary>{facts.length} {facts.length === 1 ? 'fact' : 'facts'} it has been given</summary>
                <ul>
                  {facts.map((f) => (
                    <li key={f.id}>
                      {f.statement} <span className="reqSource">({f.source})</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}

        {rejected.length > 0 ? (
          <ul className="reqRejected">
            {rejected.map((r) => (
              <li key={r.name}>{r.why}</li>
            ))}
          </ul>
        ) : null}
        {note ? <p className="reqNote">{note}</p> : null}
      </div>
    </div>
  );
}
