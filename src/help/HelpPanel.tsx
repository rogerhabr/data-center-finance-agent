import { Fragment, useEffect, useMemo, useState } from 'react';
import { authConfigured, diagnose } from '../auth/msal.js';
import { GUIDE } from './guide.js';
import { LEXICON, LEXICON_ENTRIES } from './lexicon.js';

interface Props {
  onClose: () => void;
}

type Tab = 'guide' | 'lexicon' | 'connection';

/**
 * Help is an overlay rather than a seventh stage: it is needed *while* filling a
 * field, and a numbered stage flow that suddenly has a non-stage in it stops
 * reading as a sequence.
 */
export function HelpPanel({ onClose }: Props) {
  const [tab, setTab] = useState<Tab>('guide');
  const [query, setQuery] = useState('');

  // Escape closes it. Anything covering the whole screen needs a way out that
  // does not require finding a button first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const needle = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle) return null;
    return LEXICON_ENTRIES.filter(
      (e) =>
        e.term.toLowerCase().includes(needle) ||
        e.meaning.toLowerCase().includes(needle) ||
        (e.unit ?? '').toLowerCase().includes(needle),
    );
  }, [needle]);

  const termCount = LEXICON_ENTRIES.length;

  return (
    <div className="helpOverlay" role="dialog" aria-modal="true" aria-label="Help">
      <div className="helpShell">
        <header className="helpHeader">
          <div>
            <span className="eyebrow">HELP</span>
            <h2>
              {tab === 'guide'
                ? 'How to use the model'
                : tab === 'lexicon'
                  ? 'Lexicon'
                  : 'Connection'}
            </h2>
          </div>
          <div className="helpTabs">
            <button
              type="button"
              className={tab === 'guide' ? 'is-active' : ''}
              onClick={() => setTab('guide')}
            >
              Guide
            </button>
            <button
              type="button"
              className={tab === 'lexicon' ? 'is-active' : ''}
              onClick={() => setTab('lexicon')}
            >
              Lexicon
            </button>
            {authConfigured ? (
              <button
                type="button"
                className={tab === 'connection' ? 'is-active' : ''}
                onClick={() => setTab('connection')}
              >
                Connection
              </button>
            ) : null}
            <button type="button" className="helpClose" onClick={onClose} aria-label="Close help">
              ✕
            </button>
          </div>
        </header>

        <div className="helpBody">
          {tab === 'connection' ? (
            <ConnectionTab />
          ) : tab === 'guide' ? (
            <div className="helpGuide">
              {GUIDE.map((section) => (
                <section key={section.heading}>
                  <h3>{section.heading}</h3>
                  {section.body?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                  {section.steps ? (
                    <ol className="helpSteps">
                      {section.steps.map((step) => (
                        <li key={step.title}>
                          <b>{step.title}</b>
                          <span>{step.detail}</span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  {section.points ? (
                    <ul className="helpPoints">
                      {section.points.map((point) => (
                        <li key={point}>{point}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ))}
            </div>
          ) : (
            <div className="helpLexicon">
              <input
                type="search"
                className="helpSearch"
                placeholder={`Search ${termCount} terms — try "DSCR", "PUE", "occupancy"`}
                value={query}
                aria-label="Search the lexicon"
                onChange={(event) => setQuery(event.target.value)}
              />

              {results ? (
                results.length ? (
                  <>
                    <p className="helpCount">
                      {results.length} of {termCount} terms
                    </p>
                    <dl className="helpTerms">
                      {results.map((entry) => (
                        <Term key={`${entry.group}-${entry.term}`} {...entry} />
                      ))}
                    </dl>
                  </>
                ) : (
                  <p className="helpCount">
                    Nothing matches “{query}”. The lexicon covers the model's own inputs and
                    outputs, not general industry vocabulary.
                  </p>
                )
              ) : (
                LEXICON.map((group) => (
                  <section key={group.group}>
                    <h3>{group.group}</h3>
                    <dl className="helpTerms">
                      {group.entries.map((entry) => (
                        <Term key={entry.term} {...entry} />
                      ))}
                    </dl>
                  </section>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Runs the sign-in chain step by step and shows where it stops. A save that
 * cannot sync should never leave someone guessing which link broke.
 */
function ConnectionTab() {
  const [rows, setRows] = useState<Array<{ step: string; ok: boolean; detail: string }> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const run = () => {
    setBusy(true);
    void diagnose()
      .then(setRows)
      .finally(() => setBusy(false));
  };

  return (
    <div className="helpConnection">
      <p>
        Checks each link between this browser and your account: the build's Entra configuration,
        the signed-in session, the access token for the model API, and whether the API accepts it.
        Nothing is written — it only reads.
      </p>
      <button type="button" className="authButton" onClick={run} disabled={busy}>
        {busy ? 'Checking…' : 'Run the check'}
      </button>
      {rows ? (
        <dl className="helpTerms connectionRows">
          {rows.map((r) => (
            <Fragment key={r.step}>
              <dt className={r.ok ? 'ok' : 'bad'}>
                {r.ok ? '✓' : '✗'} {r.step}
              </dt>
              <dd>{r.detail}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function Term({
  term,
  unit,
  where,
  meaning,
}: {
  term: string;
  unit?: string;
  where: string;
  meaning: string;
}) {
  return (
    <>
      <dt>
        {term}
        {unit ? <em>{unit}</em> : null}
        <small>{where}</small>
      </dt>
      <dd>{meaning}</dd>
    </>
  );
}
