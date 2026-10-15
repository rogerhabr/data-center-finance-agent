#!/usr/bin/env bash
#
# Stage 2 of the live run as one command, for a session that actually holds the key.
#
# Four fresh sessions spawned from another session received nothing saved in the cloud
# environment's Environment variables box (docs/corpus-samples/live-run-status.md, Runs 2 to
# 4), so the live extraction and the live Rodge run could not be driven from there. This
# script is what a session started by hand runs instead. It reads the key from the first of
# ANTHROPIC_API_KEY, RODGE_ANTHROPIC_KEY and RODGE_API_KEY that is set, proves the key against the public
# API with one request before spending anything on the model, runs the extraction and five
# Rodge goals, writes the raw output into the three docs files, and commits and pushes them.
#
# It never prints a key: only the variable's name, its byte length and HTTP status codes.
#
#   bash scripts/live-run.sh
set -u
cd "$(dirname "$0")/.."

OUT=docs/corpus-samples
STAMP=$(date -u +%Y-%m-%dT%H:%MZ)
BRANCH=$(git rev-parse --abbrev-ref HEAD)
HEAD_SHA=$(git rev-parse --short HEAD)

KEY_NAME=""
for n in ANTHROPIC_API_KEY RODGE_ANTHROPIC_KEY RODGE_API_KEY; do
  if [ -n "${!n:-}" ]; then KEY_NAME=$n; break; fi
done
A=$(printenv | grep -c '^ANTHROPIC_API_KEY=')
R=$(printenv | grep -c '^RODGE_ANTHROPIC_KEY=')
K=$(printenv | grep -c '^RODGE_API_KEY=')

note() { printf '%s\n' "$@" >> "$OUT/live-run-status.md"; }

if [ -z "$KEY_NAME" ]; then
  echo "no key: ANTHROPIC_API_KEY count $A, RODGE_ANTHROPIC_KEY count $R, RODGE_API_KEY count $K"
  exit 2
fi
V=${!KEY_NAME}
LEN=${#V}
CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 https://api.anthropic.com/v1/models \
  -H "x-api-key: $V" -H "anthropic-version: 2023-06-01")
unset V
echo "key under $KEY_NAME ($LEN bytes); GET /v1/models -> HTTP $CODE"

note "" "## Live run — $STAMP (scripts/live-run.sh, branch \`$BRANCH\` at \`$HEAD_SHA\`)" "" \
  "| Measurement | Result |" "|---|---|" \
  "| \`ANTHROPIC_API_KEY\` count | $A |" \
  "| \`RODGE_ANTHROPIC_KEY\` count | $R |" \
  "| \`RODGE_API_KEY\` count | $K |" \
  "| key read from | \`$KEY_NAME\`, $LEN bytes |" \
  "| \`GET /v1/models\` with the key | HTTP $CODE |"

#
# Commits as whoever git is already configured to be, and never as anyone else. The
# first version fell back to an invented identity when GIT_AUTHOR_NAME was unset, and two
# commits went up as "live-run <live-run@localhost>": Vercel refuses to deploy a commit
# whose author is not a GitHub account, so each of them blocked the branch's deployment.
# A session with no identity configured gets the files staged and a line saying so, which
# is an honest stop; a made-up author is a commit nobody can be asked about.
commit_and_push() {
  git add "$OUT"
  local name email
  name=$(git config user.name || true)
  email=$(git config user.email || true)
  if [ -z "$name" ] || [ -z "$email" ]; then
    echo "not committed: git has no user.name / user.email configured here. The output is staged in $OUT; commit it from a session that has an identity, with 'git commit', so the author is a GitHub account Vercel can verify."
    return 0
  fi
  git commit -q -m "$1

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01YPSahyf7o5ykmKrYTk3pm7" && git push -q -u origin "$BRANCH"
  echo "pushed $(git rev-parse --short HEAD) to $BRANCH as $name <$email>"
}

if [ "$CODE" != "200" ]; then
  note "" "The public API did not accept the key (HTTP $CODE), so stages 2 and 3 were not run." \
    "A 401 with a non-empty key means the key is not one the Messages API honours: it must be" \
    "issued by an API Console organisation with credit, not by a claude.ai account."
  commit_and_push "Live run: key present under $KEY_NAME ($LEN bytes), API returned $CODE"
  exit 1
fi

[ -d node_modules ] || npm ci --no-audit --no-fund 2>&1 | tail -2

# ------------------------------------------------------------------ the extraction
EX=/tmp/extract.txt
npx tsx scripts/extract-live.ts utility-tariff "$OUT/dewa-tariff-table.png" > "$EX" 2>&1
EX_STATUS=$?
{
  echo "# DEWA tariff table — live extraction"
  echo
  echo "- **Run:** $STAMP, branch \`$BRANCH\` at \`$HEAD_SHA\`, key read from \`$KEY_NAME\`"
  echo "- **Command:** \`npx tsx scripts/extract-live.ts utility-tariff docs/corpus-samples/dewa-tariff-table.png\`"
  echo "- **Exit status:** $EX_STATUS"
  echo
  echo "Raw output, unedited. The hand-check of each quote and value against the image follows"
  echo "in a later commit; nothing below has been scored yet."
  echo
  echo '```'
  cat "$EX"
  echo '```'
} > "$OUT/dewa-live-run.md"
echo "extraction exit $EX_STATUS, $(wc -l < "$EX") lines"

# ------------------------------------------------------------------ Rodge, five goals
GOALS=(
  "Size the Dubai case at 120 kW direct-to-chip racks and tell me whether it clears a 1.3 minimum DSCR"
  "What is the design PUE and why"
  "Set the gearing to sixty five percent and report the minimum DSCR"
  "Explain what N plus one means on the electrical side"
  "Build a 30 megawatt Kuwait case and tell me the equity IRR"
)
{
  echo "# Rodge against the real model — five goals"
  echo
  echo "- **Run:** $STAMP, branch \`$BRANCH\` at \`$HEAD_SHA\`, key read from \`$KEY_NAME\`"
  echo "- **Command per goal:** \`npm run rodge:live -- \"<goal>\"\`, default budget, autonomous mode"
  echo
  echo "Raw transcripts, unedited. The per-goal verdict (any figure in the final answer not"
  echo "traceable to an engine output or a sourced input earlier in the same transcript) follows"
  echo "in a later commit; nothing below has been scored yet."
} > "$OUT/rodge-live-run.md"
i=0
for g in "${GOALS[@]}"; do
  i=$((i + 1))
  T=/tmp/rodge$i.txt
  npm run rodge:live -- "$g" > "$T" 2>&1
  S=$?
  {
    echo
    echo "## Goal $i — $g"
    echo
    echo "- **Exit status:** $S, $(wc -l < "$T") lines"
    echo
    echo '```'
    cat "$T"
    echo '```'
  } >> "$OUT/rodge-live-run.md"
  echo "goal $i exit $S, $(wc -l < "$T") lines"
done

note "" "Stage 2 ran: extraction exit $EX_STATUS; Rodge goals run: ${#GOALS[@]}." \
  "Raw output is in \`dewa-live-run.md\` and \`rodge-live-run.md\`, unscored."
commit_and_push "Live run: extraction and five Rodge goals against the real model, raw output"
