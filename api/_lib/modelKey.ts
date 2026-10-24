/**
 * The names the model key is stored under, and nothing else.
 *
 * Its own module, with no imports, because every serverless function needs it and the agent
 * route may load nothing at module scope that a working function does not — see
 * `api/agent/__tests__/loadGraph.test.ts`. A standalone file is loadable by all of them
 * without dragging anything behind it.
 *
 * ANTHROPIC_API_KEY stays first and remains the canonical name: it is what the deployment
 * is configured with, and a later name in this list only answers when it is absent. The
 * other two are the same key under names a host has no reason to withhold from a session,
 * and they are honoured in production as well as in the scripts so that a deployment
 * configured under either of them works rather than silently reporting no model.
 */
export const MODEL_KEY_ENV = ['ANTHROPIC_API_KEY', 'RODGE_ANTHROPIC_KEY', 'RODGE_API_KEY'] as const;

/** The first of those that is set, or undefined. Never a fallback to a fake key. */
export function modelKeyFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  for (const name of MODEL_KEY_ENV) {
    const value = env[name];
    if (value) return value;
  }
  return undefined;
}

/** What to tell somebody who has none of them set. */
export function noModelKeyMessage(what: string): string {
  return (
    `${what} needs the model key. None of ${MODEL_KEY_ENV.join(', ')} is set in this session.\n` +
    'A variable added to the environment reaches a new session rather than this one.'
  );
}
