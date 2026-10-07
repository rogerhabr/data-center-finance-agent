"""Excel parity gate, step 2 of 2: Excel side (Windows, non-elevated, Excel installed).

For every case and flex in manifest.json: open the workbook in Excel, overwrite the
flexed Inputs cells, force a full recalculation, read every probe by its row label,
and compare to the engine. Also reports probes that hold a typed value instead of a
formula (they cannot follow a flex — the audit-xls "no hardcoded outputs" rule).

  py scripts/flex-parity/recalc.py <out-dir> [case-substring]    -> <out-dir>/parity.json, exit 0 pass / 1 fail / 2 setup
"""
import json, os, sys, time
import pythoncom
import win32com.client as win32

USD_ABS, USD_REL, RATIO_ABS = 0.5, 1e-7, 1e-4  # $0.50 or 0.1 ppm; ratios/% to 1e-4


def within(kind, got, exp):
    if exp == "n/a" or got == "n/a":
        return got == exp
    if not isinstance(got, (int, float)):
        return False
    tol = max(USD_ABS, USD_REL * abs(exp)) if kind == "usd" else RATIO_ABS
    return abs(got - exp) <= tol


def col_index(letters):
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def open_excel(retries=3):
    for i in range(retries):
        try:
            pythoncom.CoInitialize()
            xl = win32.DispatchEx("Excel.Application")
            xl.Visible = False
            xl.DisplayAlerts = False
            return xl
        except Exception:
            if i == retries - 1:
                raise
            time.sleep(2)


def main(out, only=None):
    manifest = json.load(open(os.path.join(out, "manifest.json")))
    if only:
        manifest = [c for c in manifest if only in c["name"]]
    xl = open_excel()
    report, failed = [], False
    try:
        for case in manifest:
            path = os.path.abspath(os.path.join(out, case["file"]))
            crow = {"name": case["name"], "file": case["file"], "flexes": []}
            for flex in case["flexes"]:
                wb = xl.Workbooks.Open(path, UpdateLinks=0, ReadOnly=True)
                try:
                    for ref, val in flex["overrides"].items():
                        sheet, addr = ref.split("!")
                        wb.Worksheets(sheet).Range(addr.replace("$", "")).Value = val
                    xl.CalculateFull()
                    # One COM call per sheet column A, one per probed row: per-cell
                    # calls made a nine-case run take over ten minutes.
                    labels, rowvals, rowforms = {}, {}, {}
                    misses, hard = [], set()
                    for p in flex["probes"]:
                        sheet = p["sheet"]
                        if sheet not in labels:
                            col_a = wb.Worksheets(sheet).Range("A1:A400").Value
                            labels[sheet] = {}
                            for i, v in enumerate(col_a):
                                if v[0] is not None and v[0] not in labels[sheet]:
                                    labels[sheet][v[0]] = i + 1
                        r = labels[sheet].get(p["label"])
                        if r is None:
                            misses.append({**p, "got": "label not found"})
                            continue
                        if (sheet, r) not in rowvals:
                            rng = wb.Worksheets(sheet).Range(f"A{r}:CZ{r}")
                            rowvals[(sheet, r)] = rng.Value[0]
                            rowforms[(sheet, r)] = rng.Formula[0]
                        ci = col_index(p["col"]) - 1
                        got = rowvals[(sheet, r)][ci]
                        is_formula = str(rowforms[(sheet, r)][ci]).startswith("=")
                        if isinstance(got, str) and got.strip().lower() == "n/a":
                            got = "n/a"
                        if not is_formula:
                            hard.add(f"{sheet}!{p['col']}{r} {p['label']}")
                        if not within(p["kind"], got, p["expected"]):
                            misses.append({"sheet": sheet, "label": p["label"], "cell": f"{p['col']}{r}",
                                           "expected": p["expected"], "got": got, "formula": is_formula})
                finally:
                    wb.Close(SaveChanges=False)
                ok = not misses
                failed |= not ok
                crow["flexes"].append({"name": flex["name"], "pass": ok, "probes": len(flex["probes"]),
                                       "fails": misses, "hardcoded": sorted(hard)})
                print(f"[{'PASS' if ok else 'FAIL'}] {case['name']:32} {flex['name']:12} "
                      f"{len(flex['probes']) - len(misses)}/{len(flex['probes'])}")
                for m in misses[:6]:
                    print(f"    x {m['sheet']}!{m.get('cell', '?')} {m['label']:42} exp {m['expected']}  got {m['got']}"
                          f"{'' if m.get('formula', True) else '  (typed value, not a formula)'}")
                if len(misses) > 6:
                    print(f"    ... {len(misses) - 6} more")
            report.append(crow)
    finally:
        xl.Quit()
    json.dump(report, open(os.path.join(out, "parity.json"), "w"), indent=1, default=str)
    return 1 if failed else 0


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        print(__doc__)
        sys.exit(2)
    try:
        sys.exit(main(sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None))
    except Exception as e:  # setup error: no Excel, bad manifest
        print(f"SETUP ERROR: {e}")
        sys.exit(2)
