/**
 * What the model is shown of a tool result, when the whole result is too long to show.
 *
 * A run_model result is about a hundred and ten thousand characters, most of it the
 * monthly cash series, and the headline figures (equity IRR, minimum DSCR, capex) are
 * top-level scalars serialised after the big nested members. The first live run cut the
 * content at a fixed length, which removed exactly those scalars: on the Kuwait goal the
 * model never saw `equityIrrWithTvPct`, guessed eleven paths for it, and finished without
 * the figure it was asked for. A cut that drops the headline and keeps the detail is the
 * wrong way round.
 *
 * So the budget is spent in order of value: every top-level primitive first and in full,
 * then the nested members smallest first, and whatever does not fit is replaced by a
 * marker naming the key and its size. The recorded result the refs resolve against is
 * never cut; this shapes only what the model reads.
 */
export const TOOL_CONTENT_CAP = 60_000;

export function toolContent(result: unknown, cap: number = TOOL_CONTENT_CAP): string {
  const whole = JSON.stringify(result);
  if (whole === undefined) return 'null';
  if (whole.length <= cap || result === null || typeof result !== 'object' || Array.isArray(result)) {
    return whole.slice(0, cap);
  }

  const record = result as Record<string, unknown>;
  const members = Object.entries(record).map(([key, value]) => ({ key, json: JSON.stringify(value) ?? 'null' }));
  const primitive = (v: unknown) => v === null || typeof v !== 'object';

  const kept: Record<string, unknown> = {};
  let spent = 2;
  const take = (key: string, json: string, value: unknown) => {
    kept[key] = value;
    spent += key.length + json.length + 4;
  };

  for (const m of members) if (primitive(record[m.key])) take(m.key, m.json, record[m.key]);

  const nested = members.filter((m) => !primitive(record[m.key])).sort((a, b) => a.json.length - b.json.length);
  const omitted: string[] = [];
  for (const m of nested) {
    const marker = `omitted: ${m.json.length.toLocaleString('en-US')} characters; the figures under "${m.key}" are still citable by path.`;
    if (spent + m.key.length + m.json.length + 4 <= cap) take(m.key, m.json, record[m.key]);
    else {
      omitted.push(m.key);
      take(m.key, JSON.stringify(marker), marker);
    }
  }
  return JSON.stringify(kept);
}
