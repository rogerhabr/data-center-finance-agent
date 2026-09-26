import { emberSource } from './ember.js';
import { eiaSource } from './eia.js';
import { eurostatSource } from './eurostat.js';
import type { BenchmarkSource } from './types.js';

/**
 * Every source the deployment can pull from.
 *
 * Declared in one place so the status endpoint can report what is wired, what
 * is configured and what last succeeded, without a caller having to know which
 * body publishes which quantity.
 *
 * A source that needs a key and has not been given one is not an error: it is
 * reported as unconfigured, its metrics fall back to the bundled tables, and
 * every other source still runs. Nothing here is allowed to be load-bearing.
 */
export const SOURCES: BenchmarkSource[] = [emberSource, eiaSource, eurostatSource];

export const sourceById = (id: string): BenchmarkSource | undefined =>
  SOURCES.find((s) => s.id === id);

/** Which of a source's required environment variables are missing. */
export const missingConfig = (source: BenchmarkSource): string[] =>
  source.requires.filter((key) => !process.env[key]);

export const isConfigured = (source: BenchmarkSource): boolean =>
  missingConfig(source).length === 0;
