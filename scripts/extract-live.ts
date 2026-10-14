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
const key = process.env.ANTHROPIC_API_KEY;
if (!key) {
  console.error('ANTHROPIC_API_KEY is not set in this session. Secrets added to the environment reach a new session.');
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
