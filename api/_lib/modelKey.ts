/**
 * The names the model key is stored under, and nothing else.
 *
 * Its own module, with no imports, because every serverless function needs it and the agent
 * route may load nothing at module scope that a working function does not — see
 * `api/agent/__tests__/loadGraph.test.ts`. A standalone file is loadable by all of them
 * without dragging anything behind it.
 *
 * ANTHROPIC_API_KEY stays first and remains the canonical name: it is what the deployment
 * is configured with. MODEL_API_KEY is the same key under a name a host has no reason to
 * withhold from a cloud session (see scripts/extract-live.ts); it only answers when the
 * first is absent.
 */
export const MODEL_KEY_ENV = ['ANTHROPIC_API_KEY', 'MODEL_API_KEY'] as const;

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
