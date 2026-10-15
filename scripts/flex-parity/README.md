# T3b — flex parity

Does the exported workbook follow an edit made in Excel?

T3 recalculates each workbook at the inputs it was generated with. T3b changes
an input on the Inputs sheet, recalculates in Excel, and compares every probed
output with the engine re-run on the same inputs. A typed value, or a formula that
ignores an input, passes T3 and fails here.

```bash
npx tsx scripts/flex-parity/build.ts --out parity-out
py scripts/flex-parity/recalc.py parity-out
```

Windows with Excel, not elevated (`pywin32`). Exit codes: `0` pass, `1` mismatch,
`2` setup error. Add `--cases cases.json` to run saved models instead of the
built-in reference cases, and a second argument to `recalc.py` to filter by case
name.

**Cases** (one per engine branch): reference, yield on cost, even spend +
absorption, 10-year lease (absorption), 10-year lease rent-free held to horizon,
three phases with refinancing, capex including financing, unlevered, lock-up
biting (rate +300bp) and the same case with the lock-up reported only, net
recharge on WACC.

**Flexes**: gearing 0 and 80, rate +200bp, arrangement fee +1pt, tax 0, tariff
+20%, exit multiple −4 (exit cases only), price −10% (price mode only). A flex
that changes the period count or stabilised year is skipped, because the grid is
fixed at generation.

**Probes**: 14 annual rows across Revenue, Energy, OPEX, CAPEX, Debt and
Cashflow (every year), plus 22 headline cells on CAPEX, Returns and Cover. 372
per run. Also reported: probed cells that hold a value instead of a formula.

## Baseline

**With the distribution lock-up (feat/coverage): 97 of 97 runs pass, 36,084 probes, no hardcoded outputs.**

2026-10-15: the lock-up cases flexed a further +200bp failed on one cell, `Returns`
Levered IRR (without TV): engine −64.6%, LibreOffice −188.3%. A rate below −100% is
outside the domain, so every stage of the IRR fallback chain in `workbook.ts` now
rejects a result at or below −1 and falls through to the next guess. Re-run clean
locally in LibreOffice on all cases.

After the workbook fixes (fix/workbook-flex-parity): 79 of 79 runs, 29,388 probes.

Before them, on `main` @ 1f53924 (2026-10-06): **1 of 79 runs pass.**

| Fails in | Probe | Cause |
|---:|---|---|
| 132 | Cashflow / Equity cash flow | Financing fees row is typed values, so construction-year equity ignores gearing, rate and fee changes |
| 67 | Returns / Levered XIRR | Monthly sheet is typed values |
| 66–67 | Cover / NPV, Equity multiple | Cover headlines are typed values |
| 59 | Returns / Levered IRR (with TV) | Exit equity omits the released DSRA (`workbook.ts` exit row vs `model.ts` exit equity); fails in the base case too |
| 58 | Returns and Cover / Levelised capacity cost | Typed value |
| 50 | Cover / Exit equity value | Same DSRA omission: 1,048.3M engine vs 1,024.7M Excel on the reference case |
| 16 | Returns / Minimum DSCR | Reads 0 instead of n/a with no debt service |
| 9 | Unlevered IRR, NPV, exit tax (10-year lease) | Fails in the base case; the WALE-aware exit has not reached the sheet |

Hardcoded outputs: Cover B12–B15, B24, B25; Returns levelised capacity cost.
