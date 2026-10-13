/**
 * Is every design condition attached to a station?
 *
 * This repository's own rule is that a design condition without a station is not a design
 * condition. That rule lived in a comment and was enforced by nothing — and the data
 * showed it: twenty-one regions each carried six precise design temperatures with no
 * station, no WMO number and no elevation anywhere in the type, so there was nowhere to
 * put one even for somebody who had gone and looked it up.
 *
 * `station` is now a required field on every region and every row is `null`, which is the
 * honest value. This audit does three things with that:
 *
 *   1. Counts the regions with no station identified, and gates the count so it can only
 *      fall. Twenty-one today. That is the number the work is measured against.
 *   2. Refuses an incomplete station. A name with no WMO, or a WMO with no edition, is
 *      the appearance of provenance without the substance — worse than null, because null
 *      is visibly empty.
 *   3. Cross-checks the data against what the provenance registry CLAIMS about it. A
 *      `.climate` entry may never claim `published` — ASHRAE's design values are licensed,
 *      no licensed copy was available, and the figures here are computed from NOAA instead.
 *      It MAY claim `derived`, and then has to carry the derivation: a reachable dataset
 *      url, a method substantial enough to re-run, and a source that does not pin the
 *      values on a publication nobody opened. This is the check that stops the registry and
 *      the table drifting apart in either direction — overclaiming a citation, or
 *      understating work that was actually done.
 *
 * And it checks the figures are ordered. Six percentiles of one distribution have to run
 * cold to hot; a block that does not is mis-transcribed, and that is the single most
 * likely error when twenty-one of these are copied out of a handbook by hand.
 *
 *   npm run audit:climate
 *   SELFTEST=1 npm run audit:climate     break it deliberately, require each break caught
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The gate: regions with no station identified, as measured today.
 *
 * It is not a target and it is not round by choice — it is the count. Lower it whenever a
 * station is settled. It must never be raised: a new region without a station is a new
 * undefensible design condition, and the point of the number is that adding one has to be
 * a deliberate act that edits this line.
 *
 * 21 to 0. Every region now names a station, read from klimaat/StationFinder's MIT-licensed
 * mirror of the ASHRAE station list. At zero the ceiling stops being a countdown and starts
 * being an invariant: a region added without a station fails this immediately.
 *
 * The design temperatures in each climate block are no longer estimates: they are derived
 * from NOAA ISD-Lite hourly observations at these same stations, which are public domain
 * and reachable from here, unlike ASHRAE's licensed design values. Check 3 below still
 * refuses to let a climate entry claim 'published' — that part has not changed and is now
 * an invariant rather than a countdown — but it allows 'derived' on conditions.
 */
const STATIONLESS_CEILING = 0;

const SELFTEST = process.env.SELFTEST === '1';

/** Read the tables out of the TypeScript, the way audit:provenance does. */
function load(mutate = '') {
  const dir = mkdtempSync(join(tmpdir(), 'climate-'));
  const entry = join(dir, 'run.ts');
  writeFileSync(
    entry,
    `import { REGIONS } from '${process.cwd()}/src/engine/reference';
     import { allProvenance } from '${process.cwd()}/src/engine/provenance';
     const regions = Object.values(REGIONS).map((r) => ({
       key: r.key, label: r.label, country: r.country,
       station: r.station, climate: r.climate,
     }));
     const climateEntries = allProvenance(Object.keys(REGIONS))
       .filter((e) => e.id.endsWith('.climate') || e.id === 'climate')
       .map((e) => ({
         id: e.id, basis: e.basis, verified: e.verified === true,
         source: e.source ?? '', url: e.url ?? '', method: e.method ?? '',
       }));
     const stationEntries = allProvenance(Object.keys(REGIONS))
       .filter((e) => e.id.endsWith('.station'))
       .map((e) => ({ id: e.id, basis: e.basis, verified: e.verified === true }));
     const out = { regions, climateEntries, stationEntries };
     ${mutate}
     console.log(JSON.stringify(out));`,
  );
  const stdout = execFileSync('npx', ['tsx', entry], { encoding: 'utf8', cwd: process.cwd() });
  return JSON.parse(stdout.trim().split('\n').pop());
}

/** Cold to hot, which six percentiles of one distribution must be. */
const ORDER = ['heating996C', 'heating99C', 'meanC', 'cooling2C', 'cooling1C', 'cooling04C'];

function inspect({ regions, climateEntries, stationEntries = [] }) {
  const findings = [];
  const checks = [];

  // ---------------------------------------------------------- 1. the station itself
  const stationless = regions.filter((r) => r.station === null);
  const identified = regions.filter((r) => r.station !== null);

  checks.push('stationless count against the ceiling');
  if (stationless.length > STATIONLESS_CEILING) {
    findings.push(
      `${stationless.length} regions have no station, above the ceiling of ${STATIONLESS_CEILING}. ` +
        'The ceiling only moves down: a new region without a station is a new design condition ' +
        'nobody can check.',
    );
  }

  checks.push('every identified station is complete');
  for (const r of identified) {
    const s = r.station;
    const missing = [];
    if (!s.name || !String(s.name).trim()) missing.push('name');
    // A WMO number is five or six digits, as a string, with its leading zeros intact.
    if (!/^\d{5,6}$/.test(String(s.wmo ?? ''))) missing.push('wmo (five or six digits)');
    if (typeof s.elevationM !== 'number' || !Number.isFinite(s.elevationM)) {
      missing.push('elevationM');
    }
    if (!s.edition || !String(s.edition).trim()) missing.push('edition');
    if (missing.length) {
      findings.push(
        `${r.key} names a station but it is incomplete — missing ${missing.join(', ')}. ` +
          'A half-filled station is worse than none: it looks like provenance and is not.',
      );
    }
  }

  checks.push('no two regions share one station');
  const byWmo = new Map();
  for (const r of identified) {
    const wmo = String(r.station.wmo);
    if (byWmo.has(wmo)) {
      findings.push(
        `${r.key} and ${byWmo.get(wmo)} both claim WMO ${wmo}. Two cities cannot share a ` +
          'station; one of them is carrying the other’s design day.',
      );
    }
    byWmo.set(wmo, r.key);
  }

  // ------------------------------------------------- 2. the figures are a distribution
  checks.push('every climate block runs cold to hot');
  for (const r of regions) {
    for (let i = 1; i < ORDER.length; i += 1) {
      const colder = r.climate[ORDER[i - 1]];
      const warmer = r.climate[ORDER[i]];
      if (!(warmer >= colder)) {
        findings.push(
          `${r.key} has ${ORDER[i]} = ${warmer}°C below ${ORDER[i - 1]} = ${colder}°C. ` +
            'Six percentiles of one distribution cannot run backwards, so this block is ' +
            'mis-transcribed.',
        );
      }
    }
  }

  /*
   * 3. The registry must not outrun the table — restated once the table caught up.
   *
   * This used to read "claims published while any station is null", and it stopped being
   * able to fire the moment all 21 stations were identified: its own selftest break went
   * unnoticed, which is exactly the failure mode a selftest exists to surface. A check
   * whose premise has been satisfied is not a passing check, it is an absent one.
   *
   * The two claims are now separated, because knowing WHICH station a design condition
   * belongs to is not the same as having read the condition, and collapsing them is the
   * defect this whole file guards against.
   */
  checks.push('the provenance claim matches what the table can support');

  /*
   * 3a. Design values may now be `derived`. They still may never be `published`.
   *
   * This check used to refuse `published` OR `verified`, on the ground that nothing here
   * had read a design temperature from anything. Half of that is now false and half is
   * permanent, and collapsing the two is what the restatement separates.
   *
   * The permanent half: ASHRAE's design values are licensed, no licensed copy was
   * available, and nothing in this repository has read one. So `published` stays refused
   * outright — not as a countdown with a premise that can quietly be satisfied, but as an
   * invariant. Buying a Handbook licence and reading the tables is what lifts it, and that
   * is a deliberate edit to this block, which should also replace the source, url and
   * method that the second half below insists on.
   *
   * The half that changed: the figures ARE now computed, from NOAA ISD-Lite hourly
   * observations that are public domain and that this sandbox can actually reach. Refusing
   * `verified` on them would be the mirror image of the original defect — understating what
   * was done is as misleading as overstating it. So `derived` and `verified` are allowed,
   * and what is checked instead is that the derivation is recorded well enough for somebody
   * to re-run it: a reachable dataset url, a method of real substance, and a source that
   * does not pin the VALUES on a publication nobody opened.
   */
  for (const entry of climateEntries) {
    if (entry.basis === 'published') {
      findings.push(
        `provenance entry ${entry.id} claims basis 'published', but no design temperature ` +
          'in this repository has been read from a published source. ASHRAE design values ' +
          'are licensed data and no licensed copy was available; the figures carried here ' +
          'are derived from NOAA observations. A published claim here is the ' +
          'unfalsifiable-looking citation the rules forbid.',
      );
      continue;
    }

    if (entry.basis !== 'derived' && !entry.verified) continue;

    // Claiming the figures were computed means the computation has to be on the record.
    if (!/^https?:\/\//.test(entry.url)) {
      findings.push(
        `provenance entry ${entry.id} claims basis '${entry.basis}'` +
          `${entry.verified ? ' and verified' : ''}, but carries no dataset url. A derived ` +
          'design condition nobody can re-derive is an assertion, not a derivation.',
      );
    }
    if (entry.method.length < 400) {
      findings.push(
        `provenance entry ${entry.id} claims basis '${entry.basis}' but its method is ` +
          `${entry.method.length} characters. A derivation has to state the period of ` +
          'record, the QC rule and the percentile convention, or the figure cannot be ' +
          'checked by hand.',
      );
    }
    // Attributing a computed figure to the body whose figures are licensed and unread is
    // exactly the citation this file exists to stop, whatever the basis field says.
    if (/\bASHRAE\b/.test(entry.source)) {
      findings.push(
        `provenance entry ${entry.id} is '${entry.basis}' but names ASHRAE in its source. ` +
          'The percentile DEFINITIONS are ASHRAE’s and belong in the method; the values ' +
          'came from somewhere else and the source field has to say where, or the entry ' +
          'reads as an ASHRAE citation nobody can check.',
      );
    }
  }

  // 3b. Station identity. This one may claim published — it was read — but only while every
  // region actually has a complete station to point at.
  const incomplete = regions.filter(
    (r) => r.station === null || !r.station.wmo || !r.station.name || r.station.elevationM == null,
  );
  for (const entry of stationEntries) {
    if (incomplete.length > 0 && (entry.basis === 'published' || entry.verified)) {
      findings.push(
        `provenance entry ${entry.id} claims basis '${entry.basis}'` +
          `${entry.verified ? ' and verified' : ''}, while ${incomplete.length} region(s) ` +
          'have no station or an incomplete one. A published station list that is missing ' +
          'rows is a citation nobody can check.',
      );
    }
  }

  return { findings, checks, stationless, identified };
}

/* ----------------------------------------------------------------------- reporting */

function report() {
  const data = load();
  const { findings, checks, stationless, identified } = inspect(data);

  console.log('\nCLIMATE\n');
  console.log(`  regions                      ${data.regions.length}`);
  console.log(`  station identified           ${identified.length}`);
  console.log(`  no station                   ${stationless.length}  (ceiling ${STATIONLESS_CEILING})`);
  console.log(`  checks run                   ${checks.length}`);

  if (stationless.length) {
    console.log('\n  awaiting a station — these carry representative figures, not a design basis:\n');
    const names = stationless.map((r) => `${r.label}, ${r.country}`);
    for (const chunk of chunked(names, 3)) console.log(`    ${chunk.join(' · ')}`);
    console.log(
      '\n  Settle each from the .stat or .ddy block for the actual station: ashrae-meteo.info\n' +
        '  by WMO or lat/long, or climate.onebuilding.org. Both are refused by this sandbox’s\n' +
        '  egress policy, so this cannot be done from here without widening network access.',
    );
  }

  console.log('');
  if (findings.length) {
    console.log(`audit:climate failed — ${findings.length} finding(s):\n`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    `audit:climate passed — ${checks.length} checks, ${stationless.length} region(s) ` +
      'awaiting a station. Every region names the station its design conditions were ' +
      'computed from, and nothing here claims ASHRAE published them: the figures are ' +
      'derived from NOAA ISD-Lite hourly observations at those stations, each over the ' +
      'period of record in its station.edition. Run SELFTEST=1 to prove these checks ' +
      'can still fail.',
  );
}

function chunked(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

/* ----------------------------------------------------------------------- selftest */

/**
 * Prove each check can fail.
 *
 * The checks run against data loaded out of the TypeScript, so the breaks are applied to
 * the loaded object rather than to the source — which keeps the real tables untouched and
 * makes each break exactly one fault rather than whatever a text substitution happens to
 * produce. Each break names the check it must trip; tripping a different one is a miss,
 * because a count cannot tell four working detectors from one that fails at everything.
 */
function selftest() {
  const base = load();
  const breaks = [
    [
      'a region with no station is added past the ceiling',
      'stationless count against the ceiling',
      (d) => {
        d.regions.push({ ...d.regions[0], key: 'extra', label: 'Extra', station: null });
      },
    ],
    [
      'a station with no WMO number',
      'every identified station is complete',
      (d) => {
        d.regions[0].station = { name: 'Somewhere', wmo: '', elevationM: 5, edition: '2021' };
        // Every other region gets one too, so the registry check below does not also fire.
        for (const r of d.regions) {
          if (r.station === null) {
            r.station = { name: 'X', wmo: String(10000 + d.regions.indexOf(r)), elevationM: 1, edition: '2021' };
          }
        }
      },
    ],
    [
      'a WMO number that is not five or six digits',
      'every identified station is complete',
      (d) => {
        for (const r of d.regions) {
          r.station = { name: 'X', wmo: '42', elevationM: 1, edition: '2021' };
        }
      },
    ],
    [
      'two regions sharing one station',
      'no two regions share one station',
      (d) => {
        for (const r of d.regions) {
          r.station = { name: 'Kuwait International', wmo: '40582', elevationM: 55, edition: '2021' };
        }
      },
    ],
    [
      'a climate block that runs backwards',
      'every climate block runs cold to hot',
      (d) => {
        d.regions[0].climate.cooling04C = d.regions[0].climate.heating996C - 1;
      },
    ],
    [
      'the registry claiming the design values are published',
      'the provenance claim matches what the table can support',
      (d) => {
        for (const e of d.climateEntries) {
          e.basis = 'published';
          e.verified = true;
        }
        if (d.climateEntries.length === 0) {
          d.climateEntries.push({ id: 'climate', basis: 'published', verified: true });
        }
      },
    ],
    // The three below cover the half of check 3a that is new. `derived` is now a legal
    // claim, so each thing that makes it defensible needs its own break — otherwise
    // allowing `derived` would have quietly widened the gate by three.
    [
      'a derived climate entry with no dataset url',
      'the provenance claim matches what the table can support',
      (d) => {
        for (const e of d.climateEntries) e.url = '';
      },
    ],
    [
      'a derived climate entry whose method is too thin to re-derive',
      'the provenance claim matches what the table can support',
      (d) => {
        for (const e of d.climateEntries) e.method = 'Computed from hourly data.';
      },
    ],
    [
      'a derived climate entry citing ASHRAE for its values',
      'the provenance claim matches what the table can support',
      (d) => {
        for (const e of d.climateEntries) {
          e.source = 'ASHRAE Handbook of Fundamentals Ch. 14 station tables';
        }
      },
    ],
    [
      'a station removed while the registry calls the station list published',
      'the provenance claim matches what the table can support',
      (d) => {
        d.regions[0].station = null;
        for (const e of d.stationEntries) {
          e.basis = 'published';
          e.verified = true;
        }
      },
    ],
  ];

  let caught = 0;
  for (const [name, expect, breakIt] of breaks) {
    const copy = JSON.parse(JSON.stringify(base));
    breakIt(copy);
    const { findings } = inspect(copy);
    // Which check fired, not how many. A break that trips everything is a page falling
    // over, not a detector discriminating.
    const hit = findings.length > 0 && firedChecks(copy).includes(expect);
    if (hit) caught += 1;
    console.log(
      `  ${hit ? 'caught' : 'MISSED'}  ${name} — expected "${expect}", ${findings.length} finding(s)`,
    );
    if (!hit && findings.length) console.log(`      fired instead: ${firedChecks(copy).join('; ')}`);
  }

  console.log(`\nSELFTEST findings: ${caught}`);
  if (caught < breaks.length) {
    console.log(`${breaks.length - caught} break(s) went unnoticed — this audit is not watching what it claims to`);
    process.exit(1);
  }
}

/**
 * Which named checks produced a finding, for the selftest to assert against.
 *
 * Derived by re-running `inspect` and matching each finding back to the check that emits
 * it. Keyed on the distinctive clause of each message rather than on order, so adding a
 * check does not silently renumber the mapping.
 */
function firedChecks(data) {
  const { findings } = inspect(data);
  const map = [
    ['above the ceiling of', 'stationless count against the ceiling'],
    ['it is incomplete', 'every identified station is complete'],
    ['both claim WMO', 'no two regions share one station'],
    ['mis-transcribed', 'every climate block runs cold to hot'],
    ['citation nobody can check', 'the provenance claim matches what the table can support'],
    // Check 3 fires several different messages now that the station claim and the
    // design-value claim are separate and `derived` is a legal basis with conditions
    // attached, and this map keys on the message. Splitting the check without adding its
    // phrases here is what made the selftest report MISSED against 21 findings once
    // before — the detector fired and the attribution did not know its name. The
    // 'does not source the condition' needle was retired with the message it matched;
    // a needle for a message nothing emits is a detector that cannot fail.
    ['unfalsifiable-looking citation', 'the provenance claim matches what the table can support'],
    ['not a derivation', 'the provenance claim matches what the table can support'],
    ['cannot be checked by hand', 'the provenance claim matches what the table can support'],
  ];
  const fired = new Set();
  for (const f of findings) {
    for (const [needle, check] of map) if (f.includes(needle)) fired.add(check);
  }
  return [...fired];
}

if (SELFTEST) selftest();
else report();
