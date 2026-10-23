import { useEffect, useState } from 'react';
import {
  inviteToModel,
  listShares,
  revokeShare,
  since,
  type ShareState,
} from '../collab.js';

interface Props {
  modelId: string;
  /** Refreshes attribution after the collaborator list changes. */
  onChanged?: () => void;
}

/**
 * Who can open this model besides its owner.
 *
 * Inviting is a grant, not an email: the address is recorded and the model
 * appears for that person the next time they open the app. Nothing is sent, so
 * nothing can be missed in an inbox, and the list here is the whole truth about
 * who has access.
 */
export function SharePanel({ modelId, onChanged }: Props) {
  const [state, setState] = useState<ShareState | null>(null);
  const [email, setEmail] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    void listShares(modelId).then((r) => {
      if (r.ok) setState(r.data ?? null);
      else setNote(r.error ?? 'Could not read the sharing list.');
    });
  };

  useEffect(load, [modelId]);

  const invite = () => {
    const address = email.trim();
    if (!address) return;
    setBusy(true);
    void inviteToModel(modelId, address)
      .then((r) => {
        setNote(
          r.ok
            ? `${address} can now open this model. It appears for them next time they sign in.`
            : (r.error ?? 'Could not share the model.'),
        );
        if (r.ok) setEmail('');
        load();
        onChanged?.();
      })
      .finally(() => setBusy(false));
  };

  const revoke = (address: string) => {
    setBusy(true);
    void revokeShare(modelId, address)
      .then((r) => {
        setNote(r.ok ? `${address} no longer has access.` : (r.error ?? 'Could not revoke access.'));
        load();
        onChanged?.();
      })
      .finally(() => setBusy(false));
  };

  if (!state) return null;
  const isOwner = state.role === 'owner';

  return (
    <section className="sharePanel">
      <h2>Collaborators</h2>
      <p className="shareIntro">
        {isOwner
          ? 'Anyone you add can open this model and change it. Every edit is attributed on the field it touched.'
          : `Shared with you by ${state.ownerEmail}. You can change this model; your edits are attributed to you.`}
      </p>

      {/*
        Three states, not two. An empty list and a withheld one look identical
        in the data and must not read identically on the page: telling a
        collaborator that a model they are demonstrably on is "not shared with
        anyone" is a false statement, and the one place it would be made is the
        page about who it is shared with.
      */}
      {!state.sharesVisible ? (
        <p className="shareEmpty">
          Who else this model is shared with is only visible to its owner.
        </p>
      ) : state.shares.length ? (
        <ul className="shareList">
          {state.shares.map((s) => (
            <li key={s.email}>
              <span>
                <b>{s.email}</b>
                <small>
                  added by {s.invitedBy} · {since(s.invitedAt)}
                </small>
              </span>
              {isOwner ? (
                <button type="button" disabled={busy} onClick={() => revoke(s.email)}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="shareEmpty">Not shared with anyone yet.</p>
      )}

      {isOwner ? (
        <div className="shareInvite">
          <input
            type="email"
            value={email}
            placeholder="colleague@gulfdatahubfzco.ae"
            aria-label="Email address to invite"
            onChange={(event) => setEmail(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') invite();
            }}
          />
          <button type="button" className="actionPrimary" disabled={busy} onClick={invite}>
            {busy ? 'Working…' : 'Give access'}
          </button>
        </div>
      ) : null}

      {note ? <p className="shareNote">{note}</p> : null}
    </section>
  );
}
