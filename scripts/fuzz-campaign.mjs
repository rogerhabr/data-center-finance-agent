/**
 * Accumulate a long campaign out of blocks that each fit in a session.
 *
 * A 3.2M sizing campaign is about twenty-seven hours: sizing costs four runs of the
 * bisection per case and each of those is sixteen runs of the model. A single
 * invocation that long is all-or-nothing in an ephemeral container — it reports nothing
 * if it dies at hour twenty-six — so the campaign runs as blocks of contiguous seeds and
 * this merges each finished block into a running total that can be committed as it goes.
 *
 *   npm run fuzz:sizing -- --n 400000 --offset 1        run one block
 *   node scripts/fuzz-campaign.mjs docs/sdlc/fuzz-sizing-campaign.json    merge it in
 *
 * The merge is the only place the campaign's arithmetic happens, so the totals are code
 * rather than something added up by hand in a commit message.
 *
 * What it refuses, because each would silently produce a meaningless total:
 *
 *   - a block from a different generator. A seed identifies a case only against a fixed
 *     generator, so blocks from v4 and v5 are two populations and a merged bound over
 *     them describes neither.
 *   - a block whose engine differs from the campaign's, where the engine is a content hash
 *     of `src/engine/**` and the fuzz worker that the block recorded when it ran. Work
 *     elsewhere in the repository — a stylesheet, a component, a doc, the record itself —
 *     is fine and expected over a campaign that takes days, because none of it can change
 *     what a case yields. An edit to the engine is refused whether it was committed or not.
 *   - the same block twice. Re-merging one block would inflate the denominator with
 *     cases that were only run once, which is the most flattering possible error.
 *   - a mutation run, which is measuring the harness rather than the engine.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const TARGET_RATE = 1e-6;

const [, , campaignPath, blockPathArg] = process.argv;
if (!campaignPath) {
  console.error('usage: node scripts/fuzz-campaign.mjs <campaign.json> [block.json]');
  process.exit(2);
}
const blockPath = blockPathArg ?? 'docs/sdlc/fuzz-sizing-latest.json';

const block = JSON.parse(readFileSync(blockPath, 'utf8'));
if (block.mutate) {
  console.error('refusing: that block is a mutation run, which measures the harness, not the engine');
  process.exit(1);
}

/**
 * What was measured, as the block itself recorded it.
 *
 * This used to be computed here as `git log -1 -- src scripts`: the last commit touching
 * either directory. That was wrong twice over, in the same two ways the checkpoint guard
 * was — see the note on `engineFingerprint` in scripts/fuzz.mjs. It invalidated a campaign
 * for a stylesheet or a doc commit, which cannot change what a case yields; and it read
 * only git history, so an uncommitted engine edit was invisible to the very check meant to
 * catch it.
 *
 * The block now carries a content hash of `src/engine/**` and the worker, taken when the
 * block ran. Reading it from the block rather than recomputing it here is the point: the
 * question is what that block measured, and only the block can answer it. Recomputing at
 * merge time asked what the checkout looks like now, which is a different question and one
 * whose answer drifts.
 */
const blockEngine = block.engine ?? null;

const empty = {
  mode: block.mode ?? 'engine',
  generator: block.generator,
  engine: blockEngine,
  engineCommit: block.commit ?? null,
  blocks: [],
  ran: 0,
  skipped: 0,
  scored: 0,
  failing: 0,
  seconds: 0,
  byInvariant: {},
};

const campaign = existsSync(campaignPath)
  ? JSON.parse(readFileSync(campaignPath, 'utf8'))
  : empty;

const refuse = (why) => {
  console.error(`refusing: ${why}`);
  process.exit(1);
};

if (campaign.blocks.length > 0) {
  if (campaign.generator !== block.generator) {
    refuse(`block is generator ${block.generator}, campaign is ${campaign.generator}`);
  }
  if (campaign.mode !== (block.mode ?? 'engine')) {
    refuse(`block is mode ${block.mode}, campaign is ${campaign.mode}`);
  }
  if (blockEngine && campaign.engine && blockEngine !== campaign.engine) {
    /*
     * A mid-campaign engine change is refused unless the caller has measured the two to be
     * equivalent and says so, with the evidence.
     *
     * It happened on the first campaign: four commits landed during a four-hour block, two
     * of them under src/engine. The workers had already loaded their modules, so the block
     * measured the older code — and the same 4,000 seeds produced identical scored, skipped
     * and failing counts on both, which is what makes the change inert rather than merely
     * plausible. Waving that through silently would have been the flattering choice; so
     * would restarting the campaign because two unrelated files moved. The exception is
     * allowed and recorded, with what was measured to justify it.
     */
    const claim = process.argv.indexOf('--equivalent');
    const evidence = claim >= 0 ? process.argv[claim + 1] : null;
    if (!evidence) {
      refuse(
        `the engine changed mid-campaign: campaign measured ${campaign.engine}, ` +
          `this block measured ${blockEngine}. Pass --equivalent "<what you measured>" ` +
          'if the two have been shown to produce the same result, and the claim is recorded.',
      );
    }
    campaign.equivalences = [
      ...(campaign.equivalences ?? []),
      { from: campaign.engine, to: blockEngine, evidence },
    ];
  }
}

const from = block.offset;
const to = block.offset + block.ran - 1;
if (campaign.blocks.some((b) => b.from === from)) {
  refuse(`seeds from ${from} are already in the campaign — merging a block twice inflates the denominator`);
}
const overlap = campaign.blocks.find((b) => from <= b.to && to >= b.from);
if (overlap) refuse(`seeds ${from}..${to} overlap the block ${overlap.from}..${overlap.to}`);

campaign.blocks.push({
  from,
  to,
  scored: block.scored,
  failing: block.failing,
  seconds: block.seconds,
  // The commit this block's workers loaded their modules from, so a campaign spanning a
  // change can say which block measured which code.
  commit: block.commit ?? null,
});
campaign.blocks.sort((a, b) => a.from - b.from);
campaign.ran += block.ran;
campaign.skipped += block.skipped;
campaign.scored += block.scored;
campaign.failing += block.failing;
campaign.seconds += block.seconds;
campaign.generator = block.generator;
campaign.mode = block.mode ?? 'engine';
campaign.engine = blockEngine ?? campaign.engine;
campaign.engineCommit = block.commit ?? campaign.engineCommit;
for (const [id, entry] of Object.entries(block.byInvariant ?? {})) {
  const held = campaign.byInvariant[id];
  campaign.byInvariant[id] = held
    ? { cases: held.cases + entry.cases, example: held.example }
    : { ...entry };
}

/**
 * The bound over the whole campaign, recomputed rather than combined.
 *
 * Bounds do not average. Zero failures in the sum of the blocks is the rule of three on
 * that sum, which is the only statement the campaign supports; with failures it is the
 * same one-sided normal approximation the single-run path uses.
 */
campaign.rate = campaign.scored > 0 ? campaign.failing / campaign.scored : 0;
campaign.bound95 =
  campaign.scored === 0
    ? null
    : campaign.failing === 0
      ? 3 / campaign.scored
      : campaign.rate + 1.645 * Math.sqrt((campaign.rate * (1 - campaign.rate)) / campaign.scored);
campaign.supports = campaign.bound95 > 0 ? Math.floor(1 / campaign.bound95) : null;
campaign.at = new Date().toISOString();

/** Are the blocks one unbroken stretch of seeds, or is there a hole? */
const gaps = [];
for (let i = 1; i < campaign.blocks.length; i += 1) {
  const previous = campaign.blocks[i - 1];
  const next = campaign.blocks[i];
  if (next.from !== previous.to + 1) gaps.push(`${previous.to + 1}..${next.from - 1}`);
}
campaign.contiguous = gaps.length === 0;
campaign.gaps = gaps;

writeFileSync(campaignPath, `${JSON.stringify(campaign, null, 2)}\n`);

const pct = (n) => `${(n * 100).toFixed(6)}%`;
console.log(`\nmerged seeds ${from.toLocaleString()}..${to.toLocaleString()}\n`);
console.log(`  blocks     ${campaign.blocks.length}${campaign.contiguous ? ' contiguous' : ` WITH GAPS: ${gaps.join(', ')}`}`);
console.log(`  ran        ${campaign.ran.toLocaleString()} in ${(campaign.seconds / 3600).toFixed(2)}h`);
console.log(`  skipped    ${campaign.skipped.toLocaleString()} the product refuses`);
console.log(`  scored     ${campaign.scored.toLocaleString()}`);
console.log(`  failing    ${campaign.failing.toLocaleString()}`);
console.log(`  bound      < ${campaign.bound95.toExponential(3)} at 95% (${campaign.failing === 0 ? 'rule of three' : 'normal approximation'} on ${campaign.scored.toLocaleString()} scored)`);
console.log(`  supports   1 in ${campaign.supports.toLocaleString()}`);
if (campaign.equivalences?.length) {
  console.log(`  spans ${campaign.equivalences.length} engine change(s), each recorded as measured-equivalent:`);
  for (const e of campaign.equivalences) {
    console.log(`    ${(e.from ?? '?').slice(0, 7)} -> ${(e.to ?? '?').slice(0, 7)}: ${e.evidence}`);
  }
}
console.log(`  accuracy   ${pct(1 - campaign.rate)} observed, >= ${pct(1 - Math.min(1, campaign.bound95))} at 95%`);
console.log(
  `\n${
    campaign.bound95 < TARGET_RATE
      ? `PASS — below ${TARGET_RATE.toExponential(0)} at 95% on ${campaign.scored.toLocaleString()} scored cases.`
      : `IN PROGRESS — bounds the rate at 1 in ${campaign.supports.toLocaleString()}; the target needs about ${Math.ceil(3 / TARGET_RATE).toLocaleString()} scored.`
  }\n`,
);
