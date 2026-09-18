import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Keeps one broken stage from taking the whole page down.
 *
 * React unmounts the entire tree when a render throws, so before this existed a
 * single bad read in one stage left the user looking at an empty black page —
 * no message, no navigation, no way back to the case they had open, and nothing
 * to report but "it went blank". That is the worst failure mode the app has, and
 * it is the one that actually happened: a model restored from the account
 * predated the delivery section, and reading a key it did not carry blanked the
 * screen.
 *
 * The fault that caused it is fixed. This is here so the next one costs a panel
 * rather than the session.
 */

interface Props {
  /** The stage this wraps, for the message and the console line. */
  stage: string;
  /** Lets the boundary clear itself when the user navigates elsewhere. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** The key the current error belongs to, so a new stage starts clean. */
  errorKey: string | null;
}

export class StageBoundary extends Component<Props, State> {
  state: State = { error: null, errorKey: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Moving to another stage clears the error: the rest of the app is intact
    // and the user must not be trapped on the failure.
    if (state.error && state.errorKey && state.errorKey !== props.resetKey) {
      return { error: null, errorKey: null };
    }
    if (state.error && !state.errorKey) return { errorKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Deliberately loud. Whoever is looking at the screen cannot read a stack,
    // but whoever they send the console to can.
    console.error(`[${this.props.stage}] stage failed to render`, error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <section className="stageError" role="alert">
        <p className="eyebrow">THIS SECTION COULD NOT BE DRAWN</p>
        <h2>{this.props.stage} stopped on an error</h2>
        <p>
          The rest of the model is unaffected — the case is still loaded and every other section
          still works. Move to another section from the navigation above, or reload to start
          cleanly.
        </p>
        <pre>{error.message}</pre>
        <p className="stageErrorNote">
          If this keeps happening, the full detail is in the browser console and is worth sending
          on: it names the section and the exact line that failed.
        </p>
      </section>
    );
  }
}
