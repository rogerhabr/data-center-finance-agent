import type { ReactNode } from 'react';

/**
 * A note that asks for a decision, rather than one that reports a fact.
 *
 * The application is full of findings, and a finding is passive by design: it says
 * what is true and leaves the reader to act. That is right for most of them. But a
 * few findings have a *known remedy* the model can apply itself, and telling somebody
 * their structure does not close while making them go and work out the arithmetic to
 * fix it is leaving the job half done.
 *
 * So this is the shape for those: what is wrong, in numbers, and the two or three
 * things that can be done about it, each as a button that does it. The options are
 * deliberately not one — a breach can be resolved by changing the structure *or* by
 * changing the policy it is judged against, and which of those is right is the user's
 * call, not the model's. Offering only the first would be the model deciding.
 *
 * It disappears when the condition clears, because a prompt that survives its own
 * resolution teaches people to ignore prompts. Dismissal is separate and is the
 * user's: "I know, and I am leaving it" is a legitimate answer, and one the model
 * should not keep arguing with.
 */

export interface BalloonAction {
  label: string;
  /** One line on what taking it does, shown under the label. */
  detail?: string;
  onClick: () => void;
}

interface Props {
  /** How loudly to say it. `fail` for something that does not work at all. */
  tone: 'fail' | 'warn' | 'note';
  heading: string;
  children: ReactNode;
  actions: BalloonAction[];
  /** Present when the reader is allowed to say "I know". */
  onDismiss?: () => void;
}

export function ActionBalloon({ tone, heading, children, actions, onDismiss }: Props) {
  return (
    <aside className={`actionBalloon is-${tone}`} role="note" aria-label={heading}>
      <div className="balloonBody">
        <b>{heading}</b>
        <div className="balloonText">{children}</div>
      </div>
      <div className="balloonActions">
        {actions.map((action) => (
          <button key={action.label} type="button" onClick={action.onClick}>
            <span>{action.label}</span>
            {action.detail ? <small>{action.detail}</small> : null}
          </button>
        ))}
        {onDismiss ? (
          <button type="button" className="balloonDismiss" onClick={onDismiss}>
            {/* Not "OK" or a cross. It says what dismissing means, because the
                choice being made is a real one: keep the position as it is. */}
            <span>Leave it as it is</span>
            <small>the breach stays on the record</small>
          </button>
        ) : null}
      </div>
    </aside>
  );
}
