/**
 * Folds the dist-artifact build into one self-contained HTML fragment for
 * publishing as a Claude Artifact.
 *
 * The artifact host wraps the file in its own doctype/html/head/body skeleton,
 * so the output deliberately contains no document tags — just a title, the
 * stylesheet inline, the mount point, and the bundle inline.
 *
 * Usage: node scripts/inline-artifact.mjs [outFile]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(
  dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '..',
);
const distDir = join(root, 'dist-artifact');
const outFile = process.argv[2] ?? join(distDir, 'artifact.html');

const html = readFileSync(join(distDir, 'index.html'), 'utf8');

const scriptSrc = html.match(/<script[^>]+src="\.?\/?([^"]+\.js)"/)?.[1];
const styleHref = html.match(/<link[^>]+href="\.?\/?([^"]+\.css)"/)?.[1];
if (!scriptSrc) throw new Error('no module script found in dist-artifact/index.html');
if (!styleHref) throw new Error('no stylesheet found in dist-artifact/index.html');

const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? 'data-center-finance-agent';

/**
 * An inline script element ends at the first literal `</script`, and an inline
 * style element at the first `</style`, wherever they appear — including inside
 * a string literal. Neutralise both, plus `<!--`, which would open a comment.
 */
function neutralise(source, tag) {
  const escaped = source.split(`</${tag}`).join(`<\\/${tag}`).split('<!--').join('<\\!--');
  if (escaped !== source) console.log(`  escaped ${tag}-breaking sequences`);
  return escaped;
}

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const REPLACEMENT = 0xfffd;

/**
 * True for characters that are legal inside the bundle but read as corruption on
 * the wire: U+FFFD, and C0 control characters other than tab, newline and
 * carriage return.
 */
function isInvisible(codePoint) {
  if (codePoint === REPLACEMENT) return true;
  if (codePoint >= SPACE) return false;
  return codePoint !== TAB && codePoint !== LF && codePoint !== CR;
}

/**
 * The artifact deploy endpoint rejects a payload containing a literal U+FFFD,
 * reading it as evidence the content was mis-decoded. This bundle legitimately
 * contains a few: Node's string_decoder shim returns one for invalid input, and
 * ExcelJS builds its XML character-class strings from it. JSZip likewise carries
 * raw C0 control bytes in its ZIP signature constants.
 *
 * Every one of them sits inside a string or template literal, where a \uXXXX
 * escape parses to exactly the same character — so this changes the bytes on the
 * wire without changing a single runtime value. Only BMP escapes are emitted,
 * which are also valid inside a regex character class in both unicode and
 * non-unicode mode. Astral characters are left alone rather than split into a
 * surrogate pair, which would not be equivalent in a unicode-mode class.
 *
 * Deliberately written as a code-point scan rather than a regex literal: the
 * character class would otherwise put raw control characters into this file,
 * where they are invisible to a reviewer and easily mangled by any tool that
 * touches the line.
 */
function escapeInvisible(source) {
  const out = [];
  let count = 0;
  for (const ch of source) {
    const cp = ch.codePointAt(0);
    if (isInvisible(cp)) {
      count += 1;
      out.push(`\\u${cp.toString(16).padStart(4, '0').toUpperCase()}`);
    } else {
      out.push(ch);
    }
  }
  console.log(`  escaped ${count} replacement/control characters as \\uXXXX`);
  return out.join('');
}

const css = neutralise(readFileSync(join(distDir, styleHref), 'utf8'), 'style');
const js = escapeInvisible(neutralise(readFileSync(join(distDir, scriptSrc), 'utf8'), 'script'));

// Escaping must not have broken the syntax. Check before writing, not after.
const checkFile = join(distDir, '.syntax-check.mjs');
writeFileSync(checkFile, js, 'utf8');
const check = spawnSync(process.execPath, ['--check', checkFile], { encoding: 'utf8' });
rmSync(checkFile, { force: true });
if (check.status !== 0) throw new Error(`escaped bundle no longer parses:\n${check.stderr}`);
console.log('  node --check: escaped bundle parses');

for (const ch of js) {
  if (isInvisible(ch.codePointAt(0))) throw new Error('invisible character survived escaping');
}

const out = `<title>${title}</title>
<style>
${css}
</style>
<div id="root"></div>
<noscript>
  <p style="padding:2rem;font-family:system-ui;color:#eef5f8;background:#07111d">
    This model runs entirely in the browser and needs JavaScript enabled.
  </p>
</noscript>
<script type="module">
${js}
</script>
`;

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, out, 'utf8');

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`  css ${kb(css.length)} + js ${kb(js.length)} -> ${outFile} (${kb(statSync(outFile).size)})`);
