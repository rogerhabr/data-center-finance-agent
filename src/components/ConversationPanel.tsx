import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExtractUnavailable, httpClient, type AgentRunView, type RunClient, type RunEntryView } from '../agent/client.js';
import { queuedButWaiting, turnFor } from '../agent/conversation.js';
import { metricText, narrate, type Line } from '../agent/narrate.js';
import { cost, openInterview, respond, type Interview, type InterviewLine } from '../agent/interview.js';
import { RETENTION_DAYS, forget, readLedger, runOf, summary, toJsonl, writeRun } from '../agent/ledger.js';
import { actionsOf, sendTrail } from '../agent/auditTrail.js';
import { silentApiToken } from '../auth/msal.js';
import { browserStore } from '../autosave.js';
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
import { prepareLine, type SpokenPart } from '../agent/prepareLine.js';
import { createSpokenQueue, type SpokenQueue } from '../agent/spokenQueue.js';
import { createServerVoice, type ServerVoice } from '../agent/serverVoice.js';
import { diagnosticsLine, faceWords, outputLine, trailLine, type CloudMode } from '../agent/cloud.js';
import { VoiceCloud } from './VoiceCloud.js';
import { remoteEnabled } from '../remote.js';
import { composeLine, composeStatus } from '../agent/voiceRemote.js';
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
 * **Two doors, one box.** The panel opens on the INTERVIEW: a deterministic driver that reads
 * the case, says what it owes, and asks the question whose answer would settle the most of it.
 * That costs nothing but arithmetic, so it starts by itself and answers land in about a
 * second. The agent RUN — a model, a plan, a budget — is the other door, taken only when
 * somebody asks for an outcome in words. Which one an utterance goes to is never guessed: a
 * figure or a named field is an answer to the interview, and handing something to the model
 * is a control you press.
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

interface Props {
  /** The case on screen. The run starts from a copy of it and never writes back. */
  inputs: ModelInputs;
  /** Called when the reader adopts the run's case as their own. */
  onAdopt?: (scenario: ModelInputs) => void;
  client?: Pick<RunClient, 'createRun' | 'stepRun' | 'steerRun' | 'decideRun'>;
  onClose?: () => void;
  /**
   * Open the microphone as the panel opens. On by default: the panel opens from a tap, and a
   * tap is what iOS requires before a microphone or a spoken line. Opened any other way the
   * start is refused and the button remains.
   */
  autoListen?: boolean;
}

type Said = Line & { id: string };

/**
 * The natural voice, made on the server (`api/_lib/voice/speak.ts`) and played here. One per
 * page, not per panel, so a rest after a run of misses is remembered across a panel closed
 * and reopened. Always on where the server can be asked; the browser's voice is the fallback.
 */
let serverVoice: ServerVoice | null = null;
const natural = (onChange: () => void): ServerVoice | null => {
  if (!remoteEnabled) return null;
  if (!serverVoice) serverVoice = createServerVoice({ onChange });
  return serverVoice;
};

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

/** The natural voice's state in a word or two, for the counter line. */
function naturalWord(k: ServerVoice | null): string {
  return k ? k.state() : 'off (no server)';
}

export function ConversationPanel({ inputs, onAdopt, client = httpClient, onClose, autoListen = true }: Props) {
  const [said, setSaid] = useState<Said[]>([]);
  const [draft, setDraft] = useState('');
  const [run, setRun] = useState<AgentRunView | null>(null);
  /* The local interview. Null only until the opening agenda has been measured. */
  const [interview, setInterview] = useState<Interview | null>(null);

  /*
   * This conversation's line in the ledger.
   *
   * One id for the whole conversation, so each turn rewrites the same run rather than
   * stacking up as separate ones, and `owedAtOpen` captured at the open because that is the
   * only moment it can be read - by the second turn the agenda has already moved.
   */
  const ledger = useRef<{ id: string; owedAtOpen: number; trailed: number } | null>(null);
  /* Read once, at the open. Every past conversation, not this one. */
  const [past, setPast] = useState(() => summary(readLedger(browserStore())));
  const [sureForget, setSureForget] = useState(false);

  /*
   * THE EXPORT IS WHAT CLOSES THE IMPROVEMENT LOOP.
   *
   * `scripts/promote-misses.ts` turns recorded misses into golden cases, and until now it read
   * a file that nothing could produce: the ledger lives in localStorage, so running the
   * detector on real conversations meant opening devtools and copying a key out by hand. A
   * feedback loop with a manual step in the middle is a feedback loop that does not run.
   *
   * JSONL because that is what the detector, the scorer and every log tool already read - the
   * ledger's own `toJsonl`, not a second shape invented at the button.
   */
  const exportLedger = useCallback(() => {
    const runs = readLedger(browserStore());
    if (runs.length === 0) return;
    const url = URL.createObjectURL(new Blob([toJsonl(runs)], { type: 'application/x-ndjson' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `rodge-ledger-${new Date().toISOString().slice(0, 10)}.jsonl`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }, []);

  /* Asked twice, because it cannot be undone and the first click may have been the wrong one. */
  const forgetLedger = useCallback(() => {
    if (!forget(browserStore())) return;
    ledger.current = null;
    setPast(summary([]));
    setSureForget(false);
  }, []);
  const record = useCallback((state: Interview) => {
    const line = ledger.current;
    if (!line) return;
    /* A ledger that will not write does not take the conversation down with it. */
    writeRun(browserStore(), runOf(line.id, state.inputs.technical.region, line.owedAtOpen, state));

    /*
     * And the server's copy, which the agent cannot rewrite. Actions only - which input was
     * set, to what - never an utterance; `src/agent/auditTrail.ts` says why.
     *
     * Deliberately NOT awaited and deliberately silent. Signed out, offline, no database on
     * this deployment: none of them may interrupt somebody mid-sentence, and there is nothing
     * the reader could do about any of them.
     */
    const actions = actionsOf(line.id, state, line.trailed, line.owedAtOpen);
    if (actions.length === 0) return;
    line.trailed += actions.length;
    void silentApiToken()
      .then((token) => sendTrail(actions, token))
      .catch(() => false);
  }, []);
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
  /** A line the voice could not play, so silence is never unexplained. */
  const [unheard, setUnheard] = useState('');
  const [micTrouble, setMicTrouble] = useState<string | null>(null);
  /* Bumped whenever the natural voice or the spoken queue changes state, so the face re-reads them. */
  const [, naturalChanged] = useState(0);
  const [, queueChanged] = useState(0);
  /* The diagnostics line is read off the channel each second while the microphone is on. */
  const [, diagTick] = useState(0);
  useEffect(() => {
    if (!handsFree) return;
    const timer = window.setInterval(() => diagTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [handsFree]);
  const kokoro = useRef<ServerVoice | null>(null);
  if (kokoro.current === null) kokoro.current = natural(() => naturalChanged((n) => n + 1));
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
  /*
   * Every line the ear gets goes through this queue: composed by the model where the server
   * can be asked, then spoken sentence by sentence, each by the natural voice where it has
   * the sentence ready in time and by the browser's own voice where it has not. The order on
   * the ear is the order on the screen. The parts are promises, so the first sentence plays
   * while the second is still being made.
   */
  /** Which voice said each sentence: read out on the counter line under the cloud. */
  const spokenBy = useRef({ natural: 0, browser: 0 });
  const spoken = useRef<SpokenQueue<Line>>(
    createSpokenQueue<Line, SpokenPart[]>({
      prepare: (line, history) => {
        const k = kokoro.current;
        return prepareLine(line, history, {
          compose: composeLine,
          synth: k ? (sentence) => k.synthesise(sentence) : null,
          remote: remoteEnabled,
        });
      },
      play: async (item, live) => {
        const channel = voice.current;
        if (!channel) return;
        if (!item.audio) {
          spokenBy.current.browser += 1;
          await channel.say(item.spoken);
          return;
        }
        for (const part of item.audio) {
          if (!live()) return;
          const audio = await part.audio;
          if (!live()) return;
          if (audio) {
            spokenBy.current.natural += 1;
            await channel.play(part.text, audio);
          } else {
            spokenBy.current.browser += 1;
            await channel.say(part.text);
          }
        }
      },
      label: (line, said) => `${line.from}: ${said}`,
      onChange: () => queueChanged((n) => n + 1),
      /* One reply, one open microphone at its end: not a red face between every sentence. */
      hold: (on) => voice.current?.hold(on),
    }),
  );
  /** Stop the line in progress and drop the ones waiting; what the person says next comes first. */
  const quiet = useCallback(() => {
    spoken.current.flush();
    voice.current?.silence();
  }, []);

  useEffect(() => {
    const channel = createVoice({
      onHeard: (utterance) => {
        setHeard('');
        sendNow.current(utterance);
      },
      onHearing: setHeard,
      onUnheard: () => setUnheard('The voice did not play. Open Text to read it.'),
      onState: (state) => {
        if (state === 'speaking') setUnheard('');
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
    /*
     * Inside the tap that opened the panel (React flushes a click's effects before the
     * gesture lapses), so iOS lets the microphone open and primes both voices. No spoken
     * "Listening." any more: it cost a second before the microphone could start in half
     * duplex, and the face turning red says the same thing sooner.
     */
    if (autoListen && channel.support.listen) {
      setHandsFree(true);
      speakingOn.current = true;
      channel.unlock();
      channel.listen();
    }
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
    spoken.current.push(lines);
  }, []);

  /** The interview's own lines, rendered and spoken through the same path the run uses. */
  const showLines = useCallback((lines: readonly InterviewLine[]) => {
    if (lines.length === 0) return;
    const mapped: Said[] = lines.map((line) => ({
      id: `iv-${(saidCount += 1)}`,
      seq: -1,
      from: line.from,
      text: line.text,
      ...(line.because ? { because: line.because } : {}),
      ...(line.detail ? { detail: line.detail } : {}),
      ...(line.said !== undefined ? { said: line.said } : {}),
    }));
    setSaid((before) => [...before, ...mapped]);
    if (!speakingOn.current) return;
    spoken.current.push(mapped);
  }, []);

  /*
   * The opening agenda, measured once when the panel opens.
   *
   * Deferred by a tick on purpose: `openInterview` is about two hundred engine runs and
   * blocks this thread while it works, so the "reading the case" line has to be painted
   * before it starts or the panel appears to hang on open. Keyed on nothing — the interview
   * belongs to the panel being open, not to the case changing underneath it.
   */
  useEffect(() => {
    let live = true;
    setThinking('Reading the case…');
    const timer = window.setTimeout(() => {
      if (!live) return;
      const opened = openInterview(inputs);
      if (!live) return;
      setInterview(opened.state);
      ledger.current = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        owedAtOpen: opened.state.agenda.obligations.length,
        /*
         * HOW MANY WRITES THE SERVER HAS BEEN TOLD ABOUT, AND WHY IT LIVES IN HERE.
         *
         * It was a ref of its own beside this one, which was correct today and only by
         * accident: both are per-mount and this effect runs once, so a new conversation id
         * always came with a fresh count. Add a "start another conversation" button - an
         * entirely reasonable thing to add - and whoever adds it sets the id and forgets the
         * counter, so the new conversation reports only the writes past the old one's total
         * and its opening writes never reach the audit log at all. Silently.
         *
         * An audit log quietly missing records is the failure this whole thread of work
         * exists to end, so the two cannot be settable apart: one object, one assignment.
         */
        trailed: 0,
      };
      record(opened.state);
      showLines(opened.lines);
      setThinking(null);
    }, 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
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

  /** Hand something to the agent run: a model, a plan and a budget, started on purpose. */
  const askTheModel = useCallback(
    async (utterance: string) => {
      const turn = turnFor(utterance, run?.status ?? null);
      if (turn.kind === 'nothing') return;
      /* Saying something new stops the sentence in progress: a surface you must wait for is
       * the thing hands-free was supposed to remove. */
      quiet();
      spoken.current.heard(utterance);
      setDraft('');
      setBusy(true);
      setSaid((before) => [...before, { ...aside(utterance, 'you') }]);
      try {
        if (turn.kind === 'start') {
          cursor.current = 0;
          /*
           * Started from whatever the interview has answered, where it answered anything.
           * Anyone who has just given ten figures means the case with those figures in it,
           * and starting from the untouched one would quietly throw them away.
           */
          const scenario = interview && interview.writes.length > 0 ? interview.inputs : inputs;
          const { run: started } = await client.createRun({ goal: turn.goal, mode: 'supervised', scenario });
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
    [client, drive, inputs, interview, run],
  );

  /**
   * One turn of the interview: parse, write to the copy, re-measure, report.
   *
   * Yielded to the browser before the engine work for the same reason the opening is: a
   * second of synchronous arithmetic with no painted "working" line reads as a freeze.
   */
  const answerInterview = useCallback(
    async (utterance: string) => {
      if (!interview || interview.closed) return;
      quiet();
      spoken.current.heard(utterance);
      setDraft('');
      setBusy(true);
      setSaid((before) => [...before, aside(utterance, 'you')]);
      setThinking('Working out what that moves…');
      await new Promise((settle) => {
        window.setTimeout(settle, 0);
      });
      try {
        const turn = respond(interview, utterance);
        setInterview(turn.state);
        record(turn.state);
        showLines(turn.lines);
      } catch (error) {
        setSaid((before) => [
          ...before,
          aside(`That could not be worked out: ${error instanceof Error ? error.message : 'the engine refused it'}.`),
        ]);
      } finally {
        setBusy(false);
        setThinking(null);
      }
    },
    [interview, record, showLines],
  );

  /** Which door an utterance goes to. Positional, never inferred from its wording. */
  const send = useCallback(
    async (utterance: string) => {
      if (interview && !interview.closed) return answerInterview(utterance);
      return askTheModel(utterance);
    },
    [answerInterview, askTheModel, interview],
  );

  /** Stop asking and hand the words to the model, when that is what somebody wants. */
  const handOver = useCallback(
    async (utterance: string) => {
      setInterview((before) => (before ? { ...before, closed: true, question: null } : before));
      await askTheModel(utterance);
    },
    [askTheModel],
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
      quiet();
      setHeard('');
      setHandsFree(false);
      return;
    }
    setHandsFree(true);
    speakingOn.current = true;
    /* Inside the tap, so iOS lets the lines that follow play through the primed element. */
    channel.unlock();
    channel.listen();
  }, [handsFree, quiet]);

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
  /*
   * The face. Speaking and working out what to say are read off the channel and the queue;
   * listening is the microphone being open, whether or not words have started, because the
   * red is the reader's cue that they may start.
   */
  const cloudMode: CloudMode =
    voiceState === 'speaking'
      ? 'speaking'
      : busy || spoken.current.preparing() > 0
        ? 'thinking'
        : voiceState === 'listening' || voiceState === 'armed'
          ? 'listening'
          : 'idle';
  const cloudLabel = faceWords(cloudMode, {
    hearing: voiceState === 'listening' || Boolean(heard),
    waiting,
    trouble: micTrouble,
    bargeIn: duplex === 'full',
  });
  /* One control. What a tap does is what the line under the face says it does. */
  const faceTap = useCallback(() => {
    if (cloudMode === 'speaking') {
      quiet();
      return;
    }
    toggleVoice();
  }, [cloudMode, quiet, toggleVoice]);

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
        {onClose ? (
          <button type="button" className="linkButton convClose" onClick={onClose}>
            Close
          </button>
        ) : null}
        {support.listen ? (
          <div className="convFace" data-mode={cloudMode}>
            <button type="button" className="convFaceButton" onClick={faceTap} aria-label={cloudLabel}>
              <VoiceCloud mode={cloudMode} label="" size={112} />
            </button>
            <p className="convState" aria-live="polite">
              {cloudLabel}
            </p>
            {heard ? <p className="convHeard">{heard}</p> : null}
            {unheard ? <p className="convHeard">{unheard}</p> : null}
          </div>
        ) : (
          <h2>Ask the model</h2>
        )}
      </header>

      {micTrouble ? (
        <p className="convMicTrouble" id="conv-mic-trouble">
          {micTrouble}
        </p>
      ) : null}
      {/*
        * His ruling, 2027-01-02: the page has no text on it. The cloud and its one line are the
        * page; the transcript, the typed answer and the details are here for whoever opens them.
        */}
      <details className="convWords">
        <summary>Text</summary>
          {said.length === 0 ? (
            <p className="convEmpty">
              Reading what this case still owes, so the first question is the one worth asking. Answer in whatever
              units you say them in — “forty megawatts”, “eight cents”, “sixty five per cent” — and each answer is
              measured against the engine before the next question. Everything happens on a copy of this case.
            </p>
          ) : null}

          <ol className="convThread">
            {said.map((line) => (
              <li key={line.id} className={`convLine convLine-${line.from}`}>
                {line.text ? <p className="convText">{line.text}</p> : null}
                {line.because ? <p className="convBecause">{line.because}</p> : null}
                {line.detail ? <p className="convBecause">{line.detail}</p> : null}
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
              <button type="button" className="primaryButton" disabled={busy} onClick={() => void askTheModel('yes')}>
                Approve it
              </button>
              <button type="button" className="outlineButton" disabled={busy} onClick={() => void askTheModel('no')}>
                Decline
              </button>
            </div>
          ) : null}

          {support.listen ? (
            <details className="convVoiceMore">
              <summary>Details</summary>
              <div className="convVoice">
                {handsFree && voice.current ? (
                  /* What the engine has reported, as counts: the instrument for a microphone nobody can see into. */
                  <p className="convDiag">
                    {diagnosticsLine(voice.current.diagnostics(), { ...spokenBy.current, naturalState: naturalWord(kokoro.current), composer: composeStatus() })}
                    <br />
                    {outputLine(voice.current.diagnostics())}
                    <br />
                    {trailLine(voice.current.diagnostics())}
                  </p>
                ) : null}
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
                {handsFree ? (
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
              {/*
                * The cost line. This is somebody's machine doing real arithmetic and the figure is
                * theirs to see — an agent whose cost is invisible is one nobody can hold to a budget.
                */}
              {interview && interview.events.length > 0 ? (
                <p className="convCost">
                  {(() => {
                    const spent = cost(interview);
                    const turns = spent.turns === 1 ? '1 turn' : `${spent.turns} turns`;
                    return `${interview.writes.length} answered · ${turns} · ${spent.runs} engine runs · ${spent.ms} ms`;
                  })()}
                </p>
              ) : null}

              {/*
                * What it has failed to understand, across every conversation on this machine.
                *
                * The ledger exists so that "nobody asked it anything" and "it understood everything
                * it was asked" stop reading the same, and a record nothing displays is the same
                * silence in a different place. These are the phrases to teach it next, which is why
                * they are shown to the reader rather than only counted.
                */}
              {past.missed.length > 0 ? (
                <p className="convCost">
                  {`Across ${past.runs === 1 ? 'one conversation' : `${past.runs} conversations`} on this machine it has not read ${
                    past.misses === 1 ? 'one reply' : `${past.misses} replies`
                  }: `}
                  {past.missed.slice(0, 3).map((said, i) => (
                    <span key={said}>
                      {i > 0 ? ', ' : ''}
                      <q>{said}</q>
                    </span>
                  ))}
                  {past.missed.length > 3 ? `, and ${past.missed.length - 3} more.` : '.'}
                </p>
              ) : null}

              {/*
                * What is kept, for how long, and the two things the reader can do about it.
                *
                * Shown whenever anything is recorded, not only when something was missed: a reader who
                * is told their sentences are kept must be able to remove them, and a reader who was
                * told nothing cannot. Saying the retention period beside the buttons is the point -
                * "it is kept" and "it is kept for a month" are different promises, and the second one
                * is the one the code actually makes.
                */}
              {past.runs > 0 ? (
                <p className="convCost">
                  {`Kept on this machine for ${RETENTION_DAYS} days, then dropped.`}{' '}
                  <button type="button" className="linkButton" onClick={exportLedger}>
                    Download the record
                  </button>
                  {' · '}
                  {sureForget ? (
                    <>
                      <button type="button" className="linkButton" onClick={forgetLedger}>
                        Yes, forget it
                      </button>
                      {' · '}
                      <button type="button" className="linkButton" onClick={() => setSureForget(false)}>
                        Keep it
                      </button>
                    </>
                  ) : (
                    <button type="button" className="linkButton" onClick={() => setSureForget(true)}>
                      Forget it
                    </button>
                  )}
                </p>
              ) : null}
              </div>
            </details>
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
              {interview && !interview.closed ? 'Answer' : 'Ask'}
            </button>
          </form>

          {/*
            * The other door, pressed rather than guessed.
            *
            * An outcome — "what price holds a twelve per cent equity return" — is a job for the
            * agent run, which plans, spends a budget and takes minutes. Routing to it on the
            * shape of a sentence would start that run on a misheard answer, so it is a control.
            */}
          {interview && !interview.closed ? (
            <p className="convHandOver">
              <button
                type="button"
                className="linkButton"
                disabled={busy || !draft.trim()}
                onClick={() => void handOver(draft)}
              >
                Ask the model to work on this instead
              </button>
              <span className="convMicNote"> — it plans, spends a budget and takes minutes.</span>
            </p>
          ) : null}
      </details>


      {/*
        * Adopting is explicit, and only once the run has settled.
        *
        * The run works on a copy, so the case on screen is never changed underneath anybody.
        * Offering this mid-run would hand over a half-built case — the agent sets inputs one
        * call at a time and a scenario between two of them is not a case anybody meant. It
        * goes through `hydrate` because it arrived as unknown, like any stored case.
        */}
      {interview && interview.writes.length > 0 && onAdopt && !run ? (
        <p className="convAdopt">
          {interview.writes.length === 1 ? 'One answer is' : `${interview.writes.length} answers are`} on a copy of
          your case.{' '}
          <button type="button" className="linkButton" disabled={busy} onClick={() => onAdopt(interview.inputs)}>
            Use its case as mine
          </button>
        </p>
      ) : null}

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
