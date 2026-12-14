/**
 * A real multi-turn run of the case chat against a deployment: twelve questions in a row in
 * one conversation, over the same client the browser uses, then a check that the server's
 * saved transcript matches what was seen.
 *
 * Usage (preview only; production refuses the test sign-in):
 *   CHAT_BASE=https://<preview-host>/api/agent \
 *   CHAT_TEST_KEY_FILE=/path/outside/the/repo/private.pem \
 *   [CHAT_COOKIE='_vercel_jwt=...'] \
 *   npx tsx scripts/chat-live-run.ts [out.json]
 *
 * Writes the full record as JSON and prints a summary table. Exits 1 if any turn did not
 * finish, came back empty, or the transcript disagrees.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { importPKCS8, SignJWT } from 'jose';
import { chatClient, type ChatStreamEvent } from '../src/chat/client.js';
import { defaultInputs } from '../src/engine/defaults.js';

const QUESTIONS = [
  'In two sentences, what is this case?',
  'What is the IT load and the facility power for this case?',
  'What PUE does the case assume, and where does that figure come from?',
  'What is the total capital cost, and what are its three largest parts?',
  'What is the levered IRR and the payback period?',
  'Which three inputs would move the IRR the most?',
  'Set the electricity price to 0.09 USD per kWh.',
  'What did that change do to the annual energy cost?',
  'Put the electricity price back to what it was before.',
  'Earlier you gave me the IRR. Is it the same again now?',
  'Run the checks on the case and tell me if anything fails.',
  'Summarise this conversation in three bullet points.',
];

type Row = {
  n: number;
  said: string;
  outcome: string;
  firstSentenceMs: number | null;
  totalMs: number;
  sentences: number;
  tools: string[];
  writes: Array<{ section: string; key: string; before: unknown; after: unknown; applied: boolean }>;
  reply: string;
  message?: string;
};

function get(obj: Record<string, unknown>, section: string, key: string): unknown {
  const s = obj[section];
  return s && typeof s === 'object' ? (s as Record<string, unknown>)[key] : undefined;
}

async function main() {
  const base = process.env.CHAT_BASE;
  const keyFile = process.env.CHAT_TEST_KEY_FILE;
  if (!base || !keyFile) throw new Error('Set CHAT_BASE and CHAT_TEST_KEY_FILE.');
  const privateKey = await importPKCS8(readFileSync(keyFile, 'utf8'), 'EdDSA');
  // A fresh 15-minute token per request: the server refuses anything that lives over an hour.
  const sign = async () => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setAudience('case-chat-test').setIssuedAt(now).setExpirationTime(now + 900).sign(privateKey);
  };
  const cookie = process.env.CHAT_COOKIE;
  const out = process.argv[2] ?? 'chat-live-run.json';

  const fetchWithCookie: typeof fetch = (input, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('Cookie', cookie);
    return fetch(input, { ...init, headers });
  };
  const client = chatClient({ token: async () => `test:${await sign()}`, fetch: fetchWithCookie, base });

  // The case the browser would send: a fresh default case, kept current with the chat's writes.
  const scenario = defaultInputs('dubai') as unknown as Record<string, unknown>;
  const conversationId = client.newId();
  const rows: Row[] = [];
  const started = Date.now();

  for (const [i, said] of QUESTIONS.entries()) {
    const t0 = Date.now();
    let first: number | null = null;
    const row: Row = { n: i + 1, said, outcome: '', firstSentenceMs: null, totalMs: 0, sentences: 0, tools: [], writes: [], reply: '' };
    const outcome = await client.ask({
      conversationId,
      said,
      scenario,
      onEvent: (e: ChatStreamEvent) => {
        if (e.type === 'sentence') {
          row.sentences += 1;
          if (first === null) first = Date.now() - t0;
        } else if (e.type === 'working') {
          row.tools.push(e.tool);
        } else if (e.type === 'write') {
          const current = get(scenario, e.section, e.key);
          const applied = JSON.stringify(current) === JSON.stringify(e.before);
          if (applied) (scenario[e.section] as Record<string, unknown>)[e.key] = e.after;
          row.writes.push({ section: e.section, key: e.key, before: e.before, after: e.after, applied });
        }
      },
    });
    row.totalMs = Date.now() - t0;
    row.firstSentenceMs = first;
    row.outcome = outcome.kind;
    if (outcome.kind === 'done' || outcome.kind === 'stopped') row.reply = outcome.reply;
    else row.message = outcome.message;
    rows.push(row);
    console.log(`${String(row.n).padStart(2)} ${row.outcome.padEnd(7)} first ${String(row.firstSentenceMs ?? '-').padStart(6)} ms  total ${String(row.totalMs).padStart(6)} ms  tools ${row.tools.length}  writes ${row.writes.length}`);
  }

  const transcript = await client.history(conversationId);
  const transcriptMatches =
    transcript.length === rows.length &&
    transcript.every((t, i) => t.said === rows[i].said && t.status === rows[i].outcome && t.reply === rows[i].reply);

  const failures = rows.filter((r) => r.outcome !== 'done' || !r.reply.trim());
  const record = {
    base: base.replace(/^https?:\/\/([^/]+).*/, '$1'),
    at: new Date(started).toISOString(),
    conversationId,
    totalMs: Date.now() - started,
    passed: failures.length === 0 && transcriptMatches,
    transcriptTurns: transcript.length,
    transcriptMatches,
    rows,
  };
  writeFileSync(out, JSON.stringify(record, null, 2));
  console.log(`\n${record.passed ? 'PASS' : 'FAIL'}: ${rows.length - failures.length}/${rows.length} done, transcript ${transcriptMatches ? 'matches' : 'DIFFERS'} (${transcript.length} turns). Record: ${out}`);
  process.exit(record.passed ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
