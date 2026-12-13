/*
 * The rebuilt Rodge, against the real model, from the command line.
 *
 *   RODGE_ANTHROPIC_KEY=... npm run rodge:chat
 *   RODGE_ANTHROPIC_KEY=... npm run rodge:chat -- "what's the DSCR" "why is that so low" "set gearing to 55%"
 *
 * Runs a conversation turn by turn through the same chatTurn the route serves, with the
 * transcript carried between turns as the browser carries it, and prints each sentence as
 * it is released with the time it took to arrive. The number that matters for "fluid" is
 * the first-sentence time: how long a person waits before Rodge starts talking.
 *
 * Like rodge-live, it is an instrument, not a test, and it refuses to run without a key:
 * a faked live run would report a conversation that never happened.
 */
import { modelKeyFromEnv, noModelKeyMessage } from '../api/_lib/modelKey.js';
import { chatTurn, type ChatTurn } from '../api/_lib/agent/rodgeChat.js';
import { anthropicChat } from '../api/_lib/agent/rodgeModel.js';
import { defaultInputs } from '../src/engine/defaults.js';

const key = modelKeyFromEnv();
if (!key) {
  console.error(noModelKeyMessage('rodge:chat'));
  process.exit(2);
}

const lines = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "what's the minimum DSCR",
      'why is that so low',
      'set the debt tenor to 18 years',
      'did that fix it',
      'what does that do to the equity return',
    ];

const model = anthropicChat(key);
let scenario = defaultInputs('dubai');
let told: string[] = [];
const transcript: ChatTurn[] = [];

for (const said of lines) {
  console.log(`\nYOU   ${said}`);
  const start = performance.now();
  let first: number | null = null;
  const spoken: string[] = [];
  for await (const event of chatTurn(model, { said, scenario, transcript, told })) {
    const ms = Math.round(performance.now() - start);
    if (event.type === 'sentence') {
      first ??= ms;
      spoken.push(event.text);
      console.log(`RODGE ${event.text}   (+${ms} ms)`);
    } else if (event.type === 'write') {
      console.log(`      wrote ${event.section}.${event.key}: ${String(event.before)} -> ${String(event.after)}`);
    } else if (event.type === 'working') {
      console.log(`      reading: ${event.tool}   (+${ms} ms)`);
    } else if (event.type === 'error') {
      console.log(`      ERROR ${event.message}`);
    } else if (event.type === 'done') {
      scenario = event.scenario;
      told = event.told;
    }
  }
  console.log(`      first sentence after ${first ?? '-'} ms, whole turn ${Math.round(performance.now() - start)} ms`);
  transcript.push({ role: 'person', text: said }, { role: 'rodge', text: spoken.join(' ') });
}
