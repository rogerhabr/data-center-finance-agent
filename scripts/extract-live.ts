/**
 * Read one provided document with the live model, and print what the gate let through.
 *
 *   ANTHROPIC_API_KEY=… npx tsx scripts/extract-live.ts <document-id> <path-to-file>
 *   e.g.                npx tsx scripts/extract-live.ts utility-tariff docs/corpus/dewa-tariff-2026.pdf
 *
 * The same `extract` the route runs, against the same `anthropicCall`, so what this prints
 * is what the checklist would show — each finding with its value, the document's own unit,
 * the verbatim quote and the page, and each refusal with its reason. Nothing is written to
 * any case: the point of the run is to check a quote against the page by hand.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { anthropicCall } from '../api/_lib/agent/anthropic.js';
import { extract } from '../api/_lib/agent/extract.js';
import { DOCUMENTS } from '../src/agent/documents.js';
import { fieldsFor } from '../src/agent/fieldHints.js';

const [documentId, file] = process.argv.slice(2);
const kind = DOCUMENTS.find((d) => d.id === documentId);
if (!kind || !file) {
  console.error(`usage: extract-live.ts <document-id> <file>\n  document ids: ${DOCUMENTS.map((d) => d.id).join(', ')}`);
  process.exit(2);
}
// Two names for one variable, and the second exists for a measured reason: a cloud session
// the user started after saving ANTHROPIC_API_KEY on its environment still printed a count
// of 0 for it (docs/corpus-samples/live-run-status.md). Claude Code reads that exact name
// as "bill this session to the key instead of the subscription", so the host may withhold
// it at launch. A key saved under RODGE_ANTHROPIC_KEY is not special to anything but these
// scripts; a deployment still sets ANTHROPIC_API_KEY, and the routes read only that.
const key = process.env.ANTHROPIC_API_KEY || process.env.RODGE_ANTHROPIC_KEY || process.env.RODGE_API_KEY;
if (!key) {
  console.error('None of ANTHROPIC_API_KEY, RODGE_ANTHROPIC_KEY or RODGE_API_KEY is set in this session. Variables added to the environment reach a new session.');
  process.exit(2);
}

const bytes = readFileSync(file);
const mediaType = /\.pdf$/i.test(file) ? 'application/pdf' : /\.png$/i.test(file) ? 'image/png' : /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'text/plain';
const started = Date.now();
const result = await extract(
  { call: anthropicCall(key) },
  { document: { name: basename(file), mediaType, base64: bytes.toString('base64') }, fields: fieldsFor(kind.id) },
);
const seconds = ((Date.now() - started) / 1000).toFixed(1);

console.log(`\n${kind.name} — ${basename(file)} (${(bytes.length / 1024).toFixed(0)} KB, ${mediaType}) read in ${seconds} s\n`);
if (result.kind === 'unclear') {
  console.log(`UNCLEAR: ${result.why}`);
  process.exit(1);
}
let found = 0;
for (const f of result.findings) {
  if (f.found) {
    found += 1;
    console.log(`FOUND     ${f.path}`);
    console.log(`          value ${f.value} ${f.unit ?? ''}  page ${f.page ?? '-'}`);
    console.log(`          "${f.quote}"`);
  } else {
    console.log(`not found ${f.path}${f.refused ? `  (refused: ${f.refused})` : ''}`);
  }
}
console.log(`\n${found} of ${result.findings.length} fields found. Check each quote against the page before applying.`);
