#!/usr/bin/env bash
#
# Drive the whole sizing campaign, block after block.
#
# A RELEASE GATE, NOT A BACKGROUND ACTIVITY. Run this once, on a frozen engine, to
# record the bound a long run supports — then stop. It is keyed to a content hash of
# src/engine plus the fuzz worker, so any engine change makes its chunks a different
# population and resets it, and GENERATOR_VERSION does the same separately. Leaving it
# running between changes produced three runs closed at 86,000, 8,000 and zero scored
# cases: three populations, none of them supporting the claim the campaign is for.
#
# For every push, the `fuzz` job in CI runs the 2k detection sweep and the mutation check.
# That is where regressions get caught. This was for the one sentence a release needs, and
# it is retired — see the guard below.
#
# The campaign is about fifty-four hours of measurement and the container it runs in is
# reclaimed every twenty to forty minutes. Nothing inside the container survives that, so
# this is written to be started again from nothing, as often as necessary, and to pick up
# exactly where the last attempt stopped. It is safe to run at any time: if a campaign is
# already running it says so and exits.
#
#   nohup ./scripts/campaign-run.sh >> <log> 2>&1 &
#
# Durability has three layers, because each one alone has a hole:
#
#   - chunks, every few minutes, into the checkpoint file. Survives a killed run.
#   - the checkpoint committed and pushed while the block is still in flight, every
#     COMMIT_EVERY seconds. Survives the container, and the session: a fresh clone can
#     resume. This used to happen only when a whole block merged, which measured out at
#     about twelve hours against a container reclaimed every twenty to forty minutes — so
#     the layer meant to outlive the container never once fired, and the only reason
#     progress survived at all was the disk happening to persist. Twenty-two thousand
#     scored cases sat uncommitted when it did not.
#   - the recurring Routine that starts this script again. NOTE: this layer does not work.
#     A self-bound Routine queues a notification; it does not wake an idle session. Seventy
#     nine hourly firings produced zero chunks. Restarting still needs a live session, so
#     do not read the loop below as unattended.
#
# It stops rather than continuing on anything that is not an interruption. A block that
# ends with a violated invariant, a refused checkpoint, or a chunk that fails every
# attempt is a finding, and the right response to a finding is to read it.
set -u

cd "$(dirname "$0")/.." || exit 1

# ---------------------------------------------------------------- RETIRED, 2026-10-22
#
# This drives the multi-million-case campaign, and the campaign is retired. It never
# reached its target: every run ever recorded bounds the rate near 1 in 30,000, and three
# separate campaigns were closed at 86,000, 8,000 and zero scored cases — three
# populations, none supporting the claim it existed for.
#
# What settled it was a measurement rather than a budget argument. Across six deliberate
# engine defects, every one the invariants catch fails 82% to 100% of scored cases, so
# detection saturates within the first fifty; and the engine suite caught 6 of those 6
# while the invariants caught 4. Fifty-four hours of measurement buys a bound, not a
# catch. See docs/sdlc/05-deploy.md.
#
# The machinery is kept rather than deleted, because it is sound and a release that
# genuinely needs a stated bound on a frozen engine would want it. It refuses to start by
# default so that nobody spends two days of cores rediscovering the above. If that is
# really what you want, set the override and read the doc first.
if [ "${CAMPAIGN_RETIRED_OVERRIDE:-0}" != "1" ]; then
  echo "The fuzz campaign is retired — see docs/sdlc/05-deploy.md for the measurement that retired it."
  echo "For regression detection use: npm run fuzz   (2,000 cases, ~20 s)"
  echo "For confidence in the maths use: npm run parity   (50 seeds against the workbook, ~3 min)"
  echo "To run it anyway, on a frozen engine and deliberately: CAMPAIGN_RETIRED_OVERRIDE=1 $0"
  exit 1
fi

# Seeds per block, and the chunk within it. The block is the merge unit; the chunk is what
# an interruption costs. Both are overridable for a shorter run.
BLOCK=${BLOCK:-200000}
CHUNK=${CHUNK:-2000}
# 3.2M scored is what bounds the rate near one in a million; the record states the bound
# it actually supports, so stopping early understates rather than overclaims.
TARGET_SCORED=${TARGET_SCORED:-3200000}

CAMPAIGN=docs/sdlc/fuzz-sizing-campaign.json
LATEST=docs/sdlc/fuzz-sizing-latest.json
# Committed, not scratch. A checkpoint under .fuzz-checkpoints/ is gitignored and dies
# with the container; the campaign needs its progress to outlive both the container and
# the session, so it lives in the repository and is pushed as each block merges.
CKDIR=docs/sdlc/fuzz-checkpoints
BRANCH=claude/project-data-center-finance-hav8la

# One campaign at a time. Two would race on the record and on git.
#
# A lock rather than a process search. `pgrep -f campaign-run.sh` matches any shell whose
# command line merely mentions the script — including the one starting it — so the guard
# refused to run the campaign at all on the first attempt. A flock is exact, and the
# kernel drops it however the holder dies, which matters here: the holder is usually
# killed outright with its container, and a lock needing cleanup would wedge the campaign
# until somebody noticed.
LOCK=${LOCK:-.campaign.lock}
exec 9>"${LOCK}" || exit 1
if ! flock -n 9; then
  echo "campaign already running (lock ${LOCK} held)"
  exit 0
fi

mkdir -p "${CKDIR}"

scored_so_far() {
  python3 - "$CAMPAIGN" <<'PY'
import json, os, sys
p = sys.argv[1]
print(json.load(open(p))['scored'] if os.path.exists(p) else 0)
PY
}

# One past the highest seed the campaign has already merged, so blocks are contiguous and
# the merge's own overlap check never has to fire.
next_offset() {
  python3 - "$CAMPAIGN" <<'PY'
import json, os, sys
p = sys.argv[1]
if not os.path.exists(p):
    print(1)
else:
    c = json.load(open(p))
    print(max((b['to'] for b in c.get('blocks', [])), default=0) + 1)
PY
}

while true; do
  scored=$(scored_so_far)
  if [ "${scored}" -ge "${TARGET_SCORED}" ]; then
    echo "=== campaign complete: ${scored} scored, target ${TARGET_SCORED} ==="
    exit 0
  fi

  offset=$(next_offset)
  ck="${CKDIR}/sizing-${offset}-${BLOCK}.jsonl"
  echo "=== block at offset ${offset} (campaign has ${scored} scored) at $(date -u +%H:%M:%S) ==="

  # Commit the checkpoint while the block is still running, not only when it merges.
  #
  # A block is twelve hours at measured throughput and the container is reclaimed every
  # twenty to forty minutes, so a per-block commit is a durability layer that can never
  # fire. This pushes whatever chunks have landed every COMMIT_EVERY seconds, which is
  # what actually lets a fresh clone resume. A torn final line costs nothing: the reader
  # already ignores one and names it in the header.
  #
  # It commits only the checkpoint path, so it cannot pick up unrelated edits in the
  # working tree, and it is killed before the block's own merge commit so the two never
  # race on the index.
  COMMIT_EVERY=${COMMIT_EVERY:-240}
  checkpoint_pusher() {
    while true; do
      sleep "${COMMIT_EVERY}"
      git diff --quiet -- "${ck}" 2>/dev/null && continue
      chunks=$(grep -c . "${ck}" 2>/dev/null || echo 0)
      git add -- "${ck}" 2>/dev/null || continue
      git commit -q -F - <<EOF 2>/dev/null || continue
Advance the sizing checkpoint to ${chunks} chunk(s) at offset ${offset}

Committed mid-block by scripts/campaign-run.sh. The block merges at ${BLOCK} seeds, which
is about twelve hours at measured throughput, and the container is reclaimed every twenty
to forty minutes — so waiting for the merge to commit meant the layer that was supposed to
outlive the container never fired.

Chunk counts here are progress, not a result. The campaign's arithmetic happens only in
the merge, which checks the engine fingerprint and refuses a duplicate or an overlap.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01CVw6d7ZN1ZyHUdmzDc6DKH
EOF
      git push -q -u origin "${BRANCH}" 2>/dev/null || true
    done
  }
  checkpoint_pusher &
  pusher=$!
  # However this shell dies, the pusher dies with it rather than outliving the campaign.
  trap 'kill "${pusher}" 2>/dev/null' EXIT INT TERM

  ./scripts/fuzz-until-done.sh --sizing --n "${BLOCK}" --offset "${offset}" \
    --chunk "${CHUNK}" --checkpoint "${ck}"
  code=$?
  kill "${pusher}" 2>/dev/null
  wait "${pusher}" 2>/dev/null
  if [ "${code}" -ne 0 ]; then
    echo "=== block at ${offset} ended with exit ${code} — stopping ==="
    echo "=== this is a finding or a refusal, not an interruption: read the log ==="
    exit "${code}"
  fi

  # Merge is the only place the campaign's arithmetic happens, and it refuses a block from
  # a different generator or engine, a duplicate, an overlap, or a mutation run.
  if ! node scripts/fuzz-campaign.mjs "${CAMPAIGN}" "${LATEST}"; then
    echo "=== merge refused the block at ${offset} — stopping ==="
    exit 1
  fi

  total=$(scored_so_far)
  git add "${CAMPAIGN}" "${LATEST}" "${ck}"
  git commit -q -F - <<EOF
Record sizing block at offset ${offset}: ${total} scored in the campaign

Merged by scripts/campaign-run.sh, which drives the campaign block by block and commits
each one as it lands, so progress outlives the container it was measured in.

The block's checkpoint is committed with it. It is what lets a fresh clone resume a
part-finished block rather than re-measuring it, and it records which engine each chunk
was taken against, which is what the merge checks before aggregating anything.

Co-Authored-By: Claude <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01CVw6d7ZN1ZyHUdmzDc6DKH
EOF

  # A failed push is not a reason to stop measuring: the commit is local, the next block
  # will push it, and the checkpoint on disk is still ahead of it either way.
  for attempt in 1 2 3 4; do
    if git push -u origin "${BRANCH}"; then break; fi
    echo "push attempt ${attempt} failed, retrying"
    sleep $((2 ** attempt))
  done

  echo "=== merged block at offset ${offset}; campaign now at ${total} scored ==="
done
