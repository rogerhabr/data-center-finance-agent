# Case chat: live multi-turn run on a preview

Runbook for a Claude Code session whose network allows `*.vercel.app`
(environment "rogerhabr sites"). Branch: `claude/case-chat-core`.

Rules: do not merge anything to `main`; do not use Whisper for voice; never print
or commit the private key; never decrypt Vercel environment values.

Vercel: project `prj_9O0aKvYqPnKSIoVloFQl0B4sBaTl`, team `team_EKxmQ3Jdna8LKQIezpP9WwEi`.

1. Make a fresh Ed25519 key pair outside the repo (the earlier private key lived
   only in another container):

   ```bash
   mkdir -p ~/.chat-test && chmod 700 ~/.chat-test
   openssl genpkey -algorithm ed25519 -out ~/.chat-test/private.pem && chmod 600 ~/.chat-test/private.pem
   openssl pkey -in ~/.chat-test/private.pem -pubout
   ```

2. Put the printed PUBLIC key into the Vercel variable `CHAT_TEST_PUBLIC_KEY`
   (id `9bXoetvJJJDNsNjg`, target preview, git branch `claude/case-chat-core`),
   then redeploy the branch preview so the function sees it. The public key is
   safe to show; the private key is not.

3. Get access to the protected preview: `get_access_to_vercel_url` on the new
   preview URL, open it once, and pass the resulting `_vercel_jwt` cookie as
   `CHAT_COOKIE`. Do not paste the share link anywhere else.

4. Run the twelve questions:

   ```bash
   npm ci
   CHAT_BASE=https://<preview-host>/api/agent \
   CHAT_TEST_KEY_FILE=$HOME/.chat-test/private.pem \
   CHAT_COOKIE='_vercel_jwt=...' \
   npx tsx scripts/chat-live-run.ts live-run.json
   ```

   It exits 1 if any turn fails, comes back empty, or the saved transcript
   disagrees with what was seen.

5. Check every figure in the replies against the engine for `defaultInputs('dubai')`
   (IT load, facility power, PUE, capex and its parts, levered IRR, payback, the
   energy cost before and after 0.09 USD/kWh, and the IRR being restored).

6. Close the live model key to previews again: set `ANTHROPIC_API_KEY`
   (id `z32Q1mVu5jFrIDxi`) back to target `production` only.

7. Report: per turn outcome, time to first sentence, total time, tools used,
   and any figure that did not match.
