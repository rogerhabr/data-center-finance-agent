import { describe, expect, it } from 'vitest';
import { REGIONS } from '../reference';
import { allProvenance, tally, REGION_PROVENANCE_FIELDS } from '../provenance';
import type { RegionKey } from '../types';

/**
 * Provenance is a contract, not a comment.
 *
 * The rule this file enforces is in CLAUDE.md: every reference value is
 * `published`, `derived` or `estimated`, and which one it is has to be stated
 * where it lives. Prose cannot enforce that — a later change adds a field, nobody
 * writes an entry, and the model quietly grows another assumption. So the
 * completeness check is a test, and it fails on the field rather than on review.
 *
 * The sharpest rule here is that `published` plus `verified: false` is an error.
 * That combination is a citation to a source nobody opened, which reads as more
 * authoritative than an admitted guess while being worth less. The first version
 * of the registry shipped 21 of them and the audit caught it.
 */

const REGION_KEYS = Object.keys(REGIONS) as RegionKey[];
const ENTRIES = allProvenance(REGION_KEYS);

/**
 * Fields on a region that are reference data and therefore need provenance, as
 * against identity and presentation. `key`, `label` and `country` name the row;
 * `note` is prose. Everything else is a number somebody has to defend.
 */
const NOT_REFERENCE_DATA = new Set(['key', 'label', 'country', 'note']);

describe('every reference value has a provenance entry', () => {
  /**
   * The test that catches the next field somebody adds.
   *
   * It reads the actual shape of a region rather than a hand-maintained list, so
   * adding `wetBulbC` or `landAvailabilityHa` to RegionProfile fails here until
   * its provenance is written.
   */
  it('accounts for every reference field on a region', () => {
    const fields = Object.keys(REGIONS[REGION_KEYS[0]]).filter((f) => !NOT_REFERENCE_DATA.has(f));
    for (const field of fields) {
      expect(
        REGION_PROVENANCE_FIELDS,
        `RegionProfile.${field} has no provenance entry — add one in provenance.ts`,
      ).toContain(field);
    }
  });

  it('covers every region, with no field left out for any of them', () => {
    for (const key of REGION_KEYS) {
      for (const field of REGION_PROVENANCE_FIELDS) {
        const id = `regions.${key}.${field}`;
        expect(
          ENTRIES.some((e) => e.id === id),
          `no provenance entry for ${id}`,
        ).toBe(true);
      }
    }
  });

  it('has no duplicate ids, so an override replaces rather than shadows', () => {
    const seen = new Set<string>();
    for (const e of ENTRIES) {
      expect(seen.has(e.id), `duplicate provenance id ${e.id}`).toBe(false);
      seen.add(e.id);
    }
  });
});

describe('an entry cannot claim more than it has', () => {
  /** The one that matters. A citation nobody opened is worse than a stated guess. */
  it('never claims published without having been verified', () => {
    const t = tally(ENTRIES);
    expect(
      t.unverifiedClaims.map((e) => e.id),
      'these claim basis "published" but verified is false',
    ).toEqual([]);
  });

  it('dates every verification', () => {
    for (const e of ENTRIES) {
      if (!e.verified) continue;
      expect(e.verifiedOn, `${e.id} is verified with no verifiedOn date`).toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
      );
    }
  });

  it('gives a published entry somewhere to read it', () => {
    for (const e of ENTRIES) {
      if (e.basis !== 'published') continue;
      expect(e.url, `${e.id} is published but names no url`).toBeTruthy();
    }
  });

  /**
   * An estimate is allowed. An estimate with no route to settling it is not — that
   * is a value nobody can ever discharge, which is how an assumption becomes
   * permanent.
   */
  it('gives every unsettled entry a route to settling it', () => {
    const t = tally(ENTRIES);
    expect(
      t.noRoute.map((e) => e.id),
      'these are unverified with neither url nor verifyAt',
    ).toEqual([]);
  });

  it('says how every value was obtained, at more than a token length', () => {
    for (const e of ENTRIES) {
      expect(e.method.length, `${e.id} has no real method`).toBeGreaterThan(40);
      expect(e.source.length, `${e.id} has no source`).toBeGreaterThan(0);
    }
  });
});

describe('what the model is standing on', () => {
  /**
   * Not a threshold to pass — a number to watch. It is deliberately asserted so
   * that a change which increases the count of estimates has to come here and say
   * so in a diff rather than slipping in.
   */
  it('reports the current mix, so a regression in it is visible in a diff', () => {
    const t = tally(ENTRIES);
    // Moved from 206 by the programme and procurement timing block: six estimates
    // and one derived figure. Every one of the six is a *share* of a duration the
    // user sets rather than a prediction of one, which is why they are honest
    // estimates and not missing citations — the contractor's programme and the
    // client's procurement procedure replace them wholesale.
    // Then 213 to 214 by the delivery share of the mechanical plant package, which the
    // cooling capacity overlap is costed on. One estimate, and the only one that feature
    // needed: the overlap's effect on equipment counts and on heat rejection is
    // arithmetic, but how a mechanical package divides between delivery and rejection is
    // a judgement, and it is the number the whole capex impact turns on.
    // Then 214 to 218 by the air side, which was previously modelled as one bank of
    // handlers against the air IT load and is now two systems against two loads. Four
    // estimates: the fan wall and electrical room CRAH unit duties, the UPS efficiency
    // and the switchgear loss. The last two are the more consequential, because they
    // introduce a cooling load the model did not previously carry at all — the UPS and
    // switchgear rooms were producing heat that nothing rejected.
    // Then 218 to 239 by the station each region's design conditions belong to: 21
    // estimates, one per region, and every one of them currently null.
    //
    // This is the rare case where the estimate count going UP is the honest direction.
    // Nothing became less certain. Twenty-one design-condition blocks were already
    // representative rather than sourced, and there was no field anywhere in the type for
    // the station, the WMO number, the elevation or the edition — so the gap was real and
    // invisible, and the table read as if the figures were station data. Twenty-one
    // explicit "no station identified" entries are what that gap looks like once it is
    // written down. `npm run audit:climate` counts them and refuses to let the climate
    // entry claim `published` while any of them is null.
    // Then 239 to 245 by the named scenarios: six moves across five columns, five
    // of them estimates and one derived (the downside price leg, the exact
    // reciprocal of the growth factor).
    //
    // This one is NOT the honest direction in the way the climate entries were.
    // Those twenty-one recorded a gap that already existed; these six are new
    // quantities, newly introduced, and five of them are guesses in the precise
    // sense that nobody here has opened the publication the figure is attributed
    // to. Turner & Townsend, CBRE and the Federal Reserve all fail at DNS from
    // this sandbox. The count that is meant to fall went up by five to buy a
    // scenario grid, and the three `verifyAt` addresses are what makes that a
    // debt with a repayment schedule rather than a write-off. Three of the eight
    // scenario columns — the break-evens — carry no assumed figure at all, which
    // is why they are the ones to lead with.
    // Then 220 estimates to 199, without the total moving: the 21 station entries went
    // from estimated to published. Every region now names the met station its design
    // conditions belong to, read from klimaat/StationFinder's MIT-licensed mirror of the
    // ASHRAE station list — the repository was cloned and js/stations_2025.json opened, so
    // this is `published` and `verified` in the narrow sense the registry means: somebody
    // here opened the file and saw these rows.
    //
    // It settles the station IDENTITY and nothing else. The six design temperatures in
    // every climate block are still estimates, because ASHRAE's design values are licensed
    // and a public mirror does not carry them. `audit:climate` check 3 now refuses a
    // `published` claim on a `.climate` entry outright, rather than only while a station
    // was missing — the old wording stopped being able to fire the moment the stations
    // were filled in, and its own selftest break went unnoticed, which is what a selftest
    // is for.
    expect(t.total).toBe(245);
    expect(t.published).toBe(42);
    expect(t.derived).toBe(4);
    expect(t.estimated).toBe(199);
    // Grid intensity is the one column read straight off a published dataset,
    // 20 regions of it plus Northern Virginia's national-average stand-in, plus
    // the template's own critical path which is recomputed from the template.
    expect(t.verified).toBe(44);
  });

  it('has grid intensity verified for every region, since that source is reachable', () => {
    for (const key of REGION_KEYS) {
      const e = ENTRIES.find((x) => x.id === `regions.${key}.gridIntensityKgPerKwh`)!;
      expect(e).toBeDefined();
      if (key === 'abu-dhabi') {
        // The documented Barakah override: derived from the national figure, and
        // honest that the adjustment itself is not published.
        expect(e.basis).toBe('derived');
        expect(e.verified).toBe(false);
        expect(e.verifyAt).toBeTruthy();
      } else {
        expect(e.basis, `${key} grid intensity`).toBe('published');
        expect(e.verified, `${key} grid intensity`).toBe(true);
      }
    }
  });
});
