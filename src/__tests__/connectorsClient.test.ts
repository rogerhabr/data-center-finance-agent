import { describe, expect, it } from 'vitest';
import {
  describeConnector,
  interpret,
  p6ProgrammeFrom,
  procoreImportFrom,
  type ConnectorState,
} from '../connectors.js';

/**
 * What the connector rows tell the user.
 *
 * These are the assertions that matter most in the whole connector: a row that
 * says "connected" when it is not, or "failed" when the deployment simply holds
 * no credentials, sends somebody to debug a network they do not own. The states
 * are therefore decided by a pure function and pinned here rather than being
 * whatever the component happened to render.
 */

describe('an HTTP answer becomes a state', () => {
  it('reads 501 as a deployment with no credentials, not as a failure', () => {
    const r = interpret(501, {
      configured: false,
      missing: ['P6_BASE_URL', 'P6_PASSWORD'],
      error: 'Primavera P6 is not configured on this deployment.',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.state.status).toBe('unconfigured');
    if (r.state.status !== 'unconfigured') return;
    // Naming the variables is the difference between an actionable message and
    // a shrug.
    expect(r.state.missing).toEqual(['P6_BASE_URL', 'P6_PASSWORD']);
  });

  it('passes the server’s own reason through on a failure', () => {
    const r = interpret(502, { error: 'P6 rejected the service account.' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.state).toEqual({ status: 'error', reason: 'P6 rejected the service account.' });
  });

  it('still says something useful when the body is empty', () => {
    const r = interpret(500, {});
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.state.status).toBe('error');
    if (r.state.status !== 'error') return;
    expect(r.state.reason).toContain('500');
  });

  it('lets a 200 through', () => {
    const r = interpret(200, { projects: [{ id: '1', code: 'A', name: 'B' }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.body.projects).toHaveLength(1);
  });
});

describe('the status line', () => {
  const ready = (n: number): ConnectorState => ({
    status: 'ready',
    projects: Array.from({ length: n }, (_, i) => ({ id: String(i), code: '', name: `P${i}` })),
  });

  it('counts what the account can see', () => {
    expect(describeConnector(ready(3), false).headline).toBe('Connected · 3 projects visible');
    expect(describeConnector(ready(1), false).headline).toBe('Connected · 1 project visible');
  });

  /**
   * A connection that can see nothing is not a working connection. Saying
   * "Connected" alone would let a permissions problem read as a clean result.
   */
  it('does not let an empty portfolio read as a working connection', () => {
    const shown = describeConnector(ready(0), false);
    expect(shown.headline).toBe('Connected · 0 projects visible');
    expect(shown.detail).toContain('can see no projects');
  });

  it('names the missing variables rather than saying it failed', () => {
    const shown = describeConnector(
      { status: 'unconfigured', missing: ['PROCORE_CLIENT_ID'], reason: 'not configured' },
      false,
    );
    expect(shown.tone).toBe('unconfigured');
    expect(shown.headline).toContain('PROCORE_CLIENT_ID');
    expect(shown.headline).not.toMatch(/fail|error/i);
  });

  it('degrades to a plain message when 501 arrives with no list', () => {
    const shown = describeConnector({ status: 'unconfigured', missing: [], reason: 'nope' }, false);
    expect(shown.headline).toBe('Not configured on this deployment');
  });

  it('separates busy, idle and unavailable', () => {
    expect(describeConnector(null, true).tone).toBe('busy');
    expect(describeConnector(null, false).headline).toBe('Not connected');
    expect(describeConnector({ status: 'unavailable', reason: 'no sign-in' }, false).tone).toBe(
      'unavailable',
    );
    // Busy wins over whatever the last state was, so a refresh does not show a
    // stale "Connected" while it is in flight.
    expect(describeConnector(ready(9), true).tone).toBe('busy');
  });

  it('never claims a connection in any state but ready', () => {
    const states: Array<ConnectorState | null> = [
      null,
      { status: 'unavailable', reason: 'x' },
      { status: 'unconfigured', missing: ['A'], reason: 'x' },
      { status: 'error', reason: 'x' },
    ];
    for (const s of states) {
      expect(describeConnector(s, false).headline).not.toMatch(/^Connected/);
    }
  });
});

describe('a P6 route body', () => {
  const payload = {
    project: { Id: 'K1', Name: 'Kuwait', ScheduledFinishDate: '2028-09-30T00:00:00' },
    activities: [{ Id: 'A1', Name: 'Work', Status: 'Not Started', Type: 'Task Dependent' }],
  };

  it('becomes a programme', () => {
    const r = p6ProgrammeFrom({ payload });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.programme.activityCount).toBe(1);
    expect(r.programme.scheduledFinish).toBe('2028-09-30');
  });

  /**
   * An empty programme and a field mapping that matched nothing produce the same
   * snapshot. Adopting it silently would replace a real programme with a blank
   * one and move every order-by date; it is reported as a question instead.
   */
  it('refuses a project that came back with no activities', () => {
    const r = p6ProgrammeFrom({ payload: { project: payload.project, activities: [] } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toMatch(/no activities/i);
  });

  it('refuses a body with no payload at all', () => {
    const r = p6ProgrammeFrom({});
    expect(r.ok).toBe(false);
  });
});

describe('a Procore route body', () => {
  const tasks = [
    { id: 1, name: 'Piling', percent_complete: 100, finish_date: '2026-06-01', planned_finish_date: '2026-05-15', duration: 90 },
    { id: 2, name: 'Power on', percent_complete: 0, finish_date: '2028-05-15', planned_finish_date: '2028-03-01', duration: 0 },
  ];
  const commitments = [
    { id: 9, number: 'SC-1', title: 'HV', vendor_name: 'Siemens', original_contract_amount: '5000000', approved_change_orders: '100000', status: 'Approved' },
    { id: 10, number: 'PO-1', title: 'Gensets', vendor_name: 'Cummins', original_contract_amount: '2000000', status: 'Draft' },
  ];

  it('splits into a schedule and a committed position', () => {
    const r = procoreImportFrom({ schedule: tasks, commitments, fetchedOn: '2026-09-18' }, 'Kuwait DC');
    expect(r.programme?.activityCount).toBe(2);
    expect(r.committed?.committedUsd).toBe(5_100_000);
    expect(r.committed?.includingDraftUsd).toBe(7_100_000);
    expect(r.summary).toContain('2 schedule tasks');
    expect(r.summary).toContain('2 commitments');
  });

  /**
   * A company can license the financial tools without the schedule. Losing both
   * because one is unavailable throws away the half that worked, and saying
   * nothing about the half that failed is worse still.
   */
  it('keeps the half that arrived and names the half that did not', () => {
    const r = procoreImportFrom(
      { schedule: null, scheduleError: '403 Forbidden', commitments },
      'Kuwait DC',
    );
    expect(r.programme).toBeNull();
    expect(r.committed?.contracts).toHaveLength(2);
    expect(r.summary).toContain('2 commitments');
    expect(r.summary).toContain('Schedule unavailable: 403 Forbidden');
  });

  it('reports the other direction the same way', () => {
    const r = procoreImportFrom(
      { schedule: tasks, commitments: null, commitmentsError: 'not licensed' },
      'Kuwait DC',
    );
    expect(r.committed).toBeNull();
    expect(r.summary).toContain('Commitments unavailable: not licensed');
    expect(r.summary).toContain('2 schedule tasks');
  });

  it('does not claim an import when nothing came back', () => {
    const r = procoreImportFrom({ schedule: [], commitments: [] }, 'Empty');
    expect(r.programme).toBeNull();
    expect(r.committed).toBeNull();
    expect(r.summary).toMatch(/Nothing came back/);
    expect(r.summary).not.toMatch(/^Imported/);
  });

  it('counts one of a thing as one, not as one of them', () => {
    const r = procoreImportFrom(
      { schedule: [tasks[0]], commitments: [commitments[0]] },
      'Kuwait DC',
    );
    expect(r.summary).toBe('Imported 1 schedule task and 1 commitment.');
  });

  it('carries the project name onto the snapshot, since Procore does not', () => {
    const r = procoreImportFrom({ schedule: tasks }, 'Kuwait DC');
    expect(r.programme?.projectName).toBe('Kuwait DC');
  });
});
