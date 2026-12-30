import { describe, expect, it } from 'vitest';
import { ASKABLE } from '../fieldMap.js';
import { inviteFor, parseNamedWrite } from '../parse.js';

/*
 * NEVER INVITE A SENTENCE THE PARSER CANNOT READ.
 *
 * The doubt's offer invited `say "use 24"`. A bare "use 24" is read as an answer to whatever
 * question is STANDING, and by the time it can be said the agent has moved on to the next one.
 * Driving a conversation on 30 Dec 2026: the doubt offered 24 for the construction, the next
 * question was the gearing, "use 24" wrote gearingPct = 24, and the agent replied "Got it - 24%."
 * A wrong input with a plausible read-back - the exact failure the half-read refusals exist to
 * prevent, invited by the sentence meant to help.
 *
 * An offer now names its field, in words taken from the same phrase list parseNamedWrite matches
 * against. This reads every one of them back to keep the two in step: a phrase edit that breaks
 * the round trip fails here rather than in a conversation.
 */
describe('every invited sentence parses back to its own field', () => {
  /*
   * Numeric fields only, because an offer is only ever made for a numeric recommendation. The
   * first version of this test swept every askable field and failed on "set the cooling technology
   * to 24", which is nobody's sentence - the invariant is about offers, not about the whole table.
   */
  it('round-trips for every field an offer can name', () => {
    const broken: string[] = [];
    for (const field of ASKABLE.filter((f) => f.kind === 'number')) {
      const said = `${inviteFor(field)} 24`;
      const got = parseNamedWrite(said);
      if (got?.field.path !== field.path) {
        broken.push(`${field.path}: ${JSON.stringify(said)} -> ${got?.field.path ?? 'NO MATCH'}`);
      }
    }
    expect(broken, `an offer nobody can act on:\n  ${broken.join('\n  ')}`).toEqual([]);
  }, 120_000);

  /* The value has to survive too, or the offer sets the right field to the wrong number. */
  it('carries the figure, not just the field', () => {
    const field = ASKABLE.find((f) => f.path === 'technical.constructionMonths')!;
    const got = parseNamedWrite(`${inviteFor(field)} 24`);
    expect(got?.parsed.value).toBe(24);
  });

  it('reads like a sentence, not a path', () => {
    const field = ASKABLE.find((f) => f.path === 'technical.constructionMonths')!;
    expect(inviteFor(field)).toMatch(/^set the \w/);
    expect(inviteFor(field), 'no doubled article').not.toMatch(/set the the/);
  });
});
