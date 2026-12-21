import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExtractUnavailable, httpClient, type AgentRunView, type RunClient, type RunEntryView } from '../agent/client.js';
import { queuedButWaiting, turnFor } from '../agent/conversation.js';
import { metricText, narrate, type Line } from '../agent/narrate.js';
import {
  VOICE_LANG,
  canProcessLocally,
  createVoice,
  installLocal,
  localStatus,
  voiceSupport,
  type Duplex,
  type VoiceChannel,
  type VoiceState,
} from '../agent/speech.js';
import { audioNotice, toggleLabel, type LocalStatus } from '../agent/onDevice.js';
import { lineToSpeech } from '../agent/speechText.js';
import { hydrate } from '../state.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * The front door.
 *
 * Everything behind this panel already existed and had no caller: a durable run that plans,
 * sets inputs on a real scenario, calls the engine, reads the delivered workbook, and ends
 * with a conclusion whose every figure is a reference into a result the engine produced. What
 * was missing was a way to ask it for something in words and watch it answer.
 *
 * **Why it is a conversation and not a prompt box.** A run cannot be a request: the platform
 * kills a function at sixty seconds and a real question takes minutes, so the run is advanced
 * a turn at a time by whoever is watching. That constraint turns out to be the feature — the
 * work is legible while it happens rather than only once it is over, and the gate where the
 * agent stops to ask permission becomes a turn in the conversation instead of a dialog.
 *
 * **Hands-free.** The microphone is the same door, not a second one: an utterance goes through
 * `turnFor` exactly as a typed line does, so a spoken "yes" at a gate is an approval for the
 * same reason a typed one is, and anything carrying more than assent is steering. Nothing about
 * voice decides anything — which is the whole reason this was safe to add, and the reason it is
 * not the assistant that was removed from this app, which had a model and a grammar of its own.
 *
 * **What it will not do.** It does not touch the case on screen. The run carries its own copy
 * of the scenario, starting from this one, and changes it freely; adopting that back is a
 * button the reader presses. A conversation that silently rewrote the model underneath
 * somebody would be the one way this surface could do real damage, and it is the one thing
 * it is built not to do.
 */

/** How long to keep advancing one question before handing the turn back. */
const MAX_STEPS_PER_TURN = 24;

/** Where the reader's answer to the on-device question is kept between visits. */
const LOCAL_PREF = 'dcfa.voice.onDevice';

const savedLocalPref = (): boolean => {
  try {
    return window.localStorage.getItem(LOCAL_PREF) === 'yes';
  } catch {
    return false;
  }
};

const saveLocalPref = (on: boolean): void => {
  try {
    window.localStorage.setItem(LOCAL_PREF, on ? 'yes' : 'no');
  } catch {
    /* Private browsing, or storage full. The preference simply does not persist. */
  }
};

/** What the indicator says in each state, in the words of what is actually happening. */
const VOICE_LABEL: Record<VoiceState, string> = {
  idle: 'Use voice',
  armed: 'Microphone open',
  listening: 'Hearing you',
  speaking: 'Speaking',
};

interface Props {
  /** The case on screen. The run starts from a copy of it and never writes back. */
  inputs: ModelInputs;
  /** Called when the reader adopts the run's case as their own. */
  onAdopt?: (scenario: ModelInputs) => void;
  client?: Pick<RunClient, 'createRun' | 'stepRun' | 'steerRun' | 'decideRun'>;
  onClose?: () => void;
}

type Said = Line & { id: string };

/** A line the panel itself says: never a figure, only what it did or could not do. */
let saidCount = 0;
const aside = (text: string, from: Line['from'] = 'engine'): Said => ({
  id: `aside-${(saidCount += 1)}`,
  seq: -1,
  from,
  text,
});

/** What a step that did not happen means, in words rather than a reason code. */
const WHY_NOT: Record<string, string> = {
  busy: 'Something else is advancing this run; it will carry on.',
  terminal: 'That run has finished. Say what you want next and I will start a new one from this case.',
  budget_exhausted: 'This run used up its turns before finishing. Say it again, more narrowly, and I will start fresh.',
  not_found: 'That run is gone.',
};

export function ConversationPanel({ inputs, onAdopt, client = httpClient, onClose }: Props) {
  const [said, setSaid] = useState<Said[]>([]);
  const [draft, setDraft] = useState('');
  const [run, setRun] = useState<AgentRunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState<string | null>(null);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  /* Only known once listening has started, and only then is it worth telling anybody. */
  const [duplex, setDuplex] = useState<Duplex>('half');
  const [onDevice, setOnDevice] = useState(false);
  const [localStat, setLocalStat] = useState<LocalStatus>('unavailable');
  const [wantLocal, setWantLocal] = useState(savedLocalPref);
  const [installing, setInstalling] = useState(false);
  const [heard, setHeard] = useState('');
  const [micTrouble, setMicTrouble] = useState<string | null>(null);
  /* The highest entry already shown, so each step asks only for what is new. */
  const cursor = useRef(0);

  const support = useMemo(() => voiceSupport(), []);
  const voice = useRef<VoiceChannel | null>(null);
  /*
   * The microphone outlives any one render and has to reach the current `send`, which is
   * rebuilt whenever the run changes. A ref rather than a dependency because re-creating the
   * recognition session on every state change would drop the utterance being spoken into it.
   */
  const sendNow = useRef<(utterance: string) => void>(() => {});
  const speakingOn = useRef(false);
  speakingOn.current = handsFree;

  useEffect(() => {
    const channel = createVoice({
      onHeard: (utterance) => {
        setHeard('');
        sendNow.current(utterance);
      },
      onHearing: setHeard,
      onState: (state) => {
        setVoiceState(state);
        setDuplex(voice.current?.duplex() ?? 'half');
        /* Read back rather than assumed: the claim shown to the reader rests on this. */
        setOnDevice(voice.current?.onDevice() ?? false);
      },
      onTrouble: (message) => {
        setMicTrouble(message);
        setHandsFree(false);
      },
    });
    voice.current = channel;
    return () => {
      channel.dispose();
      voice.current = null;
    };
  }, []);

  /* Asked once, when the panel opens: the answer depends on the browser, not on the case. */
  useEffect(() => {
    if (!canProcessLocally()) return;
    let live = true;
    void localStatus(VOICE_LANG).then((status) => {
      if (live) setLocalStat(status);
    });
    return () => {
      live = false;
    };
  }, []);

  const show = useCallback((entries: readonly RunEntryView[]) => {
    const lines = narrate(entries);
    if (lines.length === 0) return;
    setSaid((before) => [...before, ...lines.map((l) => ({ ...l, id: `${l.seq}` }))]);
    /*
     * Spoken from the same lines the panel renders, so the ear and the eye get one record.
     * `lineToSpeech` returns null for anything not worth hearing, the reader's own words
     * included, and respells the rest — a figure is said as a figure, never read out as the
     * characters it was written with.
     */
    if (!speakingOn.current) return;
    for (const line of lines) {
      const sentence = lineToSpeech(line);
      if (sentence) voice.current?.say(sentence);
    }
  }, []);

  /**
   * Advance the run until it settles, stops to ask, or runs out of turns.
   *
   * Bounded because a step is a model turn and this loop is a person waiting: a run that has
   * not reached an answer in this many turns is one worth handing back rather than one worth
   * continuing to spend on silently.
   */
  const drive = useCallback(
    async (runId: string) => {
      for (let taken = 0; taken < MAX_STEPS_PER_TURN; taken += 1) {
        setThinking(taken === 0 ? 'Working…' : `Working — turn ${taken + 1}`);
        const reply = await client.stepRun(runId, cursor.current);
        for (const entry of reply.entries) cursor.current = Math.max(cursor.current, entry.seq);
        show(reply.entries);
        if (reply.run) setRun(reply.run);
        if (!reply.ok) {
          setSaid((before) => [...before, aside(WHY_NOT[reply.reason ?? ''] ?? 'That step did not happen.')]);
          return;
        }
        const status = reply.run?.status;
        if (status !== 'running' && status !== 'queued') return;
      }
      setSaid((before) => [
        ...before,
        aside('Still going after a good many turns — say "carry on" and I will keep at it, or narrow it down.'),
      ]);
    },
    [client, show],
  );

  const send = useCallback(
    async (utterance: string) => {
      const turn = turnFor(utterance, run?.status ?? null);
      if (turn.kind === 'nothing') return;
      /* Saying something new stops the sentence in progress: a surface you must wait for is
       * the thing hands-free was supposed to remove. */
      voice.current?.silence();
      setDraft('');
      setBusy(true);
      setSaid((before) => [...before, { ...aside(utterance, 'you') }]);
      try {
        if (turn.kind === 'start') {
          cursor.current = 0;
          const { run: started } = await client.createRun({ goal: turn.goal, mode: 'supervised', scenario: inputs });
          setRun(started);
          await drive(started.runId);
        } else if (!run) {
          return;
        } else if (turn.kind === 'steer') {
          await client.steerRun(run.runId, turn.text);
          if (queuedButWaiting(run.status)) {
            setSaid((before) => [
              ...before,
              aside('Noted — but I am still waiting on the decision above. Answer that and I will read this next.'),
            ]);
          } else {
            await drive(run.runId);
          }
        } else {
          await client.decideRun(run.runId, turn.approve);
          if (turn.then) await client.steerRun(run.runId, turn.then);
          await drive(run.runId);
        }
      } catch (error) {
        setSaid((before) => [
          ...before,
          aside(error instanceof ExtractUnavailable ? error.message : 'Something went wrong reaching the agent.'),
        ]);
      } finally {
        setBusy(false);
        setThinking(null);
      }
    },
    [client, drive, inputs, run],
  );

  sendNow.current = (utterance: string) => void send(utterance);

  const atAGate = run?.status === 'awaiting_approval';

  /**
   * Hands-free on, or off and quiet.
   *
   * Turning it on says one word aloud. That is not decoration: the speaker is the half of
   * this that fails silently — a blocked microphone announces itself, a muted tab does not —
   * and discovering it after asking a real question means waiting through a run for nothing.
   */
  const toggleVoice = useCallback(() => {
    const channel = voice.current;
    if (!channel) return;
    setMicTrouble(null);
    if (handsFree) {
      channel.hush();
      channel.silence();
      setHeard('');
      setHandsFree(false);
      return;
    }
    setHandsFree(true);
    speakingOn.current = true;
    channel.listen();
    channel.say('Listening.');
  }, [handsFree]);

  /**
   * Turn local recognition on, fetching the model first where that is what it takes.
   *
   * The download is the reason this is a button and not a default: it is a file the reader
   * has to agree to, and agreeing to it is exactly what pressing this means.
   */
  const toggleLocal = useCallback(async () => {
    setMicTrouble(null);
    if (wantLocal) {
      setWantLocal(false);
      saveLocalPref(false);
      voice.current?.preferLocal(false);
      return;
    }
    if (localStat === 'downloadable') {
      setInstalling(true);
      const got = await installLocal(VOICE_LANG);
      const now = await localStatus(VOICE_LANG);
      setLocalStat(now);
      setInstalling(false);
      if (!got || now !== 'available') {
        setMicTrouble('The on-device speech model could not be downloaded, so nothing has changed.');
        return;
      }
    }
    setWantLocal(true);
    saveLocalPref(true);
    voice.current?.preferLocal(true);
  }, [localStat, wantLocal]);

  /*
   * The one state the channel cannot know about.
   *
   * A gate is the agent waiting on the person, which this stylesheet has a measured colour
   * for and an argument about why it is not the amber that means "warning". The channel only
   * knows about the microphone, so the run's own status supplies this.
   */
  const waiting = handsFree && atAGate && voiceState !== 'speaking';
  const voiceShown = waiting ? 'waiting' : voiceState;
  const voiceLabel = waiting ? 'Waiting on your answer' : VOICE_LABEL[voiceState];

  /*
   * Over the case, not under it.
   *
   * The scrim is the one the help and knowledge panels already use: this is a thing you open,
   * read and close, exactly as those are, and a second fixed-overlay rule saying the same
   * would be the copy that drifts. Without it the panel rendered at the foot of the document
   * and the button looked broken.
   */
  return (
    <div className="helpOverlay" role="dialog" aria-modal="true" aria-label="Ask the model">
    <section className="convPanel">
      <header className="convHead">
        <span className="convEyebrow">ASK THE MODEL</span>
        <h2>Say what you want from this case</h2>
        {onClose ? (
          <button type="button" className="linkButton" onClick={onClose}>
            Close
          </button>
        ) : null}
      </header>

      {said.length === 0 ? (
        <p className="convEmpty">
          Ask for an outcome, not a field — “size a 50 MW hall at 140 kW a rack and tell me whether it clears the
          covenant”, or “what price do I need to hold a twelve per cent equity return”. It works on a copy of this
          case, shows every change before it makes one it was not asked for, and ends with figures it can point at.
        </p>
      ) : null}

      <ol className="convThread">
        {said.map((line) => (
          <li key={line.id} className={`convLine convLine-${line.from}`}>
            {line.text ? <p className="convText">{line.text}</p> : null}
            {line.because ? <p className="convBecause">{line.because}</p> : null}
            {line.steps?.length ? (
              <ol className="convSteps">
                {line.steps.map((step, i) => (
                  <li key={`${line.id}-${i}`}>{step}</li>
                ))}
              </ol>
            ) : null}
            {line.diff ? (
              <div className="convDiff">
                {line.diff.error ? (
                  <p className="convDiffBroken">That change cannot be run: {line.diff.error}</p>
                ) : (
                  <ul className="convMetrics">
                    {line.diff.metrics.map((metric) => (
                      <li key={metric.key} className={`convMetric convMetric-${metric.direction}`}>
                        {metricText(metric)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {line.failingChecks?.length ? (
              <ul className="convChecks">
                {line.failingChecks.map((check) => (
                  <li key={check.id}>
                    <strong>{check.label ?? check.id}</strong>
                    {check.detail ? ` — ${check.detail}` : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      {thinking ? <p className="convThinking">{thinking}</p> : null}

      {atAGate ? (
        <div className="convGateActions">
          <button type="button" className="primaryButton" disabled={busy} onClick={() => void send('yes')}>
            Approve it
          </button>
          <button type="button" className="outlineButton" disabled={busy} onClick={() => void send('no')}>
            Decline
          </button>
        </div>
      ) : null}

      {support.listen ? (
        <div className="convVoice" data-state={voiceShown}>
          <button
            type="button"
            className="convMic"
            aria-pressed={handsFree}
            onClick={toggleVoice}
            title={handsFree ? 'Stop using the microphone' : 'Ask and be answered out loud'}
          >
            <span className="convMicDot" aria-hidden="true" />
            {voiceLabel}
          </button>
          {voiceState === 'speaking' ? (
            <>
              <button type="button" className="linkButton" onClick={() => voice.current?.silence()}>
                Stop speaking
              </button>
              {/*
               * Said only where it is true. Barge-in needs both a microphone this page owns and
               * the track overload on recognition; where either is missing the microphone is
               * stopped for the sentence and this control is the only way to cut it short.
               */}
              {duplex === 'full' ? <span className="convMicNote">or just talk over it</span> : null}
            </>
          ) : null}
          {heard ? <p className="convHeard">{heard}</p> : null}
          {canProcessLocally() ? (
            <button
              type="button"
              className="convLocal"
              aria-pressed={onDevice}
              disabled={installing || localStat === 'unavailable' || localStat === 'downloading'}
              onClick={() => void toggleLocal()}
            >
              {installing ? 'Downloading the speech model…' : toggleLabel(localStat, wantLocal)}
            </button>
          ) : null}

          {handsFree && !heard ? (
            /*
             * Said where the microphone is, not in a settings page nobody opens, and composed
             * from what is observed rather than from what was asked for. Somebody dictating a
             * tariff out of a document under an NDA is entitled to know where it goes at the
             * moment they say it, and entitled to not be told the comforting version.
             */
            <p className="convMicNote">
              {audioNotice({ listening: true, onDevice })}
              {duplex === 'full' ? ' You can interrupt it by speaking.' : ''}
            </p>
          ) : null}

          {/*
            * Asked for but not in force. Said plainly, because the gap between the two is the
            * only thing a reader could be misled by here.
            */}
          {handsFree && wantLocal && !onDevice && !installing ? (
            <p className="convMicNote">Waiting for on-device recognition to take effect.</p>
          ) : null}
        </div>
      ) : null}

      {micTrouble ? (
        <p className="convMicTrouble" id="conv-mic-trouble">
          {micTrouble}
        </p>
      ) : null}

      <form
        className="convAsk"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="conv-ask" className="visuallyHidden">
          What do you want from this case?
        </label>
        <input
          id="conv-ask"
          type="text"
          value={draft}
          disabled={busy}
          placeholder={atAGate ? 'Answer the question above, or say what to do instead' : 'Say what you want'}
          aria-describedby={micTrouble ? 'conv-mic-trouble' : undefined}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="primaryButton" disabled={busy || !draft.trim()}>
          Ask
        </button>
      </form>

      {/*
        * Adopting is explicit, and only once the run has settled.
        *
        * The run works on a copy, so the case on screen is never changed underneath anybody.
        * Offering this mid-run would hand over a half-built case — the agent sets inputs one
        * call at a time and a scenario between two of them is not a case anybody meant. It
        * goes through `hydrate` because it arrived as unknown, like any stored case.
        */}
      {run?.status === 'done' && onAdopt && run.scenario ? (
        <p className="convAdopt">
          This ran on a copy of your case.{' '}
          <button
            type="button"
            className="linkButton"
            disabled={busy}
            onClick={() => onAdopt(hydrate(run.scenario as Partial<ModelInputs>))}
          >
            Use its case as mine
          </button>
        </p>
      ) : null}
    </section>
    </div>
  );
}
