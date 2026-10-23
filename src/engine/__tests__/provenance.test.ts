import { describe, expect, it } from 'vitest';
import { COOLING, REGIONS } from '../reference.js';
import { allProvenance, tally, COOLING_PROVENANCE_FIELDS, REGION_PROVENANCE_FIELDS } from '../provenance.js';
import type { RegionKey } from '../types.js';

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

  /*
   * The cooling profiles, by the same two tests as the regions.
   *
   * Nine fields on three profiles sat in `reference.COOLING` with no entry and the
   * audit passed, because it tallies what it is handed. These read the actual shape of a
   * profile, so the next scalar somebody adds to CoolingProfile fails here until its
   * provenance is written, and every profile is checked for every field.
   */
  it('accounts for every reference field on a cooling profile', () => {
    const fields = Object.keys(COOLING['liquid-dlc']).filter((f) => !NOT_REFERENCE_DATA.has(f));
    expect(fields.length).toBeGreaterThan(5);
    for (const field of fields) {
      expect(
        COOLING_PROVENANCE_FIELDS,
        `CoolingProfile.${field} has no provenance entry — add one in provenance.ts`,
      ).toContain(field);
    }
  });

  it('covers every cooling profile, with no field left out for any of them', () => {
    const keys = Object.keys(COOLING);
    expect(keys.length).toBeGreaterThan(2);
    for (const key of keys) {
      for (const field of COOLING_PROVENANCE_FIELDS) {
        const id = `reference.COOLING.${key}.${field}`;
        const entry = ENTRIES.find((e) => e.id === id);
        expect(entry, `no provenance entry for ${id}`).toBeDefined();
        // The entry quotes the figure it stands for, so a changed constant changes it.
        const carried = JSON.stringify((COOLING as unknown as Record<string, Record<string, unknown>>)[key][field]);
        expect(entry!.method, `${id} does not quote its own value`).toContain(`Value carried: ${carried}.`);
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
    // It settles the station IDENTITY and nothing else.
    //
    // Then 199 estimates to 178, again without the total moving: the 21 `.climate` entries
    // went from estimated to DERIVED, which is where derived 4 to 25 comes from. The six
    // design temperatures per region are now computed here from NOAA Integrated Surface
    // Database (ISD-Lite) hourly observations at the station each region already named —
    // pooled 1995-2024 where the record allows, an 80% per-year completeness floor,
    // nearest-rank percentiles on ASHRAE's definitions. NOAA's archive is US Government
    // work in the public domain and, unlike ashrae-meteo.info and climate.onebuilding.org,
    // its AWS Open Data mirror is actually reachable from this sandbox.
    //
    // This is the first time this column has moved in the honest direction. The 21 station
    // entries above recorded a gap; these 21 close one. They are NOT ASHRAE's published
    // figures and must never be relabelled as such — ASHRAE's design values are licensed
    // and no licensed copy was available — so `audit:climate` check 3 still refuses a
    // `published` claim on a `.climate` entry outright. What check 3 now also does is let
    // `derived` through on conditions, and require the derivation be recorded well enough
    // to re-run: a reachable dataset url, a method that states period, QC rule and
    // percentile convention, and a source that does not pin the values on ASHRAE. Three new
    // selftest breaks cover those three conditions, because allowing `derived` without them
    // would have widened the gate by three and called it progress.
    //
    // The correction was real where it mattered: Rabat's 0.4% cooling design day falls 3.5°C
    // (36.5 to 33.0) and its 2% figure 4.0°C, which is the overstatement of free cooling
    // the repository already suspected at that station. Casablanca moves the other way,
    // +2.5°C. Kuwait moves 0.8°C at most — its estimates were good, and saying so is part of
    // the measurement.
    //
    // Then 245 to 272 and 178 estimates to 205: the cooling topology profiles. Nine fields
    // on three profiles — rack ceiling, floor density, WUE, mechanical cost factor, PUE
    // floor, capture rate and three loop-temperature pairs — had been in `reference.COOLING`
    // with no entry at all, and the audit passed, because it tallied what it was handed
    // rather than what the tables carry. This is the climate-station case again: a gap that
    // already existed, now written down. Nothing became less certain; twenty-seven
    // assumptions the capex line, the PUE check and the water line were already resting on
    // are now labelled as assumptions, each with a route to settling it. The audit now also
    // enumerates the tables and fails on a missing entry, with a SELFTEST that removes one
    // and expects the failure.
    //
    // Then 272 to 274: the mechanical cost factor decomposed into rejection and delivery.
    // One estimate — the common rejection factor the decomposition is anchored on — and
    // one derived entry for the delivery factors and shares back-solved from it.
    //
    // Then 274 to 296: the electrical arrangement table, which carried a cost factor and an
    // installed multiple per arrangement with no entry at all. Eighteen estimates that were
    // already being used, now disclosed (every cost factor, and the multiples that depend on
    // a module count), and four derived multiples for the xN/(x-1) family.
    //
    // Then 296 to 297: DLC_PUE_OVERHEAD_RATIO, which makes the plausible PUE band depend
    // on the cooling topology as well as the climate. One estimate, and it replaces a
    // comparison that was firing on 18 of the 21 shipped regions — the band is an
    // air-cooled anchor and was being read against a derived cold-plate figure.
    //
    // The total holds at 297 while two entries move estimated -> derived: the N and 2N
    // installed-capacity multiples. Their names fix the ratio whatever N is, so they
    // never depended on the module count the other arrangements assume — the old entry
    // called every non-distributed arrangement an estimate because none of them stated
    // one. Now that `assumedModules` does, the two that need no count are derived.
    expect(t.total).toBe(297);
    expect(t.published).toBe(42);
    expect(t.derived).toBe(32);
    expect(t.estimated).toBe(223);
    // Grid intensity is the one column read straight off a published dataset,
    // 20 regions of it plus Northern Virginia's national-average stand-in, plus
    // the template's own critical path which is recomputed from the template.
    //
    // 44 to 64: the 21 climate derivations were run against data read here, so 20 of them
    // are verified. Abuja is the exception and stays unverified by its own override — only
    // 2023 and 2024 clear the QC floor at Nnamdi Azikiwe, and a two-year period of record
    // is not something this repository should let itself call settled, even though the
    // figures hold at every floor down to zero across 20 years.
    expect(t.verified).toBe(64);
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
