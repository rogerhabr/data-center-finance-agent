/**
 * What Rodge knows without a model: the product's own lexicon, and what he can do.
 *
 * "What is PUE?" used to be read as an answer to whatever he had just asked — in one
 * measured run "what does N plus one mean" became a one-megawatt hall — and outside the
 * interview it was handed to a panel that cannot run without a key. The hundred and
 * eighty terms the help panel already defines were never spoken. This reads them.
 *
 * It is a lookup, not a language model. A term is explained when the sentence asks about
 * it in a shape a person uses ("what is", "what does X mean", "explain", "define") and the
 * term, or the acronym it carries, is in the sentence. The meaning spoken is the lexicon's
 * own line, authored and reviewed with the rest of the help; nothing is composed here.
 */
import { PUE_ANNUAL_LABEL } from '../engine/reference.js';
import { LEXICON, type LexiconEntry } from '../help/lexicon.js';
import { STAGES, type Stage } from '../state.js';

/** Asking what something is or means, rather than answering with a figure. */
export const EXPLAINS =
  /\b(what(?:'s| is| are| does|'re)\b|explain|define|definition of|meaning of|tell me about|what do you mean by|remind me what)\b/i;

/**
 * A sentence shaped as a question rather than an answer, so the interview never reads
 * it as one. "how much" is excluded: a person answering "how much? ten megawatts" is
 * answering, and the question word is the parser's cue to look for a figure.
 */
export const QUESTION_LIKE = /^\s*(what|why|which|when|where|who|is|are|does|do|can|could|should|would|how (?!much|many)|explain|define|tell me)\b|\?\s*$/i;

/**
 * Short names people use for terms whose lexicon entry is named differently.
 *
 * Exported only so a test can check every target still names an entry. `termIn` drops an
 * alias whose target has gone, silently, which is how the 'Design PUE' alias survived six
 * weeks after the screen renamed that box: asking in words returned nothing from the alias
 * and the abbreviation was answered by a different entry, so neither path looked broken.
 */
export const ALIASES: ReadonlyArray<[RegExp, string]> = [
  // The bare word means the headline figure: the annual one, which is what the screen shows.
  [/\bp\.?u\.?e\.?\b|power usage effectiveness/i, PUE_ANNUAL_LABEL],
  [/\bw\.?u\.?e\.?\b|water usage effectiveness/i, 'WUE'],
  [/\bn ?\+ ?1\b|n plus one|two ?n\b|2n\b|redundan/i, 'Electrical redundancy'],
  [/\bd\.?s\.?c\.?r\.?\b|debt service cover/i, 'DSCR covenant'],
  [/\bgearing|loan to cost|debt to equity|debt ?\/ ?equity/i, 'Debt / equity'],
  [/\btier\b/i, 'Target Uptime tier'],
  [/\bi\.?r\.?r\.?\b/i, 'Levered IRR (with TV)'],
  [/\bd\.?l\.?c\.?\b|direct to chip|direct-to-chip|cold plate/i, 'DLC racks — total load'],
  [/\bc\.?d\.?u\.?\b/i, 'CDU nominal duty'],
  [/\bcrah\b/i, 'FWS supply to CRAHs'],
  [/\bbasis\b/i, 'Basis'],
  [/\bledger\b/i, 'Ledger'],
];

export interface Explanation {
  term: string;
  meaning: string;
  /** Where it lives, as the lexicon says it, e.g. "03 Architecture". */
  where: string;
}

const ALL: readonly LexiconEntry[] = LEXICON.flatMap((g) => g.entries);

const normalise = (text: string) => text.toLowerCase().replace(/[^a-z0-9+/ ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The lexicon entry a sentence is asking about, or null. Longest literal match wins; aliases next. */
export function termIn(said: string): LexiconEntry | null {
  const text = ` ${normalise(said)} `;
  let best: LexiconEntry | null = null;
  let bestLength = 0;
  for (const entry of ALL) {
    const term = normalise(entry.term);
    if (term.length > bestLength && text.includes(` ${term} `)) {
      best = entry;
      bestLength = term.length;
    }
  }
  if (best) return best;
  for (const [pattern, term] of ALIASES) {
    if (pattern.test(said)) {
      const entry = ALL.find((e) => e.term === term);
      if (entry) return entry;
    }
  }
  return null;
}

/** The explanation to speak, when the sentence asks for one and names a term Rodge knows. */
export function explainTerm(said: string): Explanation | null {
  if (!EXPLAINS.test(said)) return null;
  const entry = termIn(said);
  if (!entry) return null;
  return { term: entry.term, meaning: entry.meaning, where: entry.where };
}

/** The spoken form: the meaning, then where to find it when it is on a stage. */
export function explanationLine(e: Explanation): string {
  const onStage = /^\d\d /.test(e.where) ? ` It is on ${e.where.replace(/^\d\d /, 'the ')} stage.` : '';
  return `${e.term}: ${e.meaning}${onStage}`;
}

/* ------------------------------------------------------------------------ navigation */

export type NavigateTarget = 'landing' | Stage;

const TO_LANDING = /\b(back to|go to|take me to|open|show me|return to)\b.*\b(projects?|landing|home|start|saved (?:cases|models)|front page|main page)\b|\b(go home|go back home|close (?:the |this )?(?:model|case|project))\b/i;
const GOES = /\b(go to|take me to|open|show me|switch to|jump to|back to)\b/i;

/** Levenshtein distance, stopped early: all that is asked is whether it is at most one. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Singular, so "sensitivities" meets "sensitivity" and "quantity" meets "quantities". */
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/(?<!s)s$/, '');

/** Words that carry no part of a stage's name. */
const LINKING = new Set(['of', 'the', 'a', 'an', 'and']);

/**
 * The stage a sentence names: by its rail label exactly, else within one letter a word.
 *
 * "Go to cast bases" was heard for "go to cost basis" in a live session and reached no
 * stage, so it drew the help line. A label now also matches when each of its words is in
 * the sentence within one edit — cast/cost, bases/basis — for words of four letters or
 * more, where a single slip cannot turn one stage word into another. Exact wins; a close
 * match is used only when exactly one stage is close, because "cast" is one letter from
 * both "cost" and "case", and a tie is a guess.
 */
function stageIn(said: string): Stage | null {
  const text = said.toLowerCase();
  let best: Stage | null = null;
  let bestLength = 0;
  for (const stage of STAGES) {
    const label = stage.label.toLowerCase();
    if (label.length > bestLength && text.includes(label)) {
      best = stage.key;
      bestLength = label.length;
    }
  }
  if (best) return best;

  const words = text.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  const close = STAGES.filter((stage) => {
    const parts = stage.label.toLowerCase().split(/\s+/).filter((w) => !LINKING.has(w));
    return parts.every((part) => words.some((w) => (part.length >= 4 && w.length >= 4 ? withinOneEdit(stem(w), stem(part)) : w === part)));
  });
  return close.length === 1 ? close[0].key : null;
}

/** Where a sentence asks to go, or null. The projects page, or a stage by its rail label. */
export function navigationIn(said: string): NavigateTarget | null {
  if (TO_LANDING.test(said)) return 'landing';
  if (!GOES.test(said)) return null;
  return stageIn(said);
}

/**
 * A stage named on its own, with no verb: the answer to "which stage shall I open?".
 * The projects page by its words, otherwise the longest rail label in the sentence.
 */
export function stageNamedIn(said: string): NavigateTarget | null {
  if (/\b(projects?|landing|home|front page|main page|saved (?:cases|models))\b/i.test(said)) return 'landing';
  return stageIn(said);
}

/** The stages, by name, for the question. */
export function stageChoices(): string {
  const labels = STAGES.map((s) => s.label);
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

/** The label a stage is spoken by. */
export function stageLabel(target: NavigateTarget): string {
  if (target === 'landing') return 'the projects page';
  return STAGES.find((s) => s.key === target)?.label ?? target;
}

/* ------------------------------------------------------------------------------ help */

const ASKS_HELP = /^\s*(help|what can you do|what can i (?:say|ask)|what do you (?:do|understand)|how does this work)\b/i;
/*
 * Asking what there is to talk about, anywhere in the sentence: "can you tell me what is
 * the topics" drew the help line only because it fell through everything else. Phrases
 * that only ever mean "what can you do" — never an instruction — so they are safe to read
 * wherever they sit.
 */
const ASKS_TOPICS =
  /\b(?:what (?:are|is) (?:the |your )?(?:topics?|options?|commands?)|what (?:topics?|options?|commands?)|which (?:topics?|commands?)|what can (?:you|i) (?:help (?:me )?with|talk about)|what do you know about|list (?:the |your )?(?:topics|commands|options)|what are my options)\b/i;

export function asksHelp(said: string): boolean {
  return ASKS_HELP.test(said) || ASKS_TOPICS.test(said);
}

/**
 * What Rodge can take, said once in plain words. This replaces the old hand-off to a
 * panel that could not run either: when a sentence cannot be read, the useful reply is
 * the list of things that can be.
 */
export function helpLine(): string {
  return (
    'I can set a field — say "set the gearing to sixty percent" or "use two N on the electrical side" — ' +
    'answer a figure, like "what is the minimum DSCR", explain a term, like "what is PUE", ' +
    'read the workbook, like "how is the equity IRR computed" or "which sheet has the IDC", ' +
    'build a case from scratch and go back to any of its questions — "go back to the total" — ' +
    'or take you to a stage or back to the projects page.'
  );
}

/** The shorter line for the second miss in a row, so the same sentence is never said twice. */
export function stillNotLine(): string {
  return 'Still not reading that one. Try the field on its stage, or say "help" for what I can hear.';
}
