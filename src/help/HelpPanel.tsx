import { useEffect, useMemo, useState } from 'react';
import { GUIDE } from './guide';
import { LEXICON, LEXICON_ENTRIES } from './lexicon';

interface Props {
  onClose: () => void;
}

type Tab = 'guide' | 'lexicon';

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
            <h2>{tab === 'guide' ? 'How to use the model' : 'Lexicon'}</h2>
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
            <button type="button" className="helpClose" onClick={onClose} aria-label="Close help">
              ✕
            </button>
          </div>
        </header>

        <div className="helpBody">
          {tab === 'guide' ? (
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
