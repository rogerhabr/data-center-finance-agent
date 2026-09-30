#!/usr/bin/env bash
#
# Run one fuzz block to completion, resuming after each interruption.
#
# A block is resumable: chunks land in .fuzz-checkpoints/ as they finish, and re-running
# the identical command runs only what is missing. This does the re-running, because an
# ephemeral container can be reclaimed several times inside one block and the work is
# only lost if nobody picks it back up.
#
# It loops on exit code 3 and nothing else. 3 means chunks did not complete, so resuming
# is the right response. Any other non-zero code means the block finished and something
# is wrong with what it measured — a violated invariant, a refused checkpoint — and the
# right response to that is to stop and read it, not to run it again. Looping on any
# failure would spin for ever on a real finding, since every retry would find the block
# complete and report the same thing.
#
#   scripts/fuzz-until-done.sh --sizing --n 200000 --offset 1 --chunk 2000
#
# Passes its arguments through to scripts/fuzz.mjs untouched.
# A chunk that fails deterministically — a worker that cannot spawn, one that runs out of
# memory on the same case every time — would otherwise be retried for ever. The cap stops
# that, and the log names the chunk each attempt reported.
MAX_ATTEMPTS="${FUZZ_MAX_ATTEMPTS:-60}"

set -u

attempt=0
while true; do
  attempt=$((attempt + 1))
  echo "=== attempt ${attempt} at $(date -u +%H:%M:%S) ==="
  node --import tsx scripts/fuzz.mjs "$@"
  code=$?
  if [ "${code}" -eq 3 ]; then
    if [ "${attempt}" -ge "${MAX_ATTEMPTS}" ]; then
      echo "=== giving up after ${attempt} attempts: chunks still incomplete ==="
      echo "=== a chunk that fails every attempt is a defect, not an interruption — read the log ==="
      exit 3
    fi
    echo "=== incomplete (exit 3), resuming in 5s ==="
    sleep 5
    continue
  fi
  echo "=== finished with exit ${code} after ${attempt} attempt(s) ==="
  exit "${code}"
done
