import { useEffect, useState } from 'react';
import { listCorpus, openCorpusModel, type CorpusModel, type CorpusVersion } from '../corpus.js';
import { since } from '../collab.js';

/**
 * Every model in the tenant, for whoever may read the corpus.
 *
 * It renders only when the server has said the caller is an admin, and it opens
 * nothing the server would not have opened anyway — every request behind it is
 * re-checked against the token, and answers 404 to anybody else.
 *
 * **What opening one does, and does not do.** A model opened from here is a
 * detached copy: the case is loaded into the workspace and the connection to
 * the original is dropped, so saving creates the reader's own model rather than
 * writing over somebody else's. That is deliberate and it is stated on screen.
 * The alternative — opening it live and trusting nobody presses Save — puts one
 * keystroke between reading a colleague's work and overwriting it.
 */

interface Props {
  /** Loads a case into the workspace as the reader's own detached copy. */
  onOpen: (version: CorpusVersion) => void;
}

export function CorpusBrowser({ onOpen }: Props) {
  const [models, setModels] = useState<CorpusModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let live = true;
    void listCorpus().then((r) => {
      if (!live) return;
      setModels(r.models);
      setError(r.error);
    });
    return () => {
      live = false;
    };
  }, []);

  if (models === null) return null;
  if (models.length === 0 && !error) return null;

  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? models.filter(
        (m) =>
          m.name.toLowerCase().includes(needle) ||
          m.ownerEmail.toLowerCase().includes(needle) ||
          m.ownerName.toLowerCase().includes(needle),
      )
    : models;

  const people = new Set(models.map((m) => m.ownerEmail)).size;

  const open = async (m: CorpusModel) => {
    setBusy(m.modelId);
    setError(null);
    const result = await openCorpusModel(m.modelId);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onOpen(result.version);
  };

  return (
    <section className="corpusBrowser">
      <header>
        <div>
          <span>EVERY MODEL IN THE TENANT</span>
          <b>
            {models.length} {models.length === 1 ? 'model' : 'models'} · {people}{' '}
            {people === 1 ? 'person' : 'people'}
          </b>
        </div>
        <input
          type="search"
          value={filter}
          placeholder="Filter by model or person"
          aria-label="Filter the corpus"
          onChange={(e) => setFilter(e.target.value)}
        />
      </header>

      {error ? <p className="corpusError">{error}</p> : null}

      <p className="corpusNote">
        Opening one loads it as your own copy. Saving creates a new model under your name; the
        original is not touched.
      </p>

      {shown.length === 0 ? (
        <p className="corpusEmpty">Nothing matches “{filter}”.</p>
      ) : (
        <ul className="corpusList">
          {shown.map((m) => (
            <li key={m.modelId}>
              <span className="corpusName">
                <b>{m.name || 'Untitled'}</b>
                <small>
                  {m.ownerName || m.ownerEmail} · {m.versions}{' '}
                  {m.versions === 1 ? 'save' : 'saves'} · {since(m.lastSaved)}
                </small>
              </span>
              <button
                type="button"
                className="outlineButton"
                disabled={busy !== null}
                onClick={() => void open(m)}
              >
                {busy === m.modelId ? 'Opening…' : 'Open a copy'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
