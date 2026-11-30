import { readFileSync } from 'node:fs';

/*
 * How many colours does this interface actually have?
 *
 * The answer was 125: twenty named tokens, and a hundred and five more written as literals
 * at their call sites. That is the same defect as a number with no name, at scale — there
 * is no way to change a shade everywhere it is used, nothing to stop a hundred and sixth
 * appearing a hair away from one that exists, and no single place that says what the
 * palette is. It is also the honest answer to why the interface looked incoherent: not
 * that the tokens were wrong, but that most of the colour on screen was not coming from
 * them.
 *
 * This counts the literals, and separately counts the ones that are byte-for-byte a token
 * that already exists — those are free to fix and change nothing on screen. The total is
 * gated so it can only fall, the way `audit:provenance` gates its estimate count. Falling
 * is the point; the number is not expected to reach zero, because a one-off tint inside a
 * single component is sometimes the right answer.
 */

const CSS = 'src/styles.css';
const css = readFileSync(CSS, 'utf8');

/*
 * The gate: the count as measured today, not a round number near it.
 *
 * 190 was the first value here and it failed at 191, which is the right behaviour from
 * the wrong number — a ceiling chosen for being tidy is a target, and this is a
 * measurement. Lower it whenever the count falls. It must never be raised: a new literal
 * is always either a token that exists or a token that should.
 *
 * 191 to 188 when comments stopped being counted. Nothing on screen changed; three of the
 * figures this gate was holding the line on were prose explaining a colour, not a colour.
 *
 * 188 to 124 by collapsing every literal within 10 in RGB distance of a token that already
 * existed — 64 uses across 33 distinct literals, each one a shade nobody could pick out of
 * a line-up against the token it was sitting next to. Done in two bands and measured in a
 * browser after each, because collapsing a literal into a token changes contrast by however
 * far apart they were: the first band at 6.5 was clean, and the second at 10 immediately
 * failed 7 elements, which is how --rail-dim was found to be below AA on three of the four
 * surfaces it is used over. The remaining 66 distinct literals are further than 10 from
 * anything named, so each is a real decision about whether it should become a token or go.
 *
 * 123 to 122: `.loginNote`'s #607487 became var(--muted-2). Not a tidying — the literal was
 * 3.93:1 on the login panel, under the 4.5:1 WCAG AA asks of body text, and the token is
 * 5.84:1 on the same background. It had never been measured because the landing audit's
 * colour parsers were arriving double-escaped; see the note at the top of audit-landing.mjs.
 * The ceiling follows the count down, or the point of it is given away.
 */
const CEILING = 122;

const rootStart = css.indexOf(':root {');
const rootEnd = css.indexOf('\n}', rootStart);
const root = css.slice(rootStart, rootEnd);

/**
 * Comments are stripped before anything is counted.
 *
 * They were not, and the count was wrong because of it. A hex written in a comment — "this
 * was #445d73 at 2.76:1", "measured against #07111d and #091522" — is not a colour on
 * screen, it is the record of why the colour next to it is what it is. Counting them meant
 * the gate punished exactly the thing it is supposed to encourage: explaining a colour
 * choice by naming the surface it was measured against made the number go up.
 *
 * It was found by hitting it. Three comments recording the contrast measurements behind a
 * token swap took the count from 191 to 193 while removing colour from the stylesheet.
 *
 * The token block is read before this, from `root` above, because the values there are
 * real declarations; only `body` is stripped.
 */
const body = css.slice(rootEnd).replace(/\/\*[\s\S]*?\*\//g, '');

/** Every token and its value, so a literal can be matched against them. */
const tokens = new Map();
for (const [, name, value] of root.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) {
  tokens.set(value.trim().toLowerCase(), name);
}

const literals = [...body.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase());

const counts = new Map();
for (const hex of literals) counts.set(hex, (counts.get(hex) ?? 0) + 1);

/** Literals that are exactly a token's value. Replacing these is free. */
const duplicates = [...counts.entries()]
  .filter(([hex]) => tokens.has(hex))
  .sort((a, b) => b[1] - a[1]);

const duplicateUses = duplicates.reduce((n, [, uses]) => n + uses, 0);

console.log('\nPALETTE\n');
console.log(`  named tokens                 ${tokens.size}`);
console.log(`  literal colours              ${literals.length} uses, ${counts.size} distinct`);
console.log(`  of those, exact token copies ${duplicateUses} uses, ${duplicates.length} distinct`);

if (duplicates.length) {
  console.log('\n  free to replace — these are a token written out by hand:\n');
  for (const [hex, uses] of duplicates.slice(0, 12)) {
    console.log(`    ${hex}  ×${String(uses).padStart(3)}  is var(${tokens.get(hex)})`);
  }
  if (duplicates.length > 12) console.log(`    …and ${duplicates.length - 12} more`);
}

console.log('');

if (literals.length > CEILING) {
  console.log(
    `audit:palette failed — ${literals.length} literal colours, above the ceiling of ${CEILING}.\n` +
      'The ceiling only moves down. A new literal that duplicates a token is never the answer.',
  );
  process.exit(1);
}

if (duplicateUses > 0) {
  console.log(
    `audit:palette failed — ${duplicateUses} literal(s) are an existing token written out by hand.\n` +
      'These change nothing on screen when replaced, so there is no reason to keep them.',
  );
  process.exit(1);
}

console.log(
  `audit:palette passed — ${literals.length} literal colours against a ceiling of ${CEILING}, ` +
    'and none of them duplicates a token. The count is the number to drive down.',
);
