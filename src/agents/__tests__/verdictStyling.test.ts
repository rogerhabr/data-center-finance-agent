import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERDICT_CLASS, VERDICT_LABEL } from '../../stages/AgentsStage.js';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runPanel } from '../panel.js';
import type { Verdict } from '../types.js';
import type { ModelInputs } from '../../engine/types.js';

const VERDICTS: Verdict[] = ['clear', 'conditional', 'blocked', 'pending'];

describe('every verdict is actually styled', () => {
  const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');

  it('names a modifier the stylesheet defines', () => {
    // The banner reuses the architecture review's classes, and that vocabulary
    // calls a failure `not-aligned`. Passing `blocked` straight through matched
    // no rule, so a panel that could not sign the case off was rendered in the
    // colour of one that had — a wrong answer in the most glanceable place on
    // the page. A class nobody styled has to fail here rather than on screen.
    for (const verdict of VERDICTS) {
      const cls = VERDICT_CLASS[verdict];
      expect(cls, `${verdict} has no class mapping`).toBeDefined();
      if (cls === '') continue; // the default, which needs no modifier
      expect(css, `.architectureStatus.${cls} is not in the stylesheet`).toContain(
        `.architectureStatus.${cls}`,
      );
    }
  });

  it('gives every verdict a label', () => {
    for (const verdict of VERDICTS) {
      expect(VERDICT_LABEL[verdict], `${verdict} has no label`).toBeTruthy();
    }
  });

  it('covers every verdict the panel can actually produce', () => {
    const produced = new Set<string>();
    const cases: Array<(i: ModelInputs) => void> = [
      () => {},
      (i) => { i.finance.dscrCovenant = 9; },
      (i) => { i.technical.coolingType = 'none'; i.technical.dlcLoadKw = 40_000; },
    ];
    for (const mutate of cases) {
      const inputs: ModelInputs = JSON.parse(JSON.stringify(defaultInputs('abu-dhabi')));
      mutate(inputs);
      const report = runPanel(inputs, runModel(inputs));
      produced.add(report.verdict);
      for (const agent of report.agents) produced.add(agent.verdict);
    }
    const blank = blankInputs();
    produced.add(runPanel(blank, runModel(blank)).verdict);

    for (const verdict of produced) {
      expect(VERDICT_CLASS[verdict], `${verdict} is produced but unstyled`).toBeDefined();
      expect(VERDICT_LABEL[verdict], `${verdict} is produced but unlabelled`).toBeTruthy();
    }
  });
});
