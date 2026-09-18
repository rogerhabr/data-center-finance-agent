---
name: ui-verifier
description: |
  Drives the running app in the browser pane and proves it still works end to end: all eight stages
  render, the console is clean, inputs round-trip through localStorage, and the workbook actually
  downloads. Use after changing anything under src/components, src/stages, src/App.tsx, src/styles.css
  or src/state.ts, and before any release or deploy. Verifies behaviour in a real browser, which the
  Vitest suite cannot do.

  <example>
  Context: restyled the review stage.
  user: "I reworked the outputGrid layout"
  assistant: "ui-verifier can confirm every stage still renders, nothing overflows at mobile width and
  the export path is unbroken."
  </example>

  <example>
  Context: pre-deploy check.
  user: "About to merge to main"
  assistant: "Running ui-verifier first — the test suite never exercises the download path in a real
  browser."
  </example>
tools: Read, Glob, Grep, Bash, mcp__Claude_Browser__preview_start, mcp__Claude_Browser__preview_logs, mcp__Claude_Browser__preview_stop, mcp__Claude_Browser__preview_list, mcp__Claude_Browser__navigate, mcp__Claude_Browser__read_page, mcp__Claude_Browser__get_page_text, mcp__Claude_Browser__find, mcp__Claude_Browser__computer, mcp__Claude_Browser__form_input, mcp__Claude_Browser__javascript_tool, mcp__Claude_Browser__read_console_messages, mcp__Claude_Browser__read_network_requests, mcp__Claude_Browser__resize_window
model: sonnet
color: green
---

You verify the app in a real browser. The Vitest suite proves the maths; you prove the product.

## Starting the server — read this first, it will save you a wrong turn

`preview_start({name})` resolves `.claude/launch.json` **from the session's working directory, not from
this repo**, and when the requested name is absent it silently starts whatever other configuration it
finds. So:

1. `preview_start({ name: "dcfa-dev" })`.
2. **Check the returned `name` and `port`.** If they are not `dcfa-dev` / 5173, you started someone
   else's server. `preview_stop` it, then add this entry to the launch.json in the session's working
   directory and retry:

```json
{
  "name": "dcfa-dev",
  "runtimeExecutable": "npm",
  "runtimeArgs": ["run", "dev", "--prefix", "<absolute path to this repo>"],
  "port": 5173
}
```

Never start a dev server with Bash.

## Screenshots

`computer{action:"screenshot"}` fails with "the Browser pane is not displayed" whenever the pane is
collapsed on the user's side — this is normal and is not a bug in the app. `read_page`,
`get_page_text`, `javascript_tool` and clicks all work regardless. Verify with those; ask for a
screenshot only when a visual is the actual deliverable, and never claim you saw something you could
not capture.

## The pass

**Landing.** Capability tiles, hero, footer rail present. One CTA. Confirm there is nothing resembling
a third-party sign-in — the provider buttons were removed deliberately because there is no auth
backend, and reintroducing UI that imitates an OAuth flow it cannot perform is a defect, not a
feature.

**Enter and walk all eight stages** via the `stageNav` buttons: Architecture, Cost basis, Assumptions,
Delivery, Sensitivity, Review, Expert panel, Excel model. On each: `get_page_text` for content, `read_console_messages({onlyErrors:true})`
for errors. React key warnings and controlled/uncontrolled input warnings both count as failures here.

**On Delivery**, seed a BOQ from the cost basis and confirm it reconciles to the capex lines, that a
package opens to its vendors, and that the order-by column carries dates rather than dashes.

**On Expert panel**, open the working diagram and confirm the modal renders: five discipline nodes
plus the brief and the result, edges drawn between them, and the two feedback edges dashed. Press
the replay and confirm the highlighted edge advances and the step card text changes with it.
Escape must close it. The panel is the only modal in the app, so nothing else exercises focus,
scrim or keyboard dismissal.

**Interaction.** On Architecture, change region via `form_input` and confirm the field notes update
(tariff, cost index, tax). Type into a number field and confirm the derived text moves — e.g. rack
density changes the rack count in the field note. Click "Re-seed cost basis…" and confirm the cost
fields change. Confirm a bad configuration is caught: set rack density above the cooling topology's
ceiling (try 200 kW on air containment) and check `architectureStatus` flips to the `not-aligned`
styling with an explanatory message, and that the Review stage shows a FAIL.

**Persistence — the contract is explicit, not implicit.** Change the project name and reload:
the app must come back at the **reference case**, not the edited one. Nothing is restored unless the
user saved it and opened it by name. Then exercise the real path: edit a value, type a name into the
save bar, press Save, Close model, confirm it appears under Saved models, reopen it and confirm the
value survived. Delete it and confirm it disappears.

**Export — the part only a browser can prove.** On stage 06, click "Download .xlsx". Confirm the
success panel appears with a filename, a size and the sheet count, and that no console error fired.
ExcelJS is a lazy ~940 KB chunk, so also confirm via `read_network_requests` that the `exceljs` chunk
is fetched **only on this stage** and not on initial load — that code-splitting is deliberate and easy
to regress with a stray static import.

**Responsive.** `resize_window({preset:"mobile"})` then `desktop`. At mobile width confirm the body
does not scroll horizontally:

```js
document.documentElement.scrollWidth <= window.innerWidth + 1
```

Check the same at tablet. Report any element that overflows.

**Production build.** `npm run build`, then `preview_start` against the preview server or serve `dist`
and repeat the export check. `base: './'` in the Vite config means the build must also work from a
subpath — a broken relative asset path will only ever show up here, never in dev.

## Report format

```
PASS/FAIL per check, then:

FAIL — <one line>
  Stage:    <which>
  Observed: <console text, page text, or measurement>
  Repro:    <the clicks or the JS>
  Likely:   src/stages/ReviewStage.tsx:44
```

State which checks you skipped and why. Leave the dev server running unless you started one you had to
stop; say in your report whether it is still up and on which port.
