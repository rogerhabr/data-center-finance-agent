/**
 * Re-derive the 21 climate blocks from NOAA ISD-Lite, or verify the committed ones.
 *
 *   npx tsx scripts/climate/derive-climate.ts --verify
 *       Offline. Compares src/engine/reference.ts against derived.json and fails on any
 *       disagreement. This is what the CI test calls; it needs no network.
 *
 *   npx tsx scripts/climate/derive-climate.ts --fetch
 *       Downloads every station-year into a cache directory. ~630 files, ~48 MB, several
 *       minutes. Resumable: a file already present and non-empty is skipped, so an
 *       interrupted run continues rather than restarting. Needed before --rederive.
 *
 *   npx tsx scripts/climate/derive-climate.ts --rederive
 *       Recomputes from the cache and compares to derived.json, reporting every field
 *       that moved. Does NOT write. This is the real check — it proves the committed
 *       numbers come out of the stated method applied to the stated data.
 *
 *   npx tsx scripts/climate/derive-climate.ts --rederive --write
 *       Recomputes and rewrites derived.json. Use when a station or period changes on
 *       purpose; then update reference.ts to match and say why in the provenance entry.
 *
 * The cache lives wherever --cache points, default .isd-cache, which is gitignored. The
 * raw observations are deliberately NOT committed: 48 MB of public-domain data that can
 * be refetched is not worth carrying, and the one station-year the test needs is kept as
 * a fixture instead.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  derive,
  FIELDS,
  FROM_YEAR,
  parseStationYear,
  QC_FLOOR,
  STATIONS,
  stationYearUrl,
  TO_YEAR,
  type ClimateBlock,
} from './isd.js';

const MANIFEST = join('scripts', 'climate', 'derived.json');
const REFERENCE = join('src', 'engine', 'reference.ts');

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : fallback;
};

const CACHE = arg('cache', '.isd-cache');

export interface ManifestEntry extends ClimateBlock {
  usaf: string;
  wban: string;
  period: string;
  pooledHours: number;
  yearsUsed: number;
  yearsDropped: number[];
  meanCompleteness: number;
  hoursOfDay: number;
}

export type Manifest = {
  /** What produced it, so a stale manifest is identifiable rather than merely wrong. */
  method: {
    dataset: string;
    bucket: string;
    fromYear: number;
    toYear: number;
    qcFloor: number;
    percentile: string;
    dedupe: string;
  };
  derivedOn: string;
  regions: Record<string, ManifestEntry>;
};

/* ------------------------------------------------------------------ fetching */

async function fetchAll(): Promise<void> {
  let got = 0;
  let cached = 0;
  let absent = 0;
  for (const { key, usaf, wban } of STATIONS) {
    const dir = join(CACHE, key);
    mkdirSync(dir, { recursive: true });
    for (let year = FROM_YEAR; year <= TO_YEAR; year += 1) {
      const path = join(dir, `${usaf}-${wban}-${year}.gz`);
      if (existsSync(path) && statSync(path).size > 0) {
        cached += 1;
        continue;
      }
      const res = await fetch(stationYearUrl(usaf, wban, year));
      if (!res.ok) {
        // A missing station-year is normal: the record simply does not start that early.
        absent += 1;
        continue;
      }
      writeFileSync(path, Buffer.from(await res.arrayBuffer()));
      got += 1;
    }
    process.stdout.write(`  ${key.padEnd(20)} done\n`);
  }
  console.log(`\nfetched ${got}, already cached ${cached}, absent upstream ${absent}`);
  if (got === 0 && cached === 0) {
    console.log(
      '\nNothing was downloaded at all. If every request failed, check egress policy ' +
        'before concluding the dataset moved: this sandbox refuses non-GitHub hosts with ' +
        'a 403 at CONNECT, and ncei.noaa.gov is blocked while the S3 mirror is not.',
    );
    process.exit(1);
  }
}

/* ---------------------------------------------------------------- rederiving */

function rederive(): Manifest {
  const regions: Record<string, ManifestEntry> = {};
  for (const { key, usaf, wban } of STATIONS) {
    const dir = join(CACHE, key);
    if (!existsSync(dir)) {
      console.error(`no cache for ${key} at ${dir} — run --fetch first`);
      process.exit(1);
    }
    const years = new Map<number, ReturnType<typeof parseStationYear>>();
    for (let year = FROM_YEAR; year <= TO_YEAR; year += 1) {
      const path = join(dir, `${usaf}-${wban}-${year}.gz`);
      if (!existsSync(path)) continue;
      years.set(year, parseStationYear(readFileSync(path)));
    }
    const d = derive(years);
    regions[key] = {
      usaf,
      wban,
      period: d.period,
      pooledHours: d.pooledHours,
      yearsUsed: d.yearsUsed,
      yearsDropped: d.yearsDropped,
      meanCompleteness: d.meanCompleteness,
      hoursOfDay: d.hoursOfDay,
      heating996C: d.heating996C,
      heating99C: d.heating99C,
      meanC: d.meanC,
      cooling2C: d.cooling2C,
      cooling1C: d.cooling1C,
      cooling04C: d.cooling04C,
    };
  }
  return {
    method: {
      dataset: 'NOAA Integrated Surface Database (ISD-Lite), hourly surface observations',
      bucket: 'https://noaa-isd-pds.s3.amazonaws.com',
      fromYear: FROM_YEAR,
      toYear: TO_YEAR,
      qcFloor: QC_FLOOR,
      percentile:
        'nearest-rank, no interpolation; cooling at p% is the dry-bulb exceeded p% of ' +
        'pooled hours; heating at 99.6% is the 0.4th percentile',
      dedupe: '(year, month, day, hour), per the archive NOTICE-ISD-MERGE-ISSUE.TXT',
    },
    derivedOn: new Date().toISOString().slice(0, 10),
    regions,
  };
}

/* ----------------------------------------------------------------- verifying */

/**
 * The six values and the station edition that `reference.ts` actually carries.
 *
 * Parsed out of the TypeScript source rather than imported, deliberately. Importing
 * REGIONS would compare the manifest against whatever the module evaluates to, which is
 * the same thing twice if a later refactor ever computes a climate block. Reading the text
 * compares against what a reviewer opening the file would see.
 */
export function readReferenceBlocks(
  rawSource: string,
): Record<string, ClimateBlock & { edition: string; wmo: string; elevationM: number }> {
  /*
   * Line endings normalised first. Every pattern below anchors on `\n`, and git checks
   * this file out as CRLF on Windows — so the very first region failed to match and the
   * whole audit threw "no region block for 'abu-dhabi'", on a file that was perfectly
   * well-formed. What is being read is the text a reviewer would see, never how its lines
   * happen to end.
   */
  const source = rawSource.replace(/\r\n/g, '\n');
  const out: Record<string, ClimateBlock & { edition: string; wmo: string; elevationM: number }> =
    {};
  for (const { key } of STATIONS) {
    const block = new RegExp(`\\n  '?${key}'?: \\{\\n([\\s\\S]*?)\\n  \\},\\n`).exec(source);
    if (!block) throw new Error(`no region block for '${key}' in ${REFERENCE}`);
    const body = block[1];
    const values = {} as ClimateBlock & { edition: string; wmo: string; elevationM: number };
    for (const f of FIELDS) {
      const m = new RegExp(`\\n      ${f}: (-?[\\d.]+),`).exec(body);
      if (!m) throw new Error(`'${key}' has no ${f}`);
      values[f] = Number(m[1]);
    }
    const edition = /\n      edition: '([^']*)',/.exec(body);
    const wmo = /\n      wmo: '([^']*)',/.exec(body);
    const elev = /\n      elevationM: (-?[\d.]+),/.exec(body);
    if (!edition || !wmo || !elev) throw new Error(`'${key}' has an incomplete station`);
    values.edition = edition[1];
    values.wmo = wmo[1];
    values.elevationM = Number(elev[1]);
    out[key] = values;
  }
  return out;
}

/** Every disagreement between the manifest and reference.ts. Empty means they agree. */
export function compare(manifest: Manifest, blocks: ReturnType<typeof readReferenceBlocks>) {
  const findings: string[] = [];
  for (const { key } of STATIONS) {
    const m = manifest.regions[key];
    const r = blocks[key];
    if (!m) {
      findings.push(`${key} is in reference.ts but not in the manifest`);
      continue;
    }
    for (const f of FIELDS) {
      if (m[f] !== r[f]) {
        findings.push(
          `${key}.${f}: reference.ts has ${r[f]}, the derivation gives ${m[f]}. Either ` +
            'reference.ts was hand-edited or the derivation changed; re-run --rederive.',
        );
      }
    }
    // The period of record is what makes a figure reproducible, so a block carrying the
    // wrong one is as broken as a block carrying the wrong number.
    if (m.period !== r.edition) {
      findings.push(
        `${key}.station.edition is '${r.edition}' but the derivation pooled ` +
          `'${m.period}'. The edition records the period of record; a figure without the ` +
          'right one cannot be reproduced.',
      );
    }
    if (m.usaf !== r.wmo) {
      findings.push(
        `${key}.station.wmo is '${r.wmo}' but the conditions were derived from ISD ` +
          `station '${m.usaf}'. A design condition has to name the station it came from.`,
      );
    }
    // Complete diurnal coverage is the assumption the percentiles rest on. A pooled series
    // that never observes some hour of the day under-samples whichever tail that hour sits
    // in, and the number would look perfectly ordinary.
    if (m.hoursOfDay !== 24) {
      findings.push(
        `${key} pooled only ${m.hoursOfDay} distinct hours of the day. Percentiles off a ` +
          'series that never observes part of the diurnal cycle are biased, not noisy.',
      );
    }
  }
  return findings;
}

/* ---------------------------------------------------------------------- main */

async function main(): Promise<void> {
  if (process.argv.includes('--fetch')) {
    await fetchAll();
    return;
  }

  if (process.argv.includes('--rederive')) {
    const fresh = rederive();
    if (process.argv.includes('--write')) {
      writeFileSync(MANIFEST, `${JSON.stringify(fresh, null, 2)}\n`);
      console.log(`wrote ${MANIFEST}`);
      return;
    }
    const committed: Manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    let moved = 0;
    for (const { key } of STATIONS) {
      const a = committed.regions[key];
      const b = fresh.regions[key];
      for (const f of FIELDS) {
        if (a?.[f] !== b[f]) {
          console.log(`  ${key}.${f}  ${a?.[f] ?? 'absent'} -> ${b[f]}`);
          moved += 1;
        }
      }
      if (a?.period !== b.period) {
        console.log(`  ${key}.period  ${a?.period ?? 'absent'} -> ${b.period}`);
        moved += 1;
      }
    }
    console.log(
      moved === 0
        ? '\nrederive agrees with the committed manifest in every field'
        : `\n${moved} field(s) moved — pass --write to accept, then update reference.ts`,
    );
    process.exit(moved === 0 ? 0 : 1);
  }

  // --verify, and the default, because the offline check is the one worth being easy.
  const manifest: Manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const blocks = readReferenceBlocks(readFileSync(REFERENCE, 'utf8'));
  const findings = compare(manifest, blocks);

  console.log('\nCLIMATE DERIVATION\n');
  console.log(`  regions            ${STATIONS.length}`);
  console.log(`  manifest derived   ${manifest.derivedOn}`);
  console.log(`  dataset            ${manifest.method.dataset}`);
  console.log(`  QC floor           ${manifest.method.qcFloor}`);
  const full = STATIONS.filter(
    (s) => manifest.regions[s.key]?.period === `${FROM_YEAR}-${TO_YEAR}`,
  ).length;
  console.log(`  full ${FROM_YEAR}-${TO_YEAR}    ${full} of ${STATIONS.length}`);
  console.log('');

  if (findings.length) {
    console.log(`derive-climate --verify FAILED — ${findings.length} finding(s):\n`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    'derive-climate --verify passed — every climate block in reference.ts matches the ' +
      'derivation manifest, on value, station and period of record.',
  );
}

/*
 * Only run as a command, never on import.
 *
 * The test imports `compare` and `readReferenceBlocks` from this file. Without this guard
 * importing them executed `main()`, which printed the whole CLI report into the test output
 * and — worse — would have called `process.exit` on a finding, taking the test runner down
 * with it and reporting something other than a test failure.
 */
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`;

if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
