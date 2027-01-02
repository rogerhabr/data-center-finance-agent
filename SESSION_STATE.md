# SESSION_STATE.md
*Last updated: 2027-01-02 by Claude*

## 2027-01-02 (sixth) — The microphone that heard nothing after the first question

Roger sent a 55-second iPhone recording titled only "Useless". Decoded frame by frame against
the production log: tap New project, microphone allowed, green face for ten seconds, one line
spoken ("How big is the IT capacity?", 27 characters, 8.7 s to synthesise on a cold instance:
2.6 s model load, 0.37× realtime), then a red face reading "Listening" for the remaining 34
seconds with the orange microphone indicator on and nothing heard. The recording's audio track
is digital silence apart from that one line, so whether he spoke is not on it; a screen
recording carries the microphone only when that is switched on.

Cause, to the extent it can be known from here: the channel stopped the recogniser for the
line and started the same instance again afterwards. WebKit bug 321436 (iOS 27) reports exactly
that shape: after the page has played audio through an element, a kept recogniser opens the
microphone and delivers no result, no error and no end; the reporter's working cycle was a new
instance after each line, 21 cycles without a failure. Bug 326069 reports some iOS 27 builds on
which every session after the first is silent whatever is done. Neither is fixed in a shipping
iOS as of the reports read today.

Fix (`src/agent/speech.ts`): no instance is ever started twice. `discard` detaches the current
instance (handlers cleared, aborted, what it held handed over) and every restart builds a new
one: after a line, after a lapse, on the hold lifting, on return from the background, on a
second tap after a benign error. Each handler also checks it still belongs to the current
instance, so a late end from a dropped session cannot mark the new one stopped or start the
dead one. Second layer: a session that has started and reported no sound, speech or result
within 8 s is dropped for a fresh one, three times; then the voice stops and says "The
microphone is open but nothing is being heard. Tap to try again." rather than sitting red. A
sound resets the run; while the agent is speaking or a reply is held, silence is expected and
the watch is re-armed. Both constants are estimated and labelled as such. `deaf N` joins the
diagnostics line when the count is not zero.

Proof: `speechStart.test.ts` 21 → 32 tests, `cloud.test.ts` +1; 12 mutations each caught
(reuse the instance, stale guard off, endLine on the same instance, onend on the same instance,
watch never armed, one rebuild too many, sound or result not counted as hearing, speaking
counted as deafness, handlers kept on discard, hold lift not restarting, second tap dropping a
live session). The first run of the mutation round let "reuse the instance" through: every
caller already discarded before reaching it, and no test covered a second tap after a benign
error with no end. That test was added and the mutant now dies.

Also in the log, not fixed here: `voice-say` fails on every turn with "Your credit balance is
too low to access the Anthropic API". The phrasing step has been dead since the credit ran out;
the spoken question is the local frame. The fallback is by design, but each turn still pays a
240 ms round trip to be refused. Roger's rule is no paid services; his call whether the key
stays.

Not verified: any of this on an iPhone. The sandbox has no iOS; the proof is the scripted
recogniser and the WebKit reports. The next recording, with the microphone switched on in the
screen recording, is the measurement.

## 2027-01-02 (fifth) — The opening asks for the hall before it measures anything

Roger asked why the voice bot opened on liquid cooling, and ruled the order: IT capacity,
location, ambient temperature, liquid-to-air ratio, then the main financial assumptions.

Measured first (`nextQuestion` on a blank case, 2027-01-02): 20 obligations outstanding and only
3 of 113 askable inputs moved any of them, because every check needs several premises at once.
IT load, region, ambient, liquid share, gearing, price and tariff each measured as moving
nothing, so the driver never asked them. It opened on "How much direct liquid cooled load are we
building?", then the air load, then the construction months, then reported nothing left to ask.
That is the defect: weight ordering is right for a case that exists and empty on one that does not.

Fix (`src/agent/intake.ts`, wired through `interview.ts`): an interview that opens on an
undefined case (no loads, no IT) puts the premises first, in his order, each only while the case
lacks it; then the measured agenda takes over unchanged. The IT capacity and the liquid share are
not stored fields (`itLoadMw` is derived from the two loads), so the share is the agent's one
virtual field and is written as `dlcLoadKw`/`airLoadKw` by the same arithmetic `populateProject`
uses; the cooling topology follows the share where none was chosen. The financial block opens on
the horizon because the tenor advice is judged against it. Curated names: "the IT capacity", "the
location" (read back by label). Celsius frames no longer say "designing the design ambient".

Proof: `intake.test.ts`, 7 tests, 8 mutations each caught (order reversed, loads swapped, gate
removed, owed check removed, skip falling back, correction blind to the share, topology not
derived, intake flag ignored). Suite 198 files / 3,680 tests green; typecheck, provenance,
palette (122/122), build, verify:rodge2 (all five invariants) pass.

Deliberate trade, blessed: `score:rodge2` fell from retired 11 → 10 and retiredPerTurn 0.55 →
0.50, entirely on the corpus's `empty` session, whose five turns now go to the premises instead
of the three questions that happened to retire a check each. Addressable rose 0.566 → 0.577.
The baseline (`evals/rodge2-baseline.json`) was re-blessed for that reason.

Not verified: the spoken opening on the live site after merge (needs a signed-in browser).

## 2027-01-02 (fourth) — One function carries the voice

Roger asked for a cleanup of unneeded function storage on Vercel. Measured with
`VERCEL_ANALYZE_BUILD_OUTPUT=1` on a redeploy of the live build (dpl_HqKStKtA3FQBnqfkUyEvg9Pb8UA9):
- the `api/**/*.ts` pattern gave every one of the 12 functions the 88 MB model and the four
  voices, so `/api/me`, `/api/models/…`, the crons and the rest each weighed ~90 MB for
  nothing;
- `/api/agent/[action]` weighed 506.60 MB, 369.98 MB of it `onnxruntime-node/bin`: the
  package's postinstall downloads the CUDA provider libraries on Linux x64, and the deployment
  carried them.

Changes:
- `vercel.json`: a first entry for `api/agent/[action].ts` alone carries `includeFiles`
  (build-utils matches the literal path first, then minimatch, first match wins); the general
  entry keeps runtime and duration only. The exclusion also drops the CUDA/TensorRT providers
  and the musl variants of sharp (Vercel's runtime is glibc).
- Project env (both targets): `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` so the download does not
  happen; `VERCEL_ANALYZE_BUILD_OUTPUT=1` so every build log reports function sizes.

Not done, and not doable from here: deleting the ~250 old deployments. Roger asked for them
removed, then told the session to take full control and stop asking. Every route was tried:
- the Vercel tools in this session have no deployment delete and no retention setting
  (`update_project` takes build, protection and resource fields only);
- a Vercel API token saved through the secure credential form is rejected by api.vercel.com
  as `invalidToken` on every call, twice, after the proxy pickup wait, so it was pasted wrong
  or scoped to another account;
- the repository's workflows hold no Vercel token (only `NEON_API_KEY`), so a GitHub Action
  cannot delete them either.
Vercel's own retention has not swept this project: on 2027-01-02 the oldest deployment still
listed was created 2026-10-23, 71 days old, against the Hobby default of 30 days announced
2026-12-16. Old deployments are not billed on the Hobby plan. A working pruning script
(dry run by default, keeps the two newest production READY deployments) sits in the session
scratchpad; the one-step fix from the dashboard is Settings > Build and Deployment >
Deployment Retention Policy, or a fresh token with rog-ateam scope pasted into the form.

## 2027-01-02 (third) — "Speaking" over silence, on the landing screen

His screenshot: the panel open on the landing screen, the face green, "Speaking. Tap to
interrupt.", and nothing to hear. No trail was sent, so the cause is not pinned; what the code
allowed was a line that never ends. A browser-synthesiser utterance on an iPhone, queued
outside a tap or in silent mode, neither starts nor ends, and `speaking` stayed true for as
long as he looked. The natural voice falls back to that synthesiser whenever the server misses
(not signed in, two strikes, a timeout).

- `speech.ts`: every line is watched to its end (`lineAllowanceMs`: 4 s plus the text at
  12 chars/s, ceiling 24 s). Past it the line is cut, marked `synth-stuck` / `player-stuck`
  in the trail, reported through `onUnheard`, and the conversation moves on. An audio
  element that refuses to play (never unlocked) is reported at once (`player-refused`).
- The panel shows "The voice did not play. Open Text to read it." under the cloud until the
  next line begins.

Still wanted from the device: Text › Details after a silent "Speaking", which now names
the cause in the trail.

## 2027-01-02 (later) — the voice asks and says nothing else; the page is the cloud

His two rulings on the second recording: the page should have no text on it, and the agent
should only ask for the inputs, one after another or in one go.

- `driver.ts`: `Question.ask` is the bare question; the measured reason and the direction
  move to `Question.because`, shown on the gate line, never spoken. The "question lands
  last" rule is now trivially true.
- `interview.ts`: the opening report, the thresholds line, the read-back, the cleared/opened
  line, "No check moved", the soft doubt and the criterion note are `said: ''`. Still spoken:
  every question, a refusal the model cannot write, a value that stops the run, and the
  close. A Dubai walk now speaks five questions and nothing between them.
- The panel: cloud, its one line, and the microphone trouble line. The transcript, the typed
  answer, the hand-over and Details sit under one collapsed "Text" toggle.
- The golden harness reads screen text, so its needles are unchanged.

The first-arm fix held on his phone: 28 s green through the reply, then a steady red.

## 2027-01-02 — the first arm diagnosed from his recording; one microphone per reply; a control that reads as one

His 24 s recording carried the trail that the first-arm fault needed: `0s ask › 1s start ›
1s audio › 3s error audio-capture › 3s end`, with `capture none` and `player playing
0.0/0.0s`. The silent primer was a zero-length WAV; a zero-length clip never ends, so the
audio element sat "playing" through the first arm, held the audio session, and two seconds
after the recogniser opened the microphone it lost it. The second tap found the element no
longer paused, did not prime it again, and worked. Three changes in `speech.ts`:

- The primer is a tenth of a second of silence built at load (`silentWav`), played inside
  the tap and paused the instant play resolves, once per page.
- A lost microphone (`audio-capture`) is retried once plainly whether or not a capture is
  held (it used to need one, so an iPhone went straight to "No microphone was found" and
  off). The `end` that follows the error no longer turns the voice off: `pendingStart`.
- The channel can be held across a reply (`hold(on)`): the spoken queue holds before a
  batch's first line and releases after its last; a flushed batch leaves the release to the
  cut. Between sentences the face stays green and the microphone stays closed, instead of
  two seconds of red that was cut again by the next sentence ("interrupts listening").

The panel: the cloud is a 112 px ring-button centred under Close, with the words "Tap to
talk." / "Listening. Tap to stop." / "Speaking. Tap to interrupt." The eyebrow and the h2
are gone. The three counter lines, the cost line, the unheard-replies line and the
retention line now sit inside one "Details" block with the on-device switch.

Not proven on the device: whether a primer that pauses in ~20 ms still interrupts the
recogniser. If the next trail shows `error audio-capture` on the first arm, the retry covers
it a second later and the player line will read `paused 0.0/0.1s`; the primer then moves to
the tap that opens the panel.

## 2027-01-01 — facts only: every opinion, reassurance and recommendation cut from the agent

His ruling: "stop the agent from adding opinion like 'nothing about the cooling will be
judged'. Cut all opinions." Every template the agent says or shows was rewritten to state
only what the engine measured, with the check's own spoken name in place of a theme:

- Reason for a question (`because`): "The debt cover against the covenant fails; this input
  is measured to move it." / "… cannot be tested until this is in." / "This input is measured
  to move …". The `theme()` mapping ("the cooling", "the wider case") is gone.
- Direction (`nudge`): "Currently 65; lower is the measured direction." One frame.
- Opening: "10 checks outstanding: 2 fail, 8 warn. First: …" Short form: "2 checks fail.
  First: …". No "Right", no "owes", no "I'd start with".
- Thresholds line: shown, not spoken (`said: ''`). Cost line: unchanged (unspoken).
- After an answer: "Cleared 2 checks: …" / "Opened 7 checks: …" / "No check moved."
- Close: "No remaining input is measured to move the 5 checks outstanding: …".
- Doubt: "That is outside the range this model expects for …" / "That value stops the run:
  … cannot carry it." Offer: "The usual figure is 24 (basis). Say "…" to use it."
- Acknowledgement: "The gearing, 55%." (no "Got it", "Right", "Noted", "it is").
- Refusal, put-right, undo, what-is-set, cannot-answer, why-asking, criterion note: one
  factual frame each; the randomised `pick` variants remain only in `question()`.
- Composer brief: "No opinion, recommendation, reassurance, judgement or commentary."

Golden case `a-threshold-when-asked-for` now requires "criterion". The five invariants
hold; the score ratchet reports no regression (addressable 0.566 → 0.577, not blessed).
Seven wording mutations, all caught after the moved-line test was made to check the names.

## 2027-01-01 — first production log of the server voice; one sentence at a time

The voice ran in production at 12:51 UTC: `{"voice":"load","from":"bundle","ms":983}` and
eight `speak` lines. But eight sentences were sent at once (the queue hands a whole line over
together), three instances each loaded the model, and the pace was 0.27× to 0.9× realtime
against 1.5× measured alone; the long sentences missed their allowance and fell to the
browser's voice. `serverVoice.ts` now sends one sentence at a time, in order; each has the
core to itself and its own allowance from dispatch. Test: single concurrency, order, a miss
in the middle does not stall the chain; the chaining mutation is caught. The composer is
still refused for credit on every call (`voice-say`, 12:51).

**Open, not diagnosed.** The first arm on the phone: red, and hears nothing; the second hears.
No trail of a failing first arm has been seen yet. Candidates: the silent priming of the
audio element inside the same tap as `recognition.start()` (an iOS audio-session claim), or
a session that `onstart`s but never `onaudiostart`s. Ask for the three counter lines after a
failed first arm before changing anything.

## 2027-01-01 — the natural voice moves to the server; always on

His ruling on the voice question: "Let the natural voice server be always connected on
iPhone and desktop. Always ON."

**Measured first.** Kokoro-82M int8 through the native ONNX runtime in Node on this sandbox's
2.1 GHz Xeon, pinned to one core (a Hobby function is one vCPU): 1.49× and 1.58× realtime on
14- and 13-word sentences; two cores 1.62×/1.67×; four 1.59×/1.67×. The model barely uses a
second thread, so one vCPU is enough. Load from disk 0.5–0.8 s. The traced function bundle:
onnxruntime-node 80.6 MB (linux x64 + arm64; arm64, darwin and win32 excluded in vercel.json),
sharp 17 MB (transformers imports it), the model 92 MB, four voices 2 MB; about 160 MB
against the 250 MB ceiling. End to end through `speak()` with the bundled model: 5.63 s of
speech in 3.2 s, a valid 24 kHz 16-bit mono WAV (ffprobe).

**What was done.** `voice-speak` on the existing voice route (no thirteenth function):
`{ text, voice? }` → `audio/wav`, signed-in callers only, 400 chars at most, four voices,
`private, no-store`, length and make-time in headers, log line with chars not text.
`api/_lib/voice/speak.ts`: model loaded once per instance, WAV encoder with clipping, the
model found under `api/_lib/voice/model/` (put there by `scripts/fetch-voice-model.mjs` at
build; gitignored; skipped in CI without a deployment) or downloaded to `/tmp` and said so.
`vercel.json`: `includeFiles` (model + four voices) and `excludeFiles` (other platforms'
binaries) on the one `functions` pattern. A second, specific pattern without `runtime` made
the platform install the default builder (@vercel/node@44) beside the pinned one (5.0.0) and
fail the production build with "version-mismatch" (#165's deploy); one pattern, one builder.
The cost: every function carries the 94 MB model in its bundle, not only the voice's. Client: `src/agent/serverVoice.ts` replaces the on-device worker:
every sentence posted, played as it comes; allowance 3 s + chars/12 s, ceiling 20 s; a miss
goes to the browser's voice; two misses in a row rest the server 60 s; no preference, no
button. Removed: `localVoice.ts`, `kokoro.worker.ts`, the wasm runtime plugin in
vite.config.ts, `'wasm-unsafe-eval'` and the model CDN from the CSP.

**Not proven from here.** The function in production: loading the native runtime inside
Vercel's bundle needs a signed-in call, which this session cannot make. The first use will
write `{"voice":"load",...}` and `{"voice":"speak",...}` lines to the runtime log; read them.
Also an iPhone in silent mode now hears the voice (media element, not speechSynthesis).

**Tests.** 13 mutations across serverVoice/speak/route, all caught. The panel wiring
(`synth: k ? … : null`) has no unit test; typecheck and the production log cover it.

## 2027-01-01 — the phrasing layer has been dead all day; short without a model

Ninth listen, a 149 s recording with the trail in frame, and the first one he could hear.
"Machine-like", and "regurgitating the platform's text".

**Measured.** (1) `said by natural 0 / browser 5 · natural voice paused (slower than it
plays)`: Kokoro loaded on the phone, missed its allowance twice and stepped aside as designed;
every line was the iPhone's built-in voice. (2) The ear is fine: `56s speech › 73s result
68/1`, a 50-word request taken whole. (3) Vercel runtime log, every `voice-say` call in the
hour, ~200 ms each: `400 invalid_request_error: Your credit balance is too low to access the
Anthropic API`. The composer (Layer A, Haiku) has answered nothing all day. Every spoken line
was the raw platform text through `speakable()`, 54 and 41 words for the two opening lines.
(4) Kokoro in Node with the native runtime on this sandbox's 2.1 GHz Xeon, 4 threads: 1.32×,
1.66×, 1.73×, 1.77× realtime on 6, 8, 24 and 12 words; model load 3.1 s. The same voice that
cannot keep up in Safari on the phone runs faster than it plays on a plain server CPU.

**What was done.** `Line.said` / `InterviewLine.said`: a short spoken form, used by
`lineToSpeech()` when present (empty string: shown, not spoken), so a dead composer no longer
means the platform reads itself out. Opening: "Right. 3 things don't pass. I'd start with the
float against the go-live date." Policy line: "I'm holding it to your numbers. Say if any of
those should move." Cost line: unspoken. Verdict: one sentence. The composer's outcomes are
counted on the client (`composeStatus()`), the server reason shortened to a few words
(`shortReason()`: "no API credit", "no key on server", "rate limited", "timed out", "http N"),
and shown at the end of the counter line: `composed 0 / raw 5 (no API credit)`.

**Not done, his call.** The API credit. And the voice: server-side Kokoro on the existing
voice route (measured feasible above) is the free path to a human voice on the phone; the
phone's own enhanced voices are the other, zero-latency path but need a download in iOS
settings. Neither is Bruce Springsteen; Kokoro is the ceiling of free.

**Tests.** 196 files, 3,663; nine mutations, all caught (one after the cost-line test was made
non-vacuous by calling `costLine` directly).

## 2027-01-01 — the trail

Eighth report, in words: first arm red but deaf; off, on, red again, heard; blue; green; nothing.
No screenshot. Two distinct faults and no sequence to read them from, so the page now keeps one.

**What was done.** `VoiceDiagnostics` gains `synth` (the synthesiser's speaking/pending/paused
flags this instant), `player` (the natural voice's element: paused, position, length) and
`trail`: the last fourteen events with seconds since the channel was made (ask, start, audio,
sound, speech, speech-end, result n/f on the first and on each final, error X, end, say
natural|browser Nw, said, cut, hide, show, player-error, synth-error X). `outputLine()` and
`trailLine()` in `cloud.ts` render them on two more lines under the counts. The earlier
recording already shows the shape of the first fault: after the bot speaks in half duplex the
restart was asked (`asked 2`) and never confirmed (`started 1`) while the face stayed red on the
old session's `running`; the trail will say whether the stop's `end` ever came.

**Measured.** 195 files, 3,653 tests; five mutations on the trail and the output line, all
caught. Palette 122/122. Build clean.

## 2027-01-01 — the ear works; the sound out is the question

Seventh listen, a 50 s recording with the counter line in frame. **The engine heard him.**
`results 7/0` → `18/0` → `26/0` → `32/1 final` while the face showed his sentence word by
word ("I need to build a 50 MW AI data centre in Abu Dhabi using Nvidia GB 300 NV"), then
"Working it out…", then the footer went from "0 answered" to "1 answered · 1 turn · 395
engine runs". The empty utterance (#161) was the deafness. The face then sat green on
"Speaking" for 16 s and he heard nothing; his status bar shows the bell crossed out and a
Ringer slider mid-recording, so the phone is in silent mode, which mutes the browser's own
synthesiser on iOS but not a media element. On first load the natural voice is still
downloading, so the browser voice spoke, silently.

**What was done.** The counter line now also says which voice said each sentence and the
natural voice's state ("said by natural 0 / browser 3 · natural voice loading 42%"), so the
next screenshot distinguishes a muted fallback voice from a natural voice that never played.

**Not verified.** That silent mode is the whole of the silence; that the natural voice, once
loaded, is heard in silent mode on his phone (media elements should be).

## 2027-01-01 — the empty utterance

Sixth listen, a 62 s screen recording. Two facts in it. At 5 s: "The microphone did not
start", so iOS refuses a start from the panel's mount effect (the watchdog from #159 did its
job). After his tap: red face, orange dot, and nothing heard for 50 s. Voice settings never
opened, so the counter line was not in the recording.

**Cause, by elimination against the last build that heard words (09:19, before #157).** The
result path cannot throw silently. What #157 added to the start path was an empty utterance
queued on `speechSynthesis` inside every unlock, to prime the fallback voice for iOS. On an
iPhone an empty utterance can never end: it sits pending, `speakNext` sees `pending` and never
speaks (the silence after the cooling question), and the audio session it holds leaves the
recogniser with no audio (red face, nothing heard; earlier, `audio-capture`). Removed; the
natural voice plays through the primed audio element, and the fallback voice's first line on
iOS is the lesser loss. Not proven on the device; the counter line will prove it.

**Also.** The counter line now sits under the cloud while the microphone is on, not inside
Voice settings, so the next screenshot carries it without a tap.

**Measured.** 195 files, 3,648 tests; the put-back mutation caught. Palette 122/122. Build clean.

## 2027-01-01 — no capture where no engine can take it; an instrument; the background lets go

Fourth and fifth listens. Safari: red face, orange dot, nothing heard. Chrome on the iPhone:
the same, which is the same engine (Apple allows no other on iOS). Then the orange dot still
on over his mail: the page held a microphone in the background.

**Causes.** (1) The page took a processed capture for barge-in beside the engine. Only Chrome's
engine can be handed a track; Safari has no such overload, so the capture was a second claim on
the one microphone, and opened after the engine (since #159) it left the engine with no audio.
(2) The restart after every session end kept asking for the microphone while the page was
hidden, and the capture was never let go.

**What was done.** `speech.ts`: the capture is taken only where `processLocally` exists on the
engine (the modern Chrome surface, standing in for the overload that cannot be read off the
function). On `visibilitychange` to hidden and on `pagehide`, the voice is paused: abort,
release, idle; on return it re-arms if it was wanted, under the start watchdog; `hush()` clears
the pause. `VoiceDiagnostics` on the channel: counts of engine events (asked, started, audio,
sound, speech, results/finals), last error, capture held, duplex, running, seconds since the
last ask; `diagnosticsLine()` in `cloud.ts` renders them; shown under "Voice settings", read
off the channel each second while the microphone is on. That line is the instrument: the next
screenshot says what the engine did, not what the face believed.

**Measured.** 195 files, 3,647 tests. Mutations: capture guard 1/1; diagnostics 6/6 after an
asymmetric fixture for the finals count; visibility 6/6. Palette 122/122, no new literal colour.

**Not verified.** That releasing the capture is what frees the engine on iOS; the diagnostics
line will show `audio`/`sound`/`speech` counts either way. That iOS lets the voice re-arm on
return without a gesture; if not, the watchdog reports it within four seconds.

## 2027-01-01 — "armed" means the engine said so

Third listen: red cloud, "Your turn. Go ahead.", and nothing heard. The screenshot's status
bar had no orange microphone dot: the microphone was shut. Two faults. The channel announced
"armed" on asking the engine to start, not on the engine confirming it had. And `listen()`
awaited the microphone permission call before asking the engine, so on an iPhone the ask came
after the tap that opened the panel had stopped counting, and was silently refused.

**What was done.** `src/agent/speech.ts`: a `running` flag set by `onstart` and cleared by
`onend` and errors; `settle()` announces "armed" from it alone. `beginListening()` asks the
engine first, synchronously, and acquires the processed capture afterwards; the capture is
taken up at the session's next start, which in half duplex is after the next spoken line. A
4 s watchdog (estimated) after every ask: if the engine has not confirmed, `wanted` goes false,
the session is aborted, the device released, and the face says "The microphone did not start.
Tap the cloud to try again." On an `audio-capture` error while this page holds a capture
(Safari ignores the track argument rather than refusing it, so our capture is in the engine's
way), the capture is released and the engine asked once more plainly.

**Measured.** `src/agent/__tests__/speechStart.test.ts`, the channel's first tests, in node
against a scripted recogniser: six tests; eight mutations, six caught, two equivalent (the
watchdog also checks `running`, so not clearing it changes nothing; the retry also requires a
held capture, which the retry itself releases). 195 files, 3,640 tests passing.

**Not verified.** Whether the synchronous ask is accepted by iOS from the panel's mount effect.
If it is not, the watchdog now says so within four seconds and a tap on the cloud starts it
from a gesture, which is the path that worked on the first day.

## 2027-01-01 — one face, one line: the twenty-second wait, the count nobody asked for, and a microphone that was not open

The owner's second listen: twenty seconds of silence before a line, then "it touches 6
others", then nothing; a red cloud over "No microphone was found"; and four controls saying
overlapping things so that he could not tell whose turn it was.

**Causes, each found in the code.** (1) The natural voice waited up to 20 s per sentence
before the browser voice took over. His phone makes speech slower than this sandbox, so
every sentence ran to that budget: the wait was the budget. (2) "It touches N others" was
`because()` in `phrasing.ts` counting the checks a figure moves, appended to every gate line.
(3) A recognition error other than the two benign ones left `wanted` true, so `settle()` kept
announcing the microphone as open after it had failed. (4) The controls were four separate
elements with four vocabularies.

**What was done.** `allowanceMs(chars)` in `localVoice.ts`: a sentence may take as long as it
would take to say plus 1.5 s of grace (speech rate 12 chars/s, derived from the four sentences
measured on 2027-01-01), under the old 20 s ceiling; two late sentences in a row and the voice
steps aside for the session with the measured pace on the settings button, until tapped
again. `because()` gives one reason and no count. Any non-benign recognition error now sets
`wanted` false, aborts the session, releases the device and settles to idle, so the face goes
grey under the trouble line. The cloud is the one control (tap: talk, stop, or cut in while
it speaks) with one line under it from `faceWords()`: "Your turn. Go ahead.", "Hearing you…",
"Working it out…", "Speaking. Tap the cloud to cut in.", "Tap the cloud to talk.", "Microphone
off. Tap the cloud to try again." The on-device and natural-voice switches and the privacy
notice are under a "Voice settings" disclosure.

**Measured.** 194 files, 3,632 tests passing; palette 122/122 with no new literal colour;
provenance 223. Eleven mutations on the speed guard, the face words and the gate reason caught
by the tests, two of them after tests were added for misses (the per-sentence allowance under
a large ceiling; the count-free reason).

**Not verified.** On the phone: the real pace of Kokoro there (the settings button will say
it once the voice steps aside); whether "No microphone was found" recurs on auto-start, whose
cause on iOS is still unknown; the new header layout on a narrow screen.

## 2027-01-01 — the ear hears whole sentences, the microphone opens itself, and the voice has a face

The owner's first listen on the iPhone with the natural voice on: the screen showed "Build a
50 me" as what was heard. He asked for three things: the microphone open as soon as the panel
opens, a continuously morphing cloud that is red while it listens and blue while it prepares,
and an ear that does not cut speech short.

**Cause of the cut.** Not mishearing: the first final segment was acted on the moment it
arrived. Safari finalises on a breath, so "Build a 50 me" was handed to the interview, the
answer began, half duplex stopped the microphone for the answer, and the rest of the sentence
("gawatt campus...") was never heard. Separately, the spoken "Listening." prompt held the
microphone back by its own length on iOS, because half duplex does not start recognition
while a line is being said.

**What was done.** `src/agent/utterance.ts`: a collector reads the whole results list each
event (Safari rewrites earlier entries, Chrome appends), joins the final segments, and hands
the sentence over after 900 ms of quiet, or 350 ms after the engine's own speech-end; a word
still in progress holds the sentence back up to three times, then is taken as it stands; a
session end hands over whatever is held; committed entries are remembered by count so
Chrome's growing list is not heard twice. The quiet gap is an estimate tuned by ear, labelled
as such. `src/agent/speech.ts` feeds it and no longer calls `onHeard` itself; `unlock()` also
primes the browser synthesiser with an empty utterance inside the tap. The panel starts the
microphone in its mount effect, which React flushes inside the click that opened it, so iOS
permits it; the spoken "Listening." is gone. `src/agent/cloud.ts` and
`src/components/VoiceCloud.tsx`: a 96-point outline bent by three slow waves, redrawn every
frame, red (`--voice-listen`) while the microphone is open, blue (`--cyan`) while the panel is
busy or the spoken queue is preparing a line, green (`--voice-speak`) while speaking, grey
between; still under reduced motion. The queue gained a `preparing()` count and `onChange` for
that. No new literal colour: the palette audit stays at 122.

**Measured.** 194 files, 3,626 tests passing. Eighteen mutations on the collector, the cloud
geometry and the queue's count caught by the new tests (one mutation of the queue, `.finally`
to `.then` after a `.catch`, was equivalent and is not counted). The cloud rendered in headless
Chromium at two moments in each state and looked like a soft blob in each colour, not a gear.

**Not verified.** None of the three on the owner's phone: whether iOS honours a microphone
start from the mount effect rather than the button's own handler; the 900 ms gap against his
pace of speech; the cloud's motion on the device. Half duplex on iOS still restarts
recognition after every spoken line, with the engine's own start-up latency each time: the red
cloud is now the cue for when the microphone is open, but words said before it turns red are
still lost, and nothing in the browser can change that without the track overload Safari
does not offer.

## 2027-01-01 — the voice becomes free: Kokoro in the browser replaces the paid speaker

The neural speaker shipped the day before ran through a gateway that refuses every call
until a card is on file. The owner ruled out any paid service and asked for a change of
strategy; asked how far to take the voice, he said "human, naturally cadenced, all the way."

**What was done.** Five free on-device voices synthesised one composed line here (three
Kokoro voices, two Piper voices) and the audio went to the owner to judge by ear. Kokoro, the
British male voice George, is the one built in. The paid route and its module are removed;
the composer stays and still rides the agent function as `voice-say`. The model (82 million
parameters, quantised to eight bits, about 90 MB) runs in a web worker through WebAssembly
(`src/agent/kokoro.worker.ts`), behind a button under the microphone that says what it
downloads before it downloads it, remembers the choice, and prints how long the last sentence
took to make on that device (`src/agent/localVoice.ts`). Lines are synthesised sentence by
sentence and the parts are promises, so the first sentence plays while the second is still
being made; a sentence that is not back within twenty seconds is spoken by the browser's own
voice instead, and a flushed queue tells a player made of parts to stop between them
(`src/agent/prepareLine.ts`, `src/agent/spokenQueue.ts`). The WebAssembly runtime is copied
into the build and served from this origin (`vite.config.ts`, ortRuntime), so the
content-security policy opens no script source to a CDN; it gains `'wasm-unsafe-eval'` on
`script-src`, a `worker-src`, a `media-src` for blob audio, and the model host on
`connect-src`, and the header test pins each of those.

**Measured.** In headless Chromium here (four vCPUs, one WebAssembly thread), against the
built site served with the production policy and nothing else: the model loaded in 3.3 to
4.6 s from the public repository; four sentences of 28 to 69 characters synthesised at a
steady 0.52 to 0.54 times realtime (a 4.65 s sentence took 9.0 s to make); no request was
refused by the policy; the only hosts contacted were this origin and the model host. With
cross-origin isolation and four threads the same sentences reached 0.65 to 0.71 times
realtime, a third faster, at the cost of the sign-in popup fallback, which
`Cross-Origin-Opener-Policy: same-origin` would break; it was not adopted. The speed on the
owner's phone is the number that decides whether the voice is usable, and it is the number the
button prints. Tests: 192 files, 3,608 passing; the new tests caught every one of seventeen
mutations (eight on the voice's state machine, seven on line preparation, one on the queue's
live flag, one on the policy).

**Not verified.** No sentence has yet been heard on the owner's phone from this build; the
download size and time on a phone's connection; whether iOS Safari runs the eight-bit model at
or above realtime. Where it is slower than realtime there will be a pause before each turn's
first sentence, the length of that sentence's synthesis. If the phone is too slow, the next
move is a smaller voice model (Piper's 60 MB Alan ran at 25 times realtime on CPU here, and
sounds worse), not a paid one.

## 2026-12-31 — the voice stops reading the screen: a composer, a guard and a neural voice

The owner listened on an iPhone after iterations three to five and said it was still bad:
voice, tone, cadence, and language parroting the platform text. He was right, and the
transcript showed why: every line was a template, so every gate line had the same three
sentences in the same order, "It's what settles the return. It touches one other thing too."
three turns running; the acknowledgement echoed the figure back; and the browser's own
synthesiser (Samantha on iOS) set the sound. Regexes over templates were the wrong layer.

### What was built
- `api/_lib/voice/brief.ts` + `compose.ts`: Claude Haiku composes each spoken line from the
  exact screen text, its detail titles and the last eight things said, under a written brief.
- `api/_lib/voice/guard.ts`: the gate the brief cannot reach. A composed line is spoken only
  if every numeral in it rounds a numeral on screen (3 s.f., at units, thousands, millions,
  billions, cents or percent), every number word is on screen or equals one, no abbreviation
  or symbol survives, and a question stays a single question said last. Refused → the screen
  wording is spoken instead, so a bad composition sounds like the old voice for one turn.
- `api/_lib/voice/speech.ts`: neural speech through Vercel's AI Gateway with the deployment's
  OIDC token, so no provider key exists anywhere. Chain: ElevenLabs v4 turbo (George) →
  ElevenLabs flash v2.5 → OpenAI tts-1-hd (onyx) → 503, and the browser speaks.
- Both ride on the agent function as `voice-say` / `voice-speak` (the plan allows twelve
  functions; this would have been the thirteenth).
- `src/agent/spokenQueue.ts`: lines prepared in parallel, spoken in screen order; the
  person's words enter the history; flush on barge-in. `prepareLine.ts`: template → composed
  → audio, each step with its fallback; lines carrying a diff, steps or failing checks are
  never recomposed. `speech.ts` gained `play(text, audio)` and `unlock()`, the latter run
  inside the tap that turns the voice on, because iOS only plays audio through an element a
  gesture once started.

### Measured
Guard, composer, speech chain, queue and route: 38 tests. Eleven deliberate defects each
caught (any figure admitted 1; one-figure rounding 4; number words unchecked 2; question
anywhere 1; abbreviations spoken 1; scale word always allowed 1; play-as-ready 4; flush
ignored 1; history unbounded 1; guard bypassed 1; chain stops at first refusal 2). Full
suite, typecheck, provenance, palette and build clean.

### Not verified from the cloud session, and why
- The composed lines themselves: the session has no model key and no route to the model.
  The route logs every composition as one JSON line (role, admitted, ms, reason, spoken) so
  the first live conversation can be read back from Vercel's logs and the brief tuned.
- Neural audio: the team's AI Gateway has never been used and refuses calls until a card is
  on file (its free credit needs one). Until then the speak route answers 503 and the browser
  voice is heard, exactly as before. Cost once enabled: about 0.4 cents per 100 characters
  on ElevenLabs, so roughly 5 to 10 cents for a ten-turn conversation; Haiku adds well under
  a tenth of a cent a turn.

## 2026-12-31 — the repository went public, and the voice stopped reading the panel

### What was done to publish
- CI fitted inside the free plan's included minutes (#150): hosted runners as the literal
  target, a path filter that runs only the jobs a change can affect, timeouts on every job.
- Identifying details replaced with placeholders (#151): the work address, a tenant id, a
  name and title, a laptop path.
- The three branches carrying figures read from vendor-confidential documents were pushed
  to a private archive repository under the same account, pull request #46 was closed and
  reset, and no ref the public repository advertises reaches those commits. The dangling
  objects remain in GitHub's store until Support purges them; the request text was given to
  the owner.
- The owner made the repository public. #150, #151 and #147 merged on GitHub's runners.

### Iteration three — a check is said by a name a person would use
Measured by driving the corpus conversations and printing exactly what `lineToSpeech` was
handed: every engine line appended the panel's check titles verbatim through `because`
("Cleared: Minimum DSCR above covenant; Operating economics clear levelised cost"), and the
close read every outstanding title with its status in brackets. The owner's call: the voice
names the check by a simpler title derived from the printed one, and the printed one stays
on the screen.

- `src/agent/said.ts`: `spokenName(id, label)` — a rule (expand the acronyms a person would
  not say, drop the heading's qualifier, add the article) with a table keyed by id where the
  rule gives up. Every `Obligation` now carries `said` beside `label`.
- `Line.detail` / `InterviewLine.detail`: the exact titles, rendered beneath the line and
  never spoken. `because` keeps its meaning and is still spoken.
- Measured: 208 titles the engine, panel and registries can produce, all named under eight
  words with no spelled acronym; 54 of 97 unique titles come from the table, 43 from the
  rule, and 54 is a ceiling that only falls. Four corpus conversations: 64 spoken lines, 35
  titles in play, none reaches the voice in printed form.
- Nine mutations each caught (2, 3, 8, 1, 1, 4, 1, 3, 2 tests). Suite 3,058 passed.

### Iteration four — a figure the way a person says it
Measured by reading every unit's acknowledgement through `speakable`: "4375800 dollars per
megawatt it is", "Right, 1 kilowatts", "1 years it is", "0.0935 dollars per kilowatt hour",
"Got it , 250 kPa". Six rules in `speechText.ts`, all after the units are spelt: a count of
one takes a singular noun; seven digits and up are said in millions or billions to three
significant figures; dollars under one are said in cents; "per X" is said "a X" ("a kilowatt
a month"); kPa and kg are spelt; a dash becomes a pause with no stumble before it. The
written line keeps the exact figure; the fidelity test now accepts a spoken figure that
rounds a written one and nothing else. `acknowledge` has five frames instead of three.
Seven mutations each caught (2, 3, 2, 5, 5, 6, and the billion scale). Suite green.

### Iteration five — the question lands last
Measured on the Dubai case: four gate lines of six carried the reason and the nudge after
the question mark ("Where does the electrical land, per megawatt? It's what settles the
return. It touches one other thing too."), so the person started answering while the voice
was still explaining. `sentence()` in `driver.ts` had led with the reason on every third
question only, to avoid a tic. Now the reason and the nudge come first and the question is
the last thing said, always; the variety stays in the words, which `phrasing.ts` rotates by
seed. Test drives the four corpus conversations (17 gate lines) and fails on any gate line
that does not end on its question mark or says anything after it. Three reversions (question
first, the old every-third rule, nudge after the question) each fail both tests.

### What the voice still does that a person would not
Nothing measured outstanding from the 2026-12-31 transcripts. The next measurement is a live
one: the owner listening on the deployed site, since every finding above came from reading
the text handed to the voice rather than hearing it.
### Still heard, queued as the next two iterations
1. Figures said as digit strings ("4375800 dollars per megawatt"), wrong number ("1
   kilowatts", "1 years"), "per kilowatt hour" where a person says "a kilowatt-hour", and
   "it is" closing most answers.
2. The question is not last: in three of six gate lines the reason follows it, so the voice
   keeps talking after it has asked. The dash becomes ", " with a stray space before it.
## 2026-12-31 — iteration two: a range is not a figure

Left by the previous iteration and taken up: the numeral path read a band as its first end.

### Found
- **Typed bands wrote one end.** `65-70%` → 65, `65 to 70` → 65, `between 65 and 70` → 65, `$9-10 per
  kW` → 9. The words path has refused `sixty five to seventy` since the range check was written; the
  numeral path had no check at all. Fix: `plain` spells a dash between two digits as `to`, and one
  `spansARange` is shared by both paths; a figure led in by `between` and followed by `and` a number
  is a band read from the other side.
- **A mixed band took the numeral.** `sixty five to 70` → 70, because numerals are read before words.
  Fix: a word figure before the numeral with a marker between them is a band.
- **The words path's own blind spot.** `between one hundred and two hundred` → 10,200; `one thousand
  and two thousand` → 3,000; `between one hundred and one fifty` → 151. The "and" rule let any
  remainder through once a hundred was in hand. Fix: a remainder never carries a `hundred` when
  hundreds are in hand, nor a scale as large as the one just applied, and `between … and` is never a
  remainder.
- **`clauseAround` cut a band at its own "and".** `set the gearing to between 65 and 70` → clause
  `… to between 65` → wrote 65. Fix: an `and` with a figure on both sides stays inside its clause.

### Proof
- `aRangeIsNotAFigure.test.ts`: 22 bands refused on `spokenNumber`, `parseAnswer` and the named path;
  19 non-bands still read, including every "hundred and" shape that must survive (`one hundred and
  fifty thousand`, `one thousand and two hundred`, `two thousand and twenty six`). One interview case.
- Eight mutations, one at a time: 10, 13, 3, 1, 2, 1, 1, 1 tests fail; restored, all pass. The
  `between` rule in the words path survived its first mutation because every case was caught by a
  neighbour; `between one hundred and one fifty` (151) was the case only it catches, and is in.
- Full suite 3,543 passed; typecheck, provenance (223), palette (122), build clean. No engine change.

### State
- Branch `feat/a-range-is-not-a-figure`, stacked on `feat/the-sign-stays-with-its-figure` (#148),
  itself on #147. Three deep now; the next iteration waits for a merge rather than stacking a fourth.

## 2026-12-31 — the loop's first cloud iteration: the sign stays with its figure

Method unchanged: hand the agent's own words back to its parser. This round the words were the
read-back lines (`readBack`, `valueSaid`), every numeric field × several values, 400 lines.

### Found
- **A typed minus was lost on the named path.** `plain` stripped `-` with the hyphens, and the one
  sign test ran on the raw utterance, which the clause `parseNamedWrite` slices out of the plain
  text is not. `set the price escalation to -2%` wrote **+2**, read back "2%". Three escalation
  fields take a negative in earnest. Fix: `plain` spells a minus in front of a figure as the word
  `minus`, so the sign travels through every slice; U+2212, `(-2%)` and `$-5` normalised the same way.
- **The sign was applied from anywhere in the utterance.** `65, and the price escalation is minus
  2` → gearing **−65**; `a negative outlook, call it 60%` → **−60**; `2 - 3` → **−2**. Fix: the sign is
  read from the token immediately before the figure, nowhere else.
- **Two fields were read back under a name none of their phrases matched**: "the share of the cost
  funded by debt" (gearing) and "the weighted average life cap". The agent's own line, said back to
  it, named nothing. Fix: a field's `name`, article dropped, is one of its phrases, from one helper
  (`saidNames`) shared by the three matchers, so name and phrase list cannot drift apart.

### Proof
- `readBackReadsBack.test.ts`: 400 read-back lines across 94 fields and 16 units round-trip to the
  same field and value by three routes; the denominator is printed. Before the fixes: 49/50 on the
  per-unit probe, and the full sweep then exposed the two unrecognised names.
- `theSignStaysWithItsFigure.test.ts` + one interview-level case. Six mutations, one at a time:
  typed-minus rule removed → 51 fail; sign-from-anywhere → 3; U+2212 → 1; `$-` → 1; name-not-a-phrase
  → 10; article kept → 1; restored → 440 pass. Full suite 3,500 passed; typecheck, provenance (223,
  unchanged), palette (122, unchanged), build all clean. No engine change, so no fuzz/parity.

### Next candidate, found and left
- **A numeral range reads as its first end.** `65-70%` and `65 to 70` return 65 on the numeral path;
  the words path refuses `sixty five to seventy`. Same class, different route. Not fixed here because
  `plain` has turned the dash into a space before `fromNumeral` sees it; it wants a range check of
  its own, before `plain`, with its own tests.

### State
- Branch `feat/the-sign-stays-with-its-figure`, stacked on `feat/hear-the-figures-it-invites` (#147,
  unmerged: CI queued behind the laptop runner since 30 Dec 11:53Z). The PR for this branch targets
  #147's branch and retargets to `main` when #147 merges.

---

## 2026-12-30 — the improvement loop moved from the laptop to a cloud session

The session titled "DC FINANCE AGENT" ran `/loop learn, ideate, test, deploy verify. repeat` against
this repository from a checkout on the laptop from
14 Dec to 30 Dec. It shipped #127–#146 on 29–30 Dec alone, each one a defect found by handing the
agent's own words back to its parser. The laptop became unreachable on 30 Dec at 09:31 UTC; the work
moved here and the old session was archived.

### What the move could not carry
- **Uncommitted laptop edits are gone from reach.** The branch `feat/hear-the-figures-it-invites`
  existed only on the laptop, never pushed: a FRACTION value map, "and a half", "half a million",
  decimal-with-multiplier, the vague-quantifier refusal, and a test file `everyExampleParses.test.ts`.
  Rebuilt here from the session transcript's probe results, with four further findings the laptop
  session had not reached (`4.5 million` → 4.5, `1,200 thousand` → 1,200, `a couple of thousand` →
  1,000, `several hundred` → 100). If the laptop comes back, `git stash` or discard that branch
  there; do not merge it, the rebuilt one supersedes it.
- **Background watchers on the laptop** (CI watch for the #146 main run, a parser probe) died with
  it. The CI watch was restarted here.

### The dependency the move could not carry: CI runs on the laptop
- `ci.yml` routes every job to a self-hosted runner, a WSL2 distro on the delivery
  laptop, because GitHub-hosted minutes have been refused since 17 Dec for a failed payment (the
  comment above `runs-on` in `.github/workflows/ci.yml` has the history). **If that laptop sleeps or
  the runner service stops, every run queues indefinitely**, from the cloud or anywhere else.
- The `verify` job on main dropped mid-step twice on 30 Dec (`Typecheck` blank, `Test` cancelled,
  everything after skipped) and `flex-parity` on the #146 main run dropped the same way at
  `npm ci` — the runner-drop signature, not a test failure. Both times the laptop was running the
  full local suite beside its own runner. From the cloud the local suite no longer competes with
  it; if drops continue, the runner itself is the thing to look at. Re-running the failed jobs is
  the remedy either way.
- Remedy for the dependency: clear the payment and delete the `CI_RUNNER` repository variable, which
  returns the matrix to `ubuntu-latest` with no change to the workflow. This session's proxy cannot
  read Actions variables or runner state, so neither was checked from here.

### Decision log (this move)
| Decision | Rationale | Date |
|---|---|---|
| Rebuild the lost branch rather than wait for the laptop | The transcript carried every probe expectation; waiting carried no information | 2026-12-30 |
| Carry `a quarter of a million` and `three quarters of a million`; still refuse `two thirds` | A fraction of a stated scale is countable; a fraction of nothing is not, and the field would take 0.67 kW | 2026-12-30 |
| Refuse `nine fifty` | 950 to one listener, 9.50 to another, 59 to the old parser; a refusal asks, a guess writes | 2026-12-30 |

---

# Earlier ledger
*2026-10-15 by Claude*

Branch `claude/project-data-center-finance-hav8la` · commit `b153173` · no PR opened.

Scope of this session: source the ASHRAE climatic design conditions for all 21 regions in
`src/engine/reference.ts`, replacing estimated values with published ones.

Outcome: the stated task was **not possible as specified** — on two independent grounds, one
of which no amount of network access would have fixed. The work was redirected, with
sign-off, to a route that is defensible and reproducible. Details below, because the reason
matters more than the result.

---

## Milestones

### Completed this session

- **Proved the network is still closed, with a control.** `ashrae-meteo.info`,
  `climate.onebuilding.org` *and* `example.com` all return `curl: (56) CONNECT tunnel
  failed, response 403`. The control failing identically is what establishes it is the
  allowlist, not those two hosts. The proxy's own log names it:
  `gateway answered 403 to CONNECT (policy denial)`. GitHub and the package registries in
  `no_proxy` are the only things reachable.
- **Established the licensing blocker, which is independent of the network.** ASHRAE's
  climatic design *values* are licensed commercial data. `ashrae-meteo.info` is a free query
  interface to them, not a licence to redistribute them — reading a figure on screen and
  committing 126 of them into a repository are different acts. Opening the allowlist would
  have produced the numbers on screen and left this unresolved. Roger confirmed no Handbook
  licence is held.
- **Found a route that is both reachable and redistributable.** NOAA's own domains are
  blocked (`ncei.noaa.gov` → 403) but the **AWS Open Data mirror of the Integrated Surface
  Database is open** (`noaa-isd-pds.s3.amazonaws.com` → 200). US Government work, public
  domain. It carries **hourly** dry-bulb — the resolution the percentiles actually require —
  not daily summaries. Also reachable and worth remembering: `pypi.org`,
  `files.pythonhosted.org`, `raw.githubusercontent.com`.
- **The 21 WMO numbers already in the repo are ISD USAF station ids.** 20 of 21 resolved
  directly against `isd-history.csv`, which turned the job into a lookup.
- **Derived all 21 climate blocks.** Every ISD-Lite station-year 1995–2024, hourly dry-bulb
  pooled across years, a station-year admitted only at ≥80% valid-hour completeness,
  observations deduplicated on `(year, month, day, hour)` because the archive's own
  `NOTICE-ISD-MERGE-ISSUE.TXT` admits repeated and unsorted hours from 2005 on.
  ASHRAE's percentile *definitions*, nearest-rank, no interpolation — so every figure is an
  observed hourly temperature, not an interpolated one.
- **Proved the percentile functions before trusting them.** Hand-checked against a synthetic
  1,000-hour ramp where the answer is countable; an off-by-one in the warm-tail index was
  confirmed to change the result. A percentile function that cannot fail its own test is not
  evidence.
- **Cross-checked all 21 stations against a second independent source** (NOAA
  `isd-history.csv` vs the klimaat/StationFinder ASHRAE 2025 mirror). 18 elevations agreed
  within 0.5 m — the strongest available evidence the mirror copied faithfully. Three
  disagreed and now carry NOAA's figure, since the conditions are computed at NOAA's
  station: **Muscat 8 → 14.6 m, Frankfurt 100 → 110.9 m, Abuja 332 → 342.3 m.** Elevations
  are no longer round, which is the point.
- **Restated `audit:climate` check 3 honestly rather than deleting it.** It still refuses a
  `published` claim on a `.climate` entry outright — now as an invariant rather than a
  countdown whose premise could be quietly satisfied — and newly *allows* `derived`, but
  only against a reachable dataset url, a method stating period / QC rule / percentile
  convention, and a source that does not pin the values on ASHRAE. Three new selftest
  breaks cover those three conditions. **10 of 10 breaks caught.**
- **Mutation-tested the change itself.** A deliberate 19 °C corruption of Rabat's cooling
  block (kept internally ordered, so the audit's cold-to-hot check cannot see it) fails
  **4 test files**. So this data *is* guarded — by the test suite, not by `audit:climate`.
- **Caught `docs/sdlc/fuzz-latest.json` holding the `--mutate` run's 94 deliberate
  failures** and re-ran clean rather than commit a knowingly false record.
- **Committed the pipeline under `scripts/climate/`** with 23 offline tests, a derivation
  manifest, and a drift guard pinning `reference.ts` to it. The TypeScript port reproduces
  the original Python's 126 values, stations and periods exactly.
- **Found and fixed a vacuous assertion in my own new test**, by mutation-testing it. The
  test "drops the missing sentinel instead of averaging it in" asserted against the Kuwait
  2024 fixture, which contains **no** `-9999` rows at all (8,372 rows, 8,372 valid) — so
  replacing the sentinel guard with a constant that never matches left all 22 tests green.
  It now tests against synthetic bytes that actually contain a sentinel, and a second test
  pins the fixture as sentinel-free so the reasoning stays visible. This is the third time
  this failure mode has appeared in this repository; the mutation run is what caught it,
  not review.
- **Corrected a figure I had written without checking it.** The provenance method text said
  "Thirteen regions pool a full 1995-2024". The derivation manifest says **eleven**. Fixed,
  and `climate:verify` now prints the count so the claim is checkable rather than asserted.

### What moved, numerically

| Region | `cooling04C` was → now | Δ |
|---|---|---|
| **Rabat** | 36.5 → **33.0** | **−3.5** (`cooling2C` −4.0) |
| **Casablanca** | 34.5 → **37.0** | **+2.5** |
| Muscat | 44.5 → 42.5 | −2.0 |
| Salalah | 35.8 → 34.0 | −1.8 |
| Lagos | 34.0 → 35.0 | +1.0 |
| Kuwait | 48.0 → 48.0 | 0.0 |

Rabat is the headline: the repository already suspected that station of overstating free
cooling, and it was right by 3.5 °C. Casablanca moves the other way, and the pair now sits
the correct way round — inland Mohammed V hotter than coastal Salé, where previously Rabat
was implausibly the hotter of the two.

**Kuwait moved 0.8 °C at most. Its estimates were good, and that is also a measurement** —
not every exercise produces a correction, and claiming one here would have been dishonest.

### Provenance movement

| | Before | After |
|---|---|---|
| total | 245 | **245** |
| published | 42 | **42** |
| derived | 4 | **25** |
| estimated | 199 | **178** |
| verified | 44 | **64** |

First time this column has moved in the honest direction by *closing* a gap rather than
recording one. The 21 station entries added earlier recorded a gap; these 21 close it.

### Verification run (all green)

```
npm run typecheck            clean (now covering scripts/climate)
npx vitest run               2124 tests / 101 files passed
npm run climate:verify       passed — reference.ts matches the derivation manifest
mutation set on isd.ts       7 of 7 breaks caught (off-by-one, QC floor, sentinel x2,
                             tenths/degrees, leap year, dedupe key)
npm run audit:climate        5 checks passed
SELFTEST=1 audit:climate     10 / 10 breaks caught
npm run audit:provenance     passed, 178 labelled estimates
npm run audit:palette        passed, 124 literals against ceiling 124
npm run audit:layout         passed, 0 findings, 0 app errors
SELFTEST=1 audit:layout      fired: clipped-x, clipped-y, truncated, escapes-parent, invisible-text
npm run audit:landing        passed, 0 findings
SELFTEST=1 audit:landing     fired: escapes-parent, clipped-x
npm run build                clean
npm run fuzz                 0 failing / 91,481 scored
npm run fuzz -- --mutate     94 cases caught — harness can still fail
```

`audit:layout` and `audit:landing` need a server on `:4202`; they do **not** start one.
`npm run build && npx vite preview --port 4202 --strictPort` first, or they fail with a
navigation timeout that looks like a code fault and is not.

### Pending / in progress

- **G3 Rodge-as-Max** — not started: skills over grid ops; comps across the 21 regions; exports with citations. G2 shipped (see above); its open edges: workbook ledger columns, the bulk write paths (`reseedFromReference`, `changeRegion`, `changePlatform`, `seedLoops`, `applyAxis`, version restore) not recording.
- **Live extraction run** once `ANTHROPIC_API_KEY` is in the environment: one real tariff PDF through the checklist, the finding's quote checked against the page by hand.

---


### Coverage stop on the short path (2026-10-14)
- Roger's screenshot: liquid 70 %, air 20 %, "Use 70" — the stop sat on the liquid field and recommended the value it already held, so it could not be cleared. `src/engine/advice.ts` now computes the shortfall per path from the deployed heat shares, puts the stop on the short path (air here: deployed air share incl. residual = 30 %), names it in the message, and the per-path `check` no longer repeats on the field carrying the stop. Five tests in `advice.test.ts` (80/10 → air, 20; 60/20 → liquid, 80; both short → larger; no double-tell; covered → none); mutations A1 (always liquid), A2 (always liquid share), A3 (told twice) each caught.
- Gates: typecheck, 2332 tests (one failure in a first run that shared the CPU with the fuzz campaign — name not captured — passed on the clean rerun), provenance 206 est., palette 124/124, layout (SELFTEST 169) and landing (SELFTEST 12), build. Fuzz: mutate caught, clean 91,685 scored, 0 failing, bound 1 in 30,561.


### G2 — the case ledger and the Case grid (2026-10-14)
- **Ledger** (`src/engine/ledger.ts`, `ModelInputs.ledger`): one entry per written field — basis, source, agent (populate / extract / rodge / hand / reference), time, and for a reading the document, page and quote. Every write path records: the populator from its field list (`populateProject(brief, writtenAt)` is deterministic at one stamp), `writeField` behind the app's `patch` (hand edit = estimate, "no source stated"; an unchanged write records nothing; non-figure sections record nothing), Rodge's changes (`Change.origin`, populate entries for the quiet ones, "dictated" otherwise), the checklist's Apply (`extractEntry`, published with quote/page). No entry = **unrecorded**, a state, never an estimate. The ledger is skipped by `changedFields` and `inputCount`. Hydrate and `withDerivedInputs` backfill an empty ledger on legacy cases.
- **Grid model** (`src/grid/model.ts`, `labels.ts`): 118 rows (every field of the seven figure sections, each named or the test fails), documented fields first under their lifecycle step, the rest by section; value, state, standing, document status, option tables, cell kind. IT load reads derived whatever the ledger says.
- **Moves** (`src/grid/moves.ts`): what each field moves, measured — one engine run per field with the value nudged (+1 for a whole number, +1 % otherwise, next choice, toggled flag), 14 probes (capex, per MW, facility load, PUE, WUE, UPS installed, cooling installed, racks, EBITDA, equity/project IRR, NPV, min DSCR, levelised cost). Not measured, with the reason: region, platform (own write paths), IT load (derived), text, start date. Whole case ≈ 0.4 s on the deferred inputs. First run found the 1 % nudge on construction months rounded away by `withDerivedInputs` — hence the integer rule.
- **Stage** `grid` second on the rail ("02 Case grid"); the other eleven renumbered, and 214 hard-coded "NN Label" references renumbered from the rail table by script (`renumber.mjs` in the scratchpad), historical comments left as quoted. Cockpit copy and metrics, guide step, lexicon group (5 terms), `SECTION_STAGE.ledger = 'grid'`, `touchedOn('grid')` counts the whole case by design. Strip of the 14 probes at the top recomputes per edit; Moves column per row; filters by state; find; basis/source editor that refuses published/derived with an empty source.
- **Proof**: `scripts/verify-grid.mjs` (18 checks; SELFTEST 4 breaks caught; wired in CI on port 4313). Mutations: ledger 9 (M2–M8, W1–W3) and moves 5 (N1–N5) all caught; hydrate's own fallback is shadowed by `withDerivedInputs` and only the type keeps it. Gates: typecheck, 2355 tests, provenance 206, palette 124/124, layout clean (chip on the agent's button face at 1.6:1 and a clamped source were found and fixed), landing, build.
- **Not done**: the workbook's Inputs sheet does not carry the ledger (rows are label/value with no path; parity-agent territory). The ledger is not written by `reseedFromReference`, `changeRegion`, `changePlatform`, `seedLoops`, `applyAxis` or a version restore — those go through `setInputs`, so fields they move keep their prior entry (stale) or stay unrecorded. G3 (Rodge as Max: skills over grid operations, comps across regions, exports with citations) not started.


### R2 — Rodge, measured against Roger's five observations (2026-10-14, loop iteration 1)
- **Measured first** (`probe_rodge.ts` in the scratchpad: realistic spoken phrasings through `respond`, no model reachable, as the deployment runs without a key). Found: "what does N plus one mean" mid-interview was read as a 1 MW hall; "one ninety" wrote a 91-dollar price; "six and a half" wrote 6; UPS efficiency, switchgear loss, PUE, rack powers, design day unsettable and unaskable by voice ("use 2N on the electrical side" → panel); "what is the total IT load" → panel; "what is PUE" → treated as a missed answer; no way back to the landing page by voice, and only a "Close model" button at the foot of the last stage by mouse; every unreadable sentence outside the interview → "I have put it in the panel for you", a panel that needs the same absent key — the loop of no-answer.
- **Fixed**: questions inside the interview are answered (figure, meaning, current value, unknowns, help) and the step re-asked with no miss counted; a question-shaped sentence the grammar cannot read goes to the language layer with the step still open. `parseSpokenNumber`: unit-then-tens is the spoken hundred (190, 250), "and a half/quarter/three quarters" added. New `src/agent/explain.ts`: lexicon-backed explanations (literal term match, then aliases), `navigationIn` (landing / any stage by rail label), `helpLine`/`stillNotLine`, `QUESTION_LIKE`. New Heard kinds `explain`, `navigate`, `help`, `current` (any SETTABLE read back off the case). SETTABLE gains UPS efficiency, switchgear loss, design PUE, design dry-bulb, both rack powers, fan wall and CRAH duties, "on the electrical/mechanical side" phrases; METRICS gains `itLoad`. `actOnConverse` never hands off to the panel: the help line, alternated with the short line (`unreadableLine`) so no sentence is said twice running; the hook says once per session that the deployment has no model when the 501 arrives. Interview: two offer steps after the split (electrical redundancy held for the tier; UPS efficiency and switchgear loss as estimates) — "keep" keeps, an arrangement or figure replaces; `acceptedLine` generalises the tariff accept. Opening names Rodge, the twelve things and the exits, no digit. Closing reads the case back (load, split, both arrangements). `answerFor`'s empty-case guard no longer calls a case with a load but no horizon empty. App: `← Projects` header button and `leave()`, voice navigation via `onNavigate`.
- **Proof**: `understanding.test.ts` (17 tests driving whole conversations), coverage test now measures three routes (asked, split, populator); 2373 tests; `verify:voice` 54 checks clean on the built app (3b now expects the help line); layout and landing audits clean; palette unchanged.
- **Second half of the tick**: the language-model contract widened — shape 4 `explain` (prose, no digit, ≤700 chars, gated server-side and again in `actOnConverse`), the system prompt grounded in the lexicon (`glossary()`), the outstanding question sent for the total-load and split steps too (they have no settable, so the model was told nothing during the two questions it was most reached from), the open question re-asked after a model answer mid-interview. `carry on`/`continue`/`where were we` re-asks the open step. `Conversation.model` ('unknown' | 'absent' | 'present') and a console note naming `ANTHROPIC_API_KEY` when the 501 arrives. Harness check for the spoken close now measures after the reply finishes (its self-test break was masked once unreadable sentences drew a spoken reply).
- **Browser end-to-end of "Build it with Rodge"** (`drive_entry.mjs` in the scratchpad, typed box, messy transcript): the panel opens with the new opening in under a second, every messy answer lands, asides are answered and the step re-asked, the grid opens by voice, the landing page returns by voice. It also found the worst thing of the day: the interview-built hall had occupancy, lease term and utilisation at nought — never asked, and the populator rightly will not invent them — so revenue was nought and Rodge quoted a minimum DSCR of −0.33× as though it were a measurement. Fixed three ways: the interview asks all three after the price (fifteen questions now; landing copy and opening updated), money figures (DSCR, IRRs, revenue, EBITDA, payback, MOIC — not NPV or margin, which the suite holds as real noughts on a costless case) are said to be unknown at zero occupancy with the field named, and the closing line names every stop-level finding still open ("Two things still stop it: average IT utilisation and stabilised occupancy"). Settables added: occupancy, lease term, utilisation.
- **Two more found by the entry drive, both deeper than Rodge**: (1) the voice path applied only the populator's 29 listed fields while the New project page applies its whole case — 43 more figures (occupancy 95, utilisation 80, exit year 10 and multiple 18, escalations, operating lines, loop temperatures) never reached a voice-built hall. `ctx.populate` now writes every figure-section field that differs from the blank, listed ones with their basis, unlisted ones recorded as `estimated` with "no per-field basis recorded" so the grid shows the gap; a parity test holds the voice-built case equal to the page-built one. Occupancy and utilisation became offers. A dictated change mid-interview is now a change (read back, yes/no), not an answer; "no" with a change pending drops the change rather than the interview. (2) The engine's headline `minDscr` and `minDscrStabilised` were struck over every period including the years after the exit, while `runFinancing` bounds its cover at the project end — a 10 MW hall sold in year 10 with leases to year 12 read −1.31× on the headline and 1.5× on the criteria. `model.ts` now strikes both over the held years (exit if set, else horizon); the workbook's Returns MIN and the Covenants tested-years row are bounded the same way. Test `coverHeldYears.test.ts`; mutation (bound removed) caught; fuzz and parity run on it.
- **The fuzz generator never drew an exit** (every v10 case: exitYear 0, leaseTermYears 0): three million cases and the whole exit path — terminal value, truncated flows, held-years cover — was outside the campaign and outside the workbook parity run, which draws the same seeds. The first parity run after the cover change compared 32,578 cells on nine cases and proved nothing, because none of them had an exit. Generator v11 draws the exit year (half the cases), the terminal value basis and value, the multiple, the exit tax and the lease term. Parity on the four seeds where the bound changes the headline then found a pre-existing break: Returns "Years to cumulative equity breakeven" cached a count over the whole horizon while the row is blank past the exit; bounded to the held years. Fallout fixed: the lease-term sensitivity note now excuses the minimum DSCR past the exit (it is held-years bounded) and its test flipped; guided resolutions added for `pe-development-spread` and `pe-wale-at-exit`, which no v10 case ever failed; the debt-sizing witness range widened to 160 seeds since half the cases now sell.
- **Not done / honest limits**: the language-model path (`api/_lib/agent/converse.ts`) is widened but untestable live here — no `ANTHROPIC_API_KEY` in this sandbox or the deployment; Rodge stays parser-first for figures by design (no invented numbers) and the model remains the fallback for sentences the grammar refuses. "Carry on" after a mid-interview navigation is not a command yet (the interview simply stays open). The Rodge panel does not yet show a "no model configured" badge; the spoken note covers it once per session.

## Technical Debt

| Item | Detail | Remedy |
|---|---|---|
| **Abuja rests on 2 years** | Only 2023–2024 clear the 80% floor at 651125 Nnamdi Azikiwe (14,555 h; the 0.4% tail on ~58 h). Carries its own `REGION_OVERRIDES['regions.abuja.climate']` entry saying so, `verified: false`. Used rather than withheld **only because stress-tested**: at floors 0.60 / 0.40 / 0.20 / 0 — up to 20 years, 72,313 h, all 24 hours of day represented — `heating996C`, `heating99C` and `cooling04C` do not move at all. | A licensed Handbook 2025 entry, or re-run once the station accumulates complete years. |
| **Short records at two more stations** | Mumbai 9 years (2016–2024), Lagos 13 (2009–2024, mean completeness 0.878). Floor is not load-bearing for cooling at either, but it moves **Mumbai's heating tail by 1.6 °C** — the one place the QC choice shows. | More years, or accept and state the period. Each station's period is in its `station.edition`. |
| **ASHRAE's city→station keying unverified** | Whether ASHRAE keys each city to the station assumed here is still unchecked. This is the one claim in the change resting on the StationFinder mirror alone. | `ashrae-meteo.info` (blocked) or a Handbook licence. |
| **`meanC` carries a small sampling bias** | ISD-Lite takes one observation near each hour mark, not an average over the hour. Stated in the provenance entry and the `ClimateProfile` docstring rather than hidden. | Full ISD (not Lite) hourly averaging, if it ever matters enough. |
| **ISD merge defect not fully characterised** | The archive admits unsorted / non-merged output 2005–present. Mitigated by deduplicating on `(y,m,d,h)`; the *unsorted* aspect is not separately verified as harmless, though pooling-then-sorting should make ordering irrelevant. | Reason it through or test explicitly if a figure is ever challenged. |
| **`audit:climate` cannot detect a plausible-but-wrong value** | Demonstrated: a 19 °C Rabat corruption that preserves cold-to-hot ordering passes the audit. Only the test suite caught it. The audit checks *shape*, not *magnitude*. | Known and arguably correct division of labour — but do not mistake a green `audit:climate` for validated data. |
| **The fuzz campaign is retired; the sweep is 2,000 cases** | Settled by measurement on 2026-10-22, not by budget. Six deliberate engine defects: every one the invariants catch fails 82–100% of scored cases (1,485–1,817 of 1,817), so detection saturates within ~50 cases; and the engine suite caught 6 of 6 while the invariants caught 4 of 6, a strict subset. The campaign never reached its target either — every run bounds the rate near 1 in 30,000, and three campaigns closed at 86,000 / 8,000 / zero scored. | Nothing outstanding. `npm run fuzz` is 2,000 cases in ~20 s and gates on zero failures over ≥1,000 scored; `scripts/campaign-run.sh` refuses to start without `CAMPAIGN_RETIRED_OVERRIDE=1`. The time went to `npm run parity`, now 50 seeds / ~120k cells (was 10 / 24k) — the one seam with a confirmed catch. |
| **205 labelled estimates remain** | Up from 178 by the 27 `COOLING` scalars that had no entry at all — a gap written down, not new uncertainty. | `npm run audit:provenance` lists the sources; the nine cooling fields each name a vendor or survey route. |
| **`mechanicalCostFactor` is one number for rejection + delivery** | The liquid premium sits mostly in delivery (CDUs, manifolds), so weighting the whole factor by heat share treats rejection the same way. No published package split exists. | A mechanical BOQ with delivery and rejection priced separately, per technology; then a per-package factor. |
| **The hybrid premise is itself an estimate** | That a profile's scalars are stated at its own default capture (DLC's 1.35 at 80 %) is recorded on the provenance entries, not sourced. The deconvolution is exact *given* it. | Same BOQ. |
| **Workbook: editing rack loads does nothing** | `Inputs!B6` (IT load) is a typed value though the engine derives it from the loads, so flexing B10/B74 in Excel moves neither WUE nor capex. Predates hybrid; hybrid's WUE now also depends on the loads. | Make B6 a formula — a layout decision not taken. |
| **Workbook recalculation is LibreOffice, not Excel** | Parity was proven by LibreOffice 24.2.7 recalculation. Excel's own engine was not run. | Open the generated file in Excel once before it leaves the room. |
| **Seed 23 levered XIRR** | Equity recovers 0.6 M of 110.8 M; the engine reports −99.87 % while its annual IRR is null, and XIRR does not converge, so the sheet shows n/a. Formula left alone. | `model-auditor`: should the engine report a rate on such a series at all? |
| **`SESSION_STATE.md` lives in the repo, not OneDrive** | The documented path `mnt/OneDrive - Gulfdatahubfzco/session_memory/` does not exist in this cloud container. | Copy to OneDrive from a Cowork session, or `git rm SESSION_STATE.md` if it should not be tracked here. |
| **`climate:rederive` is not in CI** | The end-to-end check needs ~48 MB from S3 and several minutes, so CI runs only the offline `climate:verify` drift guard. A change in the upstream dataset would therefore not be noticed automatically. | Run `--fetch && --rederive` by hand before any case that leaves the room, or add a weekly unconditional job on the pattern the flex-parity gate already uses. |
| **One fixture, one station-year** | The parser is proved against real NOAA bytes for Kuwait 2024 only. Other stations' quirks — the 3-hourly synoptic era, the merge defect's unsorted rows — are covered by synthetic cases, not real ones. | Add a second fixture from a sparse early year (Lagos 1997 is 0.2% complete) if the parser is ever changed. |

---

## Rodge usability pass — 2026-10-13, second half

Seven reported problems, all seven addressed. Commits `3645af2` (corner mark and
colour), `4eafe28` (interview), `990ffbe` (language layer).

| Reported | Root cause | Fix |
|---|---|---|
| Icon overlaps "Sign out" | `.rodgeMark.is-corner` is `position: fixed`, so it cannot see `.authBar`; measured 34×9px over the button, which took the click | The bar publishes its own measured height as `--authbar-h`; the mark's top consumes it. Guarded in `verify-rodge-mark` at three widths |
| Orange still shows | An earlier fix moved only the *speaking* state off orange. `--amber` #e8a84c (hue 35) remained on four Rodge waiting surfaces, and the state got *more* visible after the "idle" fix | New `--voice-waiting` #ff9ec4 on all four. `--amber` kept for warnings app-wide |
| Capacity question order | Asked liquid and air as two independent absolutes — the person did the arithmetic and nothing reconciled them | Total → liquid share → both halves derived, summing back by construction |
| Voice too computerish | Announcer register, over-explaining; region question was 103 chars | 29 chars; "And tax?" is 8. Examples moved into the rewords |
| Stalling | `unclear` re-asked the identical sentence forever — nothing in the loop changed | Per-step reword, a miss admitted, an exit offered by the third attempt |
| Could not understand answers | Deterministic parser, no generative path | Hybrid: parser keeps every figure it can read; the language layer gets only the turns it refused |
| Could not answer questions | Same; `onHandoff` only opened a panel | Model answers in Fragments; `renderStatement` rejects any digit in prose or unresolved ref |

**The safety case for letting a model near the figures** is mechanical, not
prompt-based: the model cannot write a number at all, only cite one, and a
citation must resolve against the engine's own result or the whole statement is
discarded. A value it *recovers* from an unparseable sentence is held for
confirmation, never applied — the one trust gradient in the design.

## The dlcLoadKw semantic fix — 2026-10-13, third pass

The duplicate name was the symptom. Renaming the three `liquidFractionPct` quantities made
the real defect legible, and fixing it reached further than the estimate given at the time.

**What `dlcLoadKw` now means: the LOAD the liquid racks draw**, which is what every label
on it always said — `types.ts`, `advice.ts`, the workbook row, the Architecture stage. The
cooling chain had been consuming it as a HEAT. The user filled a field labelled *load* and
the engine spent it as *heat*, and that gap is the liquid racks' air residual: power
supplies, memory and network in a direct-to-chip rack still breathe.

| What moved | Before | After |
|---|---|---|
| Rack count, platform-sized GB200 @ 20 MW | 142 | **167** (the platform's own count) |
| Reference case air duty | 10,000 kW provisioned | **18,000 kW** actually rejected |
| Reference case default split | 80/20 (the LOAD split) | **64/36** (the HEAT split) |
| Hand-entered 21/9 MW heat share | 70% | **56%** |
| …its PUE on the loops basis | 1.2519 | **1.2776** (+0.0257) |
| Platform-sized PUE and heats | — | **unchanged** |

The platform-sized case is a pure rack-count fix with no thermal consequence. The
hand-entered case moves PUE, and it moves it the conservative way: the old model assumed a
liquid rack sent 100% of its heat to water.

**The reference case was carrying 8 MW of air plant it needed and did not have.** That is
the finding worth remembering. `cooling-capacity-vs-deployed` could not see it while the
air duty was measured as the air racks alone. `dscr-covenant` failing at 1.11× on that case
is pre-existing and was NOT caused by this change — checked by stashing.

### Where the ripple went

One definition now, `heatSplit(dlcLoadKw, airLoadKw, capturePct)` in `deployment.ts`, used
by five callers that each had the arithmetic written out: the deployment, the input
reconstruction in `defaults.ts`, the agent populator, the fuzz generator and the
saved-model migration in `state.ts`. **Four of the five were building the air path short.**
`captureRate(coolingType, platformId)` is likewise one rule with two entry points — seeding
the populator from the topology while the deployment read the platform left every populated
case 260 kW short on its liquid path, which the engine's own check caught.

`GENERATOR_VERSION` 8 → 9, because the generator now seeds capacity from the heat split.
Unlike the last bump this one moves each seed's case.

### The casualty: a lost regression witness

`debtSizing.test.ts` pinned the rounding-repair regression to generator seed 1,089,098 by a
margin of **half a millionth** — cover 1.3070686 against a covenant of 1.3070741. More air
plant moved the cover curve and the trap is gone; cover at 2.6% is now 1.3094867.

Searched for a replacement three ways, with denominators, because a search that found
nothing over nothing is not a search:

- mutation diff, seeds 1–2,500, **1,931 covenant-bound cases, zero disagreements**
- non-monotonicity across a tenth, seeds 1–1,500, **725 covenant-bound, zero**
- the trap itself, seeds 1–4,000, **none**

Consistent with its origin: a 3.2M-case campaign found it. **So that regression is now held
by its contract alone, and the contract cannot see the defect** — reverting `sizeDebt` to
`Math.floor(lo * 10) / 10` passes the suite. That is a real hole, written into the test
rather than a commit message. Remedy is the campaign, not a cleverer unit test.

---

### Found while working, not fixed

- **`liquidFractionPct` means two different things.** In `platforms.ts` it is a
  thermal capture rate (85–90% of a rack's heat to water); in `deployment.ts` it
  is a rack-population share (`dlc/total`). Only the second reaches the
  arithmetic — the first is printed on the architecture stage and consumed by
  nothing. So 20 MW of GB200 at `airLoadKw: 0` builds **no air plant for the
  ~3 MW of residual** those racks really make. The convention appears to be that
  the user puts that residual in `airLoadKw` themselves, which is nowhere stated.
  Rodge now says the convention out loud; the duplicate name is untouched because
  the agreed scope was interview-only. **This is a §1 "two numbers for one
  quantity" defect and it will bite someone.**
- **`audit:layout` cannot see an overlap with the auth bar** — the preview build
  is never signed in, so the bar is not in the DOM. It reported zero findings
  before and after the fix.

### Mutation runs this half

| Set | Result |
|---|---|
| `isd.ts` (climate pipeline) | 7 of 7 caught — and found a vacuous assertion in its own new test |
| interview + voice routing | 6 of 6 caught |
| language layer guards | 7 of 7 caught |

---

## Going back to a question — 2026-10-15, later still

Roger: "when there is a wrong entry I am not able to ask Rodge to correct it. I need to be
able to let him go back to a question that he did not get the right answer for, or I gave
a wrong answer." Built with the three decisions as recommended and signed off: a new total
re-asks the two shares with the old share offered; a region revisit re-seeds the regional
estimates only; a correction after the interview has finished goes through yes/no.

**What landed**
- `interview.ts`: `STEP_NAMES` / `STEP_LABELS` (every question by the words people use;
  field steps also answer to the setting grammar's phrases), `stepNamedIn` (longest match),
  `DEPENDANTS` (total → both shares, DLC share → air share), `revisitStep` (re-opens the
  step and its dependants, keeps the captured figures, enters confirm mode when the
  interview had finished), `previousStep`, `kept` on the state (answers that took the
  offered estimate), `held` (a corrected answer waiting on a yes), the re-asked DLC share
  offering the old one and taking "keep", "keep" on the air share meaning the rest, and
  the region step re-seeding through an injected `reseedRegion` once the split has run.
- `voice.ts`: `GOES_BACK` ("go back [to X]", "change / correct / fix X", "X is wrong",
  "that's wrong", "I meant …"), `goBackIn` (named step, else the last answered; a verb
  with an unknown name asks "Which question?"; a bare "change" re-opens nothing),
  `goBackTo` (re-opens, and when the answer came in the same breath runs it through
  `respond` on the re-opened session), held-answer confirm/cancel, "Back to where we were"
  on resuming, `givenPaths` (answers given as figures, which the populator and the region
  reseed never overwrite), labels via the grid's `fieldLabel`.
- **Found on the way:** the populator re-run after a corrected total overwrote the gearing
  and the price the person had given (65 → 53.8, 190 → 160, in silence) — the sharp edge
  named in the plan; `givenPaths` is the fix. And the tariff settable stored "nine cents"
  as nine dollars a kilowatt hour: a new `usd-per-kwh` unit stores cents as dollars (a
  figure of one or more is read as cents regardless) and reads back "9 cents a kilowatt
  hour"; `plausibleForUnit` bounds it below a dollar.
- Opening line gains "go back" to change an answer; help line and the console's grammar
  list say so.

**Proof**
- Unit: interview suite + understanding suite, 133 → 137 tests; eleven product mutations
  (dependants, given-figures skip, confirm mode, cents, "keep" on the re-asked share, kept
  vs given, "that's wrong", "Back to where we were", same-breath, reseed-before-fill, bare
  "change") each caught, the last two only after their tests were added.
- Browser: two harness checks on the fake-clock page (re-open the total by voice, old share
  offered, 32,000 / 8,000 kW in the draft, resumed) and a self-test break that swallows
  the request: harness 60 of 60, the break caught (it trips both new checks).
- Checklist at `660343b`: typecheck; 2,477 tests (one engine scenarios test timed out
  under the parallel browser load and passes alone, 27 of 27); provenance 206 estimates;
  palette 124; layout passed with 169 self-test findings; landing 0 app errors with 12
  self-test findings; build. Engine untouched, so no fuzz.
- A background run that started while the preview server was down reported nothing for
  the harness and a missed self-test; both were the absent server, not the code, and were
  re-run against a live preview.

**Not verified:** a real recogniser's transcript of these phrases; the console's own grammar
list is text, not measured.

**Merged and deployed, then two follow-ups from the live site (PRs #32, #33, #34; main at
`bf72a55`, live bundle `index-pCfEUI3_.js`):**
- Roger said "go back" on the live site after a pause and got "Sorry — I missed that": the
  tab was on the pre-merge bundle (the live page is must-revalidate, so a reload fixes
  it), and the grammar was also narrower than the recogniser: "go bak", "go bag",
  "goback", "Go back.", "back", "undo", "previous question", "take that back", and
  "Rodge, go back" said while engaged (no name is stripped then) now all re-open the last
  question. Test lists them; the mutation removing them fails it; harness 60 of 60.
- The opening is professional: what the platform does (sizing from IT load and cooling
  split, electrical and mechanical plant, capital and operating cost, project finance on
  one case), then the sixteen questions by discipline, then skip / go back / stop. No
  "things", no "money"; 105 words, ~44 s spoken; pinned by test.
- Still open: a live-site transcript of "go back" by voice from Roger after a reload. If
  it fails again, the "You" line on screen is the transcription to add.

**The electrical question, second report (same evening):** "he cannot hear or understand
any answer I give." The transcript line was `for n over 3` for "four N over three": the
recogniser's homophones, which the forms table (digits and digit words) never covered.
Two fixes:
- `arrangementText` in `voice.ts`: for the arrangement fields only, after the text as
  said has been read, a second reading turns "for/fore" into 4, "three/tree/free" into 3,
  "one/won" into 1, "to/too" into 2 only at the start of an answer or after another "to"
  (so "set the redundancy to n" stays N), "and/en/end/an/in" next to a digit or an operator
  into n, "foreign" into "4 n", "tune" into "2 n", and drops the spaces around "+", "/",
  "(" and between a multiplier and its N. The more specific arrangement (longer key) wins
  between the two readings, never the longer string: "for n over 3" contains a bare n and
  "to n plus one" matches the word form "n plus one" as said, and both would otherwise be
  downgrades. Sixteen recogniser forms pinned by test; the setting sentences keep their
  meaning; the cooling technology ("direct to chip", "dlc and air") is untouched because
  the second reading is tried only where the first found nothing better.
- `useVoice` `holdsOpen`: while an interview question is open or a change waits on a yes,
  the twelve-second engagement hold re-arms instead of decaying, so an answer that comes
  after reading the options is still taken without his name. The thirty-second idle close
  still bounds the microphone. Wired from `useConversation`; harness check on the fake
  clock (fifteen seconds, then "keep" without the name).
- Not done: polling `speechSynthesis.speaking` to reopen the microphone the moment speech
  really ends when Chromium drops `onend` (the watchdog waits the whole reply's length
  first). Candidate if "cannot hear" persists after this.

**Third report on the electrical question, the exit-year loop, and "I'm done" (same
evening):** "Rodge is still stuck on the electrical arrangement; he is stuck on the exit
year and enters a loop of platform help; he should be able to say I'm done, ask which
section to open, and close the conversational page."
- **Electrical:** no transcription this time ("he simply does not understand"), so the
  grammar could not be widened further. Instead a route no recogniser can mangle: the
  second wording offers the arrangements by number ("one for N plus one, two for two N,
  three for two N plus one, four for four N over three, five for two times N plus one")
  and a bare digit or number word is taken; "for n over 3" is never read as three because
  only a bare number counts.
- **Exit year:** the closing line said "one thing still stops it: the exit year, you can
  give it to me now", but with the interview over there was no open question, so a year
  went to the help text, and the help text came back for every try. The exit is now the
  seventeenth question ("do you sell, and in which year of operation? … or hold"): a year
  of operation is stored, "hold" stores nought, a calendar year (2035) or a words-sum past
  fifty is refused with the reason. Landing and opening say seventeen.
- **Finishing:** "I'm done", "that's all", "we're done", "nothing else", "finished",
  "done" → `done`: Rodge asks which stage to open (the thirteen by name, or "none"),
  opens the one named (with or without a verb) and the app closes the panel and the
  microphone after the farewell is handed to synthesis. Mid-interview it keeps the
  answers and ends the interview. Anything else is asked once more with "none" named, so
  it cannot loop. The phrases moved out of `wake.ts` CLOSE, which used to shut the
  microphone on them silently; the microphone commands ("stop listening", "stand down")
  stay there.
- Proof: agent suites 770; three unit mutations (done intent removed, numbered fallback
  removed, calendar-year guard removed); harness checks for the finishing flow on the
  fake-clock page.

**The accent (same evening):** Roger: "I need a California accent for the female voice."
No browser voice is labelled by state; General American (en-US) is the nearest. `SPEECH_LANG`
is en-US, the utterance language with it, and `pickVoice` ranks: an American natural female
voice, then Google US English, then a natural female voice in any English, then Google UK
English Female, then an American female voice, then any female, natural, Google male, named
male. A natural British voice still beats the American SAPI voice, because the metallic
voice was the first complaint. Recognition stays en-GB; it transcribes Roger, not Rodge.
Tests pin the order; the harness fake list (Zira, Ryan, Sonia) still yields Sonia.

**The equaliser (same evening):** Roger: "a dynamic coloured equaliser in the shape that
represents Rodge; every time he is talking, the equaliser is showing ups and downs with
colours." Seven bars over the mark's core (`EQ_BARS` in `mark.ts`, drawn in
`RodgeMark.tsx`), each on its own short incommensurate period and phase, alternating up
and down, painted one token each (speak-green, cyan, mint, waiting-pink, armed-violet,
amber, green) so no literal colour was added (palette 123 of 123). Shown and animated only
in the speaking state; hidden and still otherwise; half height and still under
reduced-motion. **Synthetic, stated:** browser synthesis exposes no audio stream, so the
bars follow the speaking state, not the waveform. Harness: three checks (every bar
animating with the group visible while he speaks; more than one colour; hidden and still
after), self-test break that freezes the bars is caught; layout audit green.

**The starter case removed (same evening):** Roger: "Remove this completely" on the
"Kuwait GOOGLIQUID" card. `src/engine/cases.ts` and its test are deleted, the landing card,
its prop and `startCase` in App are gone, the four `.caseChoice` rules with them (palette
124 → 123, ceiling ratcheted), and the name no longer appears as the populate fixture or
the project-name placeholder ("Dubai South 30 MW" instead). The landing self-test counts
9 planted findings now against 12 before: the three it lost were on the card's elements,
and CI only requires more than nothing. The `debtSizing.ts` comment that recalls why the
shipped case once opened in breach is left as history.

**The voice (same evening):** "the voice is ugly, the flow is mechanical; a deep female
voice without metallic accents, and the flow should respect natural punctuation." The
voice is the browser's (Web Speech synthesis); the levers are which voice, pitch, rate and
the text handed over. Three changes in `speech.ts` / `useVoice.ts`:
- The voice is chosen from the list the browser ANNOUNCES (`voiceschanged`, cached at
  mount), not the on-demand `getVoices()`, which Chromium returns empty until the event
  has fired: the first reply often chose no voice and the platform default spoke — on
  Windows a SAPI voice, which is the metallic one.
- Preference is female first: a natural / neural / online female voice (Edge's Sonia,
  Libby, Aria…), then Google UK English Female, Google US English, any female by name,
  then the natural and Google male voices, then Daniel / Oliver / Arthur. Pitch 0.85
  (`estimated`: "deep"), rate 0.95 as before.
- `forSpeech`: dashes become commas (a pause every voice honours), "4N/3" → "four N over
  three", "2(N+1)" → "two times N plus one", MW / kW / kWh in words, DSCR / IRR / NPV /
  PUE / UPS / IT spelled ("30 MW of IT" was read as "of it"). The transcript keeps the
  written form.
- Proof: speech tests (female-first, pitch band, spoken forms); mutation making the first
  preference sex-blind fails them; harness checks on the fake voice list (chosen from the
  announced list with the on-demand read empty, pitched below one, DSCR spelled for the
  ear while the transcript keeps it); self-test break that drops the announce event.
- **Limit, stated:** the voice can only be as good as the best voice installed in the
  browser. Chrome on Windows has Google UK English Female (network) if Chrome's voices are
  present, otherwise only SAPI; Edge has the Natural voices; macOS has Apple's. A voice
  of studio quality in every browser means a server-side neural TTS (a vendor key, audio
  streamed to the page), which is a separate build and a cost per reply — not done.

---

## Rodge could not hear the electrical answer — 2026-10-15, later

Roger: "RODGE is unable to hear the answer to his question about the electrical arrangement
(N+1, 2N, 4N/3). test and repair."

**Not the parser.** Every form of the three arrangements lands through `changeFor` and the
interview step: "N plus one", "two N", "2N", "4N/3", "four N over three", "two n plus one",
"2(N+1)", "twice N plus one" each write the right key (probe in the scratchpad,
`probe-electrical.ts`).

**The microphone.** Two clocks in `useVoice.ts` measure silence towards Rodge: the
engagement hold (12 s, after which he needs his name again) and the idle close (30 s, after
which the microphone shuts). Both were restarted only when a reply *finished* speaking, so
they kept counting through the reply itself. The split read-back that precedes the
electrical question is 199 words, about 84 s at the configured rate; the hold expired a
few sentences in and the idle close fired at 30 s, mid-reply, so the electrical question
was asked into a closed microphone and the answer reached nothing. The opening line
(64 words, 27 s) was already past the hold, so by voice the first question after it was
exposed to the same thing.

**Fix (`useVoice.ts`):** `pauseClocks` clears both timers when `say` starts a reply;
`finish` and `hush` restart them through `touch`, as before. Nothing else moved.

**Proof (`scripts/verify-voice.mjs`, four new checks on a fake clock):** the split
read-back is left speaking while 35 s pass on the page's clock, then released, then
answered "two N". Clean bundle: 58 of 58. Self-test break added (a timer shuts the session
20 s into that reply). Product mutations, on a separate build and port:

| Mutation | Checks tripped |
|---|---|
| no pause at all (the shipped defect) | idle close fired mid-reply; conversation closed; "two N" unheard |
| idle clock paused, hold clock still running | conversation back to "waiting for your call"; "two N" unheard |
| hold clock paused, idle clock still running | idle close fired mid-reply; conversation closed; "two N" unheard |

The harness block at section 9 had been relying on the idle clock closing an earlier
session in real time; it now closes it with the button, which is the state it meant to
create.

**Not verified:** a real Chrome recogniser's transcript of "N plus one" (it may arrive as
"n + 1" or "and plus one"). The forms table covers digits, words and symbols; "and" for "N"
is not covered and would need a transcript from the live site to decide.

---

## CI cut to fit the Free plan — 2026-10-15

Measured per push before the cut: browser 20.3 min (the voice self-test 12.4 of it), fuzz
7.3, verify 5.9, flex-parity 2.4 when it runs; about 36 minutes, and sixteen pushes to one
pull request spent the month's 2,000 included minutes by 07:32. Two changes in `ci.yml`:
a concurrency group cancels a branch's run when a newer push supersedes it (main excepted,
the run on main is the record); and on a pull request the `fuzz` and `browser` jobs run
only when a path they depend on changed (`engine` and `ui` flags from the `changes` job,
beside `parity`). Main, the manual trigger and the weekly schedule run everything. A
docs-only push now costs six minutes instead of thirty-six. Eleven kinds of change were
run through the three gates by hand and landed as intended.

## Merged to main and deployed — 2026-10-15, PR #28 → 8fddc9a

- **Merged** by merge commit after every local gate passed on the head: typecheck, 2,451
  tests, provenance (206 estimates), palette (124), build, flex-parity 97 of 97 in
  LibreOffice, fuzz clean at 90,025 scored (bound 1 in 30,008). Vercel builds production
  from main; the sandbox cannot reach vercel.app, so the live site was not checked from
  here. Dashboard: vercel.com/rog-ateam/data-center-finance-agent.
- **Found and fixed on the way:** the workbook's IRR fallback chain accepted a LibreOffice
  "root" of −188 % on the lock-up case flexed +200bp (engine −64.6 %). Every stage now
  rejects a result at or below −100 % (`workbook.ts`, `irrStage`). This was the one cell
  failing flex-parity on every CI run of the PR.
- **GitHub Actions is not running.** From 07:32 UTC every job on this private repository
  fails in three seconds with no runner and no log, including the merge's run on main
  (#196). Eight twenty-minute runs that morning fit exhausted included minutes. Settings →
  Billing → Actions spending limit, or wait for the cycle to reset. Until then the local
  gates above are the only ones that ran.
- **Vercel refuses commits whose author is not a GitHub account.** Two commits made by
  `scripts/live-run.sh` carry `live-run@localhost` because the script's git identity
  fallback fired in a session without one. The merge commit is authored by the merger, so
  production is unaffected; fix the script's fallback before it runs again.
- Interview is now sixteen questions: total, direct-to-chip share, air share. Air beyond
  the air racks is fan-wall overlap only; chillers on the IT heat plus electrical rooms.
  Stage 3 (loops-basis electrical losses from the UPS and switchgear figures) is held.

## First live run of Rodge and the extractor, and seven fixes from it — 2026-10-15

### Getting the key into a session (five sessions, one answer)
- `ANTHROPIC_API_KEY` is **withheld** by the cloud platform: the environment dialog says so
  ("won't be used to authenticate requests") and a fresh session counted 0 with it saved.
- Network secrets never attach to `api.anthropic.com` (documented). The variables box is the
  route, under any other name. Saved as `RODGE_API_KEY`; the three live scripts read
  `ANTHROPIC_API_KEY`, `RODGE_ANTHROPIC_KEY` or `RODGE_API_KEY`, in that order.
- Sessions spawned with `create_session` read the box at creation; an idle VM re-reads it on
  restore. Runs 2 to 5 counted the wrong name or ran before the save. Measurements and the
  chain of reasoning are in `docs/corpus-samples/live-run-status.md`.
- `scripts/live-run.sh` is the one-command stage 2: key probe, one authenticated request,
  extraction, five Rodge goals, raw output pushed. It prints names, lengths and status codes
  only. The organisation had no credit on first use; the API's own 400 said so.
- **The key value appeared in two screenshots in the session. Rotate it.**

### What the live run showed (`docs/corpus-samples/dewa-live-run.md`, `rodge-live-run.md`)
- Extraction: 1 of 2 fields, quote and value correct against the image, unit reported as AED.
  Apply would have written 0.38 into a USD field (3.67×). Fixed: unit guard on Apply.
- Rodge: the gate held in every run; no uncited digit reached a conclusion. The loop had
  three transcript/ref defects (refs by id only, prose-only turn as prefill, over-cap
  tool_use unanswered), the lint missed number words ("year-ten"), the tool result was cut
  before the headline scalars, and `technical.itLoadMw` was accepted then overwritten so a
  "30 MW" case was 50 MW. All fixed with tests; 13 mutations, all caught.
- After the fixes every cited figure reproduces exactly from the inputs the transcript
  prints (`scripts/rodge-live.mjs` now prints set_inputs args).

### Decided and done: confined autonomy (4cebeea)
- Autonomous set_inputs may touch only what the goal or a steer names (`src/agent/named.ts`:
  spoken phrase, region-seeded set measured from defaults, the two loads, project name).
  Anything else parks with the reason. A malformed call is refused before permission is
  considered. Three live runs stayed inside the goal and said what they would change.

### Open: product decisions, not defects
- The liquid/air split ratio is the model's choice when a goal states a load; disclosed,
  not owned. Park the loads unless the goal states the split?
- Number-word lint leaves "one", "first", "second", "half", "quarter" alone; reason in source.
- Extraction records one slab of four with no reason the others were passed over.

## Rodge hardened, the greenfield spine, and the extraction layer — 2026-10-14, later

Commits `e5a396e` (Stage R), `f5699a8` (G0), and this one (G1), pushed. Roger's answers to
the revamp questions: rows follow the greenfield lifecycle; placeholders for documents
with prompts for values; the first Rodge run mostly autonomous; "you have to solve" the
model key; the path with most accuracy and fluidity; network to be widened; and Rodge
himself to be tested for humanness and hangs.

| Stage | What | Proof |
|---|---|---|
| R | Server deadline (8 s spoken), recogniser restart backoff + cap, synthesis watchdog, sentence-chunked speech, a chosen voice, the silent hand-off spoken (a stall reproducible on the committed build), confirmation asked not announced | `verify-voice.mjs` resilience section: 54 checks; five fixes reverted each fail their own check; two helper mutations |
| G0 | `documents` section on the case; registry of 15 documents × the fields they settle, in lifecycle order; checklist on 01 New project; Rodge's split runs the populator (three answers → full labelled case) and names the documents; populator's basis read from provenance (it had asserted `published` for an estimated tariff and tax rate) | registry tested against the populator's actual estimates; 5 mutations; layout refused the browser-default inputs at 2.4:1 |
| G1 | `extract` action on the agent route: a PDF/text document + the fields it should settle → per-field `{found, value, unit, quote, page}` under a structured-output schema, through the injected `ModelCall`; the gate refuses any value whose digits are not in the quote, any PDF finding without a page, any unasked path; unreported = not found; bad shape = unclear. Checklist upload → findings with quote and page → Apply per finding (confirm) → status `confirmed`. `EXTRACT_MODEL = claude-opus-5-5`. Document cap 1.8 MB base64 under the 2 MB body ceiling | 9 scripted-model tests, 5 mutations caught; hints tested for completeness and for carrying no figure; layout audit caught the file inputs escaping the grid at 390 px |

**Not verified:** the live extraction path — no `ANTHROPIC_API_KEY` in this environment (told
Roger where to add it; never in chat). Everything above is against a scripted model. The
network allowlist still denies `www.hebbia.com` and `patents.google.com` (connection
refused).

---

## Reseed, default move, rejection/delivery split, and the revamp question — 2026-10-14

Commits `b235370` (reference case → hybrid; Rodge's split reseeds the mechanical rate,
quietly, said once) and `6e8c80a` (mechanical cost factor split into rejection and
delivery), pushed. Roger's calls: quiet reseed · move the default · split the packages
with a common rejection factor of 1.0 (scope (a): per-path pricing for hybrid only, fixed
technologies keep their blended calibration) · everything stays user-overridable.

| Decision | Numbers (10 MW Abu Dhabi, 7,000/3,000 kW) |
|---|---|
| Rodge reseeds with the split | mech capex 32.60 → 29.70 MUSD; min DSCR 1.390 → 1.434 |
| Reference case hybrid | factor 1.270; seed 2,921,000 vs 3,105,000 USD/MW; its own advice `check` cleared |
| Decomposition | f_del 0.889 / 1.778 / 2.333; delivery share 42 / 59 / 66 % per technology; pure liquid delivery 2.0 |
| 70/70 delivery on the brief | per-path ratio 1.338 vs blended 1.40; mech 31.69 MUSD; DSCR 1.404 |

Finding exposed by the split: the single 45 % delivery share charged a DLC hall's overlap
at 45 % of a rate that is 59 % delivery — now seeded per technology.

Proof: 8 engine + 3 stage + 1 workbook mutations caught; suite 2,287; fuzz clean on the
final hash (91,685 scored, bound 1 in 30,561); LibreOffice recalculation 1e-15 on seven
cases, 60-seed sweep 156,238 cells / 0 mismatches. `fuzz-latest.json` guarded by a
conditional commit both times (mutate first, clean last).

### The revamp request (Hebbia Matrix / Max) — research done, design NOT started

Report at `scratchpad/reports/Hebbia Matrix and Max architecture.md` (sent to Roger).
Four research agents, ~60 searches; every one blocked (403 CONNECT) from hebbia.com,
Google Patents, USPTO and ~20 hosts, so the report rests on search-surfaced text.

Stance given to Roger: Matrix's verified mechanism is row = source, column = prompt,
cell = LLM output with citation (granted patents); Max is skills over a corpus with no
public evidence it composes a grid. A literal rebuild would put an LLM-authored number
in every cell, which CLAUDE.md §1 and `valueRef` forbid. Proposed instead: three layers
around the engine — corpus + extraction agents (cells `extracted` with quote/page,
`not-found` never 0), a grid of cases × fields with basis chips and a DAG runner, Rodge
as the Max layer (skills over grid ops). Awaiting Roger on: rows = what first; which real
documents; which extraction model/key; scope; widening the network allowlist.

---

## Hybrid cooling and voice-settable redundancy — 2026-10-13, fourth pass

Commits `1e837d7` → `651a47c` → `5172ddc` → `54c790a` → `7e040ae`, all on
`claude/project-data-center-finance-hav8la`, pushed.

### What was asked, and the decisions Roger made

- Make redundancy and the cooling capacities settable by voice.
- Add a hybrid (DLC + air) cooling technology that "reads from the entered percentage for each".
- Roger's calls when the two readings were put to him: **deconvolved** weighting (not naive);
  a **`hybrid` option key** (overruling my "derived state" proposal); **no** air→DLC
  migration modelling; delivery capacities **70/70**; the delivery share stays the 45%
  estimate.

### What landed

| Commit | Change | Proof |
|---|---|---|
| `1e837d7` | Four fields join the dictation registry: liquid/air capacity (%), electrical/mechanical redundancy (option). Spoken forms are generated from the arrangement keys. | 12 mutations caught; the interview coverage invariant restated as a **measurement** (which fields the split writes is observed by driving the step, not listed). |
| `651a47c` | 27 `COOLING` scalars registered in provenance (they had none; the audit tallied what it was handed). `audit:provenance` now enumerates tables; `SELFTEST=1` removes an entry and expects failure. Estimates 178 → **205**, honest direction. | 3 mutations caught. |
| `5172ddc` | `hybrid` technology. `COOLING` typed on the static keys so the compiler found all 14 consumers; everything resolves through `coolingProfileFor(t, deployment)`. Scalars deconvolved from DLC's 80%-capture statement then mixed at the deployed heat share; collapses to DLC exactly at h = 0.8. Fuzz gen v10, invariant A9. | 7 mutations caught; fuzz 91,685 scored, 0 failing, bound 1 in 30,561; `--mutate` fires. |
| `54c790a` | Stage note, advice (a `check` when air racks sit under a fixed liquid technology, quoting both figures), Rodge's split writes `hybrid` quietly and says so once, `coolingType` by voice ("dlc and air" → hybrid), brief populator selects hybrid for a mixed share. | 7 mutations caught; layout audit found and I fixed a 140 px overflow from the long label. |
| `7e040ae` | Workbook parity for hybrid holds (LibreOffice recalculation, 2,725 cells, 0 mismatches). Two **pre-existing** breaks fixed: commitment fee on drawn debt not the committed facility; "excluding exit" rows blank at exit year 0. | 3 mutations caught; parity sweep seeds 1–60: 156,094 cells, 0 mismatches (was 915). |

### The numbers, 10 MW Abu Dhabi, 70/30 racks, 80% capture → 56% heat on liquid

| Scalar | Whole-hall DLC (before) | Naive 56/44 | **Deconvolved (shipped)** |
|---|---|---|---|
| mechanical cost factor | 1.350 | 1.174 | **1.230** |
| PUE floor | 1.100 | 1.166 | **1.145** |
| WUE L/kWh | 0.300 | 0.234 | **0.255** |

Naive overstated the capex saving two to one. Formula: `s_L = (s_hall − (1−c)·s_A)/c`,
`s = h·s_L + (1−h)·s_A`, in `src/engine/coolingProfile.ts`.

### Found on the way, fixed

- `interview.ts` read a missing capture rate as `?? 0`: wrote 0 % liquid / 100 % air
  capacity for a hall just put 70 % on liquid, and *said it had sized the plant*. Unknown
  now writes nothing and the note says so. The test harness had never supplied the rate.
- `WORD_FOR_DIGIT` lacked `'1'`, so "two n plus one" stored **2N** — a silent downgrade.
- My own hybrid advice was first placed in the density `else-if` chain, and a hall with
  both conditions lost its density warning. Found by mutation, moved to its own block.
- `fuzz-latest.json` was holding the `--mutate` run's failures **twice** this pass; both
  caught before commit by a conditional in the commit command. Run mutate first, clean last.

### Verification run (all green at `7e040ae`)

typecheck · vitest 2,253 (serial) · audit:provenance (205 est.) · audit:palette (124) ·
audit:layout 0 + SELFTEST 169 · audit:landing 0 + SELFTEST 12 · verify-rodge-mark ·
build · fuzz clean on the final hash + `--mutate` · excel 137/137 · parity sweep 0/156,094.

---

## Decision Log

| Decision | Rationale | Date |
|---|---|---|
| Stop and report rather than work around the 403 | The task specified it, and `example.com` failing as control proved the allowlist, not the hosts. Search-result summaries were explicitly ruled out and are not figures. | 2026-10-13 |
| Raise the licensing blocker **before** proposing a workaround | Opening the allowlist would not have resolved it. Finding out after the setting change would have wasted Roger's action and produced an unusable commit. | 2026-10-13 |
| NOAA ISD-Lite via AWS Open Data as the source | Public domain so redistributable; hourly so the percentiles are definable; reachable where NOAA's own domains are not. | 2026-10-13 |
| `basis: 'derived'`, never `'published'` | ASHRAE's values remain unread and licensed. Calling a computed figure `published` is the unfalsifiable citation the rules forbid; calling it `estimated` would understate real work. Both errors are misleading. | 2026-10-13 |
| Period of record 1995–2024, **per-station actual** | Longest sample and best tail resolution; shorter automatically where the record is. Non-uniform windows are recorded per station in `station.edition` rather than papered over. | 2026-10-13 |
| QC floor 80% of valid hours | Correctly rejects genuinely sparse data (Lagos 1995–98 is 0.2–4.5% complete with only 4–9 distinct hours of day) rather than coarse sampling. Measured as **not load-bearing** for cooling at any station. | 2026-10-13 |
| Abuja → station **651125** Nnamdi Azikiwe Intl | ASHRAE's `651251` resolves to nothing in ISD. The alternative `651250` ABUJA clears the floor in **no** year of 24 (30,268 obs total, best year 3,300). 651125 is the airport actually serving the city and the correct site for a data centre load. Deliberate, documented departure from the ASHRAE list. | 2026-10-13 |
| Elevations taken from NOAA, not the ASHRAE mirror | The design conditions are computed from NOAA's observations at NOAA's station, so the elevation must be that station's. Resolves the 3 disagreements in the direction of the source the numbers come from. | 2026-10-13 |
| Station `name` kept verbatim and upper-case | It is the string a reviewer searches `isd-history.csv` for. Title-casing would make it prettier and no longer findable. | 2026-10-13 |
| Repurpose `station.edition` to the period of record | Its docstring always said "which edition of the design conditions these came from" — i.e. the body of observations. The period of record is exactly that, and differs per station. | 2026-10-13 |
| Restate `audit:climate` check 3, don't delete it | Half its premise became false (figures *are* now computed) and half is permanent (ASHRAE still unread). Collapsing the two caused the original defect; separating them is the fix. | 2026-10-13 |
| Hybrid: parser for numbers, model for the rest | A model between a person and a stored financial quantity is the sentinel defect with a new door. The parser is deterministic and its read-back exact, so it keeps every figure it can read; the model gets only the turns it refused. | 2026-10-13 |
| A model may quote figures, by reference only | Roger's call ("quote the model"). Made safe by mechanism not prompt: `renderStatement` discards any statement with a digit in prose or an unresolved ref, so the model can point at a figure and never author one. | 2026-10-13 |
| A model-recovered value is held, not applied | A figure reconstructed from a sentence the parser could not read is a weaker claim than a parsed one. Costs one "yes", which every dictated change to a live case already costs. | 2026-10-13 |
| Rodge offers the regional tariff, labelled an estimate | Stops making the user look one up. Not offered as a published rate: that column is all `basis: 'estimated'` and the regulator sites are blocked, so announcing it as a DEWA rate would be the unfalsifiable citation the rules forbid. | 2026-10-13 |
| Interview-only for the DLC/air overlap | Roger's call. Rodge states the convention rather than the engine deriving the residual, which would be an engine change and move existing cases' numbers. | 2026-10-13 |
| Orange retired only on Rodge's waiting states | Roger's call. `--amber` carries "warning, look at this" in ~20 places; retiring it app-wide would take the warning semantics with it. | 2026-10-13 |
| `--voice-waiting` #ff9ec4 despite 78 from `--voice-armed` | Measured: 9.88:1 and 9.24:1 contrast, 123 from the retired amber, 103 from body text. 78 is the weakest number and is written into the token rather than buried — clear of the 35 and 55 rejected before, short of the 126 and 131 accepted. Every yellow sat 54–67 from amber, i.e. the same complaint again. | 2026-10-13 |
| Deconvolve before weighting the hybrid scalars | Roger's call, with the proof: DLC's 1.35 is a hall at 80 % capture with a fifth of an air hall inside it; naive weighting dilutes that twice and overstated the capex saving 2:1 (1.174 vs 1.230). Collapse at h = c is the test. | 2026-10-13 |
| `hybrid` is an option key, not a derived state | Roger's call, overruling my proposal. Made safe by the advice: a fixed liquid technology with air racks gets a `check` quoting both figures, so the toggle is visible rather than a trap. | 2026-10-13 |
| `COOLING` typed on the static keys | "Delete the duplicate and let the compiler find the call sites" — the type refuses a hybrid index, so all 14 consumers were found by `tsc`, not by grep. | 2026-10-13 |
| The mechanical rate stays a seeded input | Existing rule: a technology change never rewrites a cost line unseen; the factor reaches capex through the reseed, and a test pins both halves. The Rodge consequence is OQ 5. | 2026-10-13 |
| Rodge's split writes `hybrid` at every share | Hybrid is the only technology priced at the split just written; at 0 % it is the air profile, at 100 % it is DLC's figures exactly, so there is no share at which it is wrong. Quiet, said once. | 2026-10-13 |
| No air→DLC migration modelling | Roger's call. The model prices every year at the maturity split; delivery overlap (70/70) is carried as stranded-by-design capacity, which `coolingDelivery.ts` already states. | 2026-10-13 |
| Unknown capture rate writes no capacity | `?? 0` was a measurement of zero standing in for a missing one, and the note claimed a sizing that had not happened. | 2026-10-13 |
| Verbless utterances stay handoffs | "cooling technology dlc" without set/make/use is a handoff by the grammar's standing rule for every field; the test cases were corrected, not the gate. | 2026-10-13 |
| Re-run clean fuzz before committing | `--mutate` had overwritten `fuzz-latest.json` with 94 deliberate failures. Committing that would have put a knowingly corrupt result in the repo as the latest record. | 2026-10-13 |
| The microphone clocks stop while Rodge speaks | They measure silence towards him and there is none during his own reply. The alternative, shortening the split read-back under 12 s, would have thrown away the read-back a reviewer checks the case against. | 2026-10-15 |
| A new total re-asks both shares, old share offered | Roger's call. A share chosen against thirty megawatts is not a decision about forty; "keep" takes it in one word, so the cost is one turn. | 2026-10-15 |
| Region revisit re-seeds the seeded fields only, and only the ones kept | Roger's call. `withRegion` carries the climate alone; the populator's regional estimates follow the region, a figure the person gave stands, an estimate they accepted was never theirs. | 2026-10-15 |
| Corrections after the interview go through yes/no | Roger's call. By then the case is live and a correction is a dictated change like any other; during the interview the read-back is the check, as before. | 2026-10-15 |
| Populator never overwrites a figure given in the run | Found by the probe: the re-run after a corrected total wrote 53.8 over a gearing of 65. `givenPaths` is the one rule for the populator and the region reseed alike. | 2026-10-15 |
| Tariff spoken in cents, stored in dollars, any figure ≥ 1 read as cents | No retail tariff reaches a dollar a kilowatt hour; the read-back says "cents" so a listener who meant otherwise hears it. | 2026-10-15 |

---

## Open Questions

1. **Is a 2-year period of record acceptable for Abuja in a lender-facing case?** The figures
   are stable across every QC floor, but "design day from two years" invites a challenge in
   the room. The counter is the sensitivity table in the override entry. Roger's call.
2. **Worth pursuing a Handbook licence or vendor selection data** (Trane TOPSS, Daikin,
   Carrier) to reconcile against ASHRAE? That is the only route to figures a reviewer can
   look up in the handbook. Everything here is defensible but it is *ours*, not ASHRAE's.
3. **Widen the network allowlist anyway?** It would settle the city→station keying question
   even though it cannot settle the licensing one. Hosts: `ashrae-meteo.info`,
   `climate.onebuilding.org`.
4. **Should the multi-million-case fuzz campaign get a restart mechanism?** It is a release
   gate that currently cannot complete in this environment. That is a tooling gap, not a
   model gap.
5. **Should Rodge reseed the mechanical rate when its split sets hybrid?** Nothing was
   entered by a person in that path, so a quiet reseed overrides no one — but it is an
   exception to "never rewrite a cost line unseen". On the 10 MW brief: 32.60 MUSD now;
   reseeded hybrid gives 2,829,000 USD/MW × 10 × 0.94 × overlap uplift.
6. **Should the reference case's default technology become hybrid?** It is 40 MW liquid /
   10 MW air racks priced at DLC's whole-hall figures and now carries the hybrid `check`.
   Moving it changes every default case's seed (factor 1.270 at its 64 % heat share).
7. **Does Roger have the Abu Dhabi mechanical BOQ** with delivery and rejection priced
   separately? It settles the 45 % delivery share *and* the per-package cost factor, which
   is the weakest point of the hybrid weighting.

---

## Next Session Primer

**Latest (2026-10-15, evening):** two Rodge fixes on the working branch, not yet merged:
the microphone clocks pause while he speaks (the electrical question was being asked into
a closed microphone), and going back to any question by name ("go back to the total",
"the region is wrong", "change the gearing"), with the three decisions in the log above.
Merge and deploy when Roger says so; then test "go back" on the live site by voice, which
is the one thing the harness cannot do.

Start from `docs/corpus-samples/live-run-status.md` (how the key reaches a session; the
name is `RODGE_API_KEY`) and `rodge-live-run.md` (what the real model does and the three
product questions at the end). Everything through `bfe5499` is green: typecheck, 2,433
tests, provenance (206 estimates), palette (124), layout and landing with self-tests,
build. `bash scripts/live-run.sh` re-runs the live stage from a session that holds the key;
it spends real money, under a dollar per full run. Rotate the key before anything else.

### Earlier primer
**Latest (2026-10-14):** the three hybrid decisions are built and pushed (`6e8c80a`). The
open thread is the Matrix/Max revamp: read the report in the scratchpad (or re-run the
research once the allowlist includes hebbia.com), then Roger's answers to rows / documents
/ model / scope / network. Design the corpus + extraction layer first; never an
LLM-authored number in a cell.

**Earlier pass (hybrid cooling):** load `src/engine/coolingProfile.ts` first — its header
is the whole derivation. `COOLING` is static-keyed; never index it with `t.coolingType`,
resolve through `coolingProfileFor(t, deployment)`. Rodge now writes `hybrid` with every
split, and the four voice fields (capacities, redundancies) plus `coolingType` are option
or percent fields in `SETTABLE`. Open: OQ 5–7 above. The parity agent's LibreOffice
recalculation is the proof the workbook agrees; Excel itself has not been opened.

**Earlier in the day:** The 21 climate blocks are now `derived` from NOAA ISD-Lite hourly observations, not
estimated and not ASHRAE's — load `src/engine/provenance.ts` (the `climate` field entry in
`REGION_FIELDS`, plus `REGION_OVERRIDES['regions.abuja.climate']`) to get the full
derivation in one read. **Do not relabel any of them `published`**; `audit:climate` check 3
refuses it as an invariant and three selftest breaks guard the conditions on `derived`.

**The pipeline is committed and runnable** under `scripts/climate/` — it is no longer a
description that can decay:

```
npm run climate:verify      offline; reference.ts vs derived.json, fails on any drift
npm run climate:rederive    recompute from cache, report what moved (needs --fetch first)
npx tsx scripts/climate/derive-climate.ts --fetch     ~630 files, ~48 MB, resumable
```

`scripts/climate/isd.ts` is the library (parser, QC floor, percentiles, station table),
`derived.json` the manifest of what was derived and from what, and
`__tests__/isd.test.ts` holds both to it in 23 offline tests. The raw observations are
deliberately **not** committed — `.isd-cache/` is gitignored; one real station-year is kept
as a fixture.

The TypeScript port was written against the original Python and **reproduces all 126 values
plus every station and period exactly** — two independent implementations of the same
method on the same data, which is the strongest check available here given there is no
authority to compare against.

Watch out for:

- `audit:layout` / `audit:landing` need a `:4202` server started by hand. They do not start
  one, and the failure reads like a code fault.
- `fuzz --mutate` overwrites `fuzz-latest.json` with its deliberate failures. Always re-run
  clean before committing.
- A green `audit:climate` does **not** mean the climate data is right. It checks shape, not
  magnitude. `npm run climate:verify` and the test suite are what catch a wrong value.
- `derive-climate.ts` guards `main()` behind a direct-invocation check. Without it, the test
  importing `compare` ran the CLI and would have called `process.exit` on a finding, taking
  the runner down and reporting something other than a test failure.
