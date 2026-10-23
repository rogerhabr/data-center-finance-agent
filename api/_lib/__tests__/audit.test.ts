import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../src/engine/defaults.js';
import { runModel } from '../../../src/engine/model.js';
import { auditParams, parseAuditMessage } from '../audit.js';
import { runIntegrity, type StoredResults } from '../integrity.js';

describe('audit request and parsing', () => {
  const inputs = defaultInputs('dubai');
  const results = runModel(inputs) as unknown as StoredResults;
  const params = auditParams({
    name: 'case',
    inputs: inputs as never,
    results: results as never,
    checks: [],
    integrity: runIntegrity(inputs, results),
  });

  it('builds plain Messages params the batch endpoint accepts (no betas, no fallbacks)', () => {
    expect(params).not.toHaveProperty('betas');
    expect(params).not.toHaveProperty('fallbacks');
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config.format.type).toBe('json_schema');
    // Tags are part of the schema, so every finding can be scored by the evaluation.
    const finding = (params.output_config.format.schema as unknown as { properties: { findings: { items: { required: string[] } } } })
      .properties.findings.items;
    expect(finding.required).toContain('tag');
  });

  it('parses a finished message and refuses truncated or declined ones', () => {
    const report = { overall: 'clean', summary: 'ok', findings: [] };
    expect(parseAuditMessage({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(report) }] })).toEqual(report);
    expect(() => parseAuditMessage({ stop_reason: 'max_tokens', content: [] })).toThrow(/cut off/);
    expect(() => parseAuditMessage({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] })).toThrow(/declined/);
  });
});
