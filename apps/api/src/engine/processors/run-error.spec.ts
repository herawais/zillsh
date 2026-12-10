import { MAX_ERROR_LENGTH, runError } from './run-error.js';

describe('runError', () => {
  it("takes the last failed task's message", () => {
    const log = [
      'TASK [odoo_instance : Check the instance settings] ****',
      'fatal: [testserver]: FAILED! => {"assertion": "x", "changed": false, "evaluated_to": false, "msg": "zill_odoo_conf line 2: db_name is managed by Zillsh"}',
      '',
      'PLAY RECAP *********',
      'testserver : ok=3 changed=0 unreachable=0 failed=1',
    ].join('\n');
    expect(runError(log)).toBe(
      'zill_odoo_conf line 2: db_name is managed by Zillsh',
    );
  });

  it('joins a message given as lines, and prefers the final failure over a rescued one', () => {
    const log = [
      'fatal: [testserver]: FAILED! => {"changed": false, "msg": "Status code was -1"}',
      'TASK [odoo_instance : Report that Odoo did not start with the new settings]',
      'fatal: [testserver]: FAILED! => {"changed": false, "msg": ["Odoo did not answer on port 8100 with the new settings. The previous settings were restored and Odoo answers again. Its last log lines with the new settings:", "ValueError: invalid literal"]}',
      'PLAY RECAP',
    ].join('\n');
    expect(runError(log)).toBe(
      'Odoo did not answer on port 8100 with the new settings. The previous settings were restored and Odoo answers again. Its last log lines with the new settings:\nValueError: invalid literal',
    );
  });

  it('reads a pretty-printed result and an unreachable host', () => {
    expect(
      runError(
        [
          'fatal: [testserver]: FAILED! => {',
          '    "changed": false,',
          '    "msg": "pip failed"',
          '}',
        ].join('\n'),
      ),
    ).toBe('pip failed');
    expect(
      runError(
        'fatal: [testserver]: UNREACHABLE! => {"changed": false, "msg": "Failed to connect to the host via ssh", "unreachable": true}',
      ),
    ).toBe('Failed to connect to the host via ssh');
  });

  it("falls back to Zillsh's own lines, then to the log", () => {
    expect(
      runError(
        "Zillsh could not run the playbook: the server's host key is not trusted yet",
      ),
    ).toBe(
      "Zillsh could not run the playbook: the server's host key is not trusted yet",
    );
    expect(runError('x\nInterrupted: Zillsh restarted during this run\n')).toBe(
      'Interrupted: Zillsh restarted during this run',
    );
    expect(runError('')).toBe('The run failed: see its log');
    expect(runError('fatal: [h]: FAILED! => not json')).toBe(
      'The run failed: see its log',
    );
    expect(runError('fatal: [h]: FAILED! => {"changed": false}')).toBe(
      'The run failed: see its log',
    );
  });

  it('cuts long messages', () => {
    const msg = 'x'.repeat(MAX_ERROR_LENGTH + 10);
    expect(
      runError(`fatal: [h]: FAILED! => ${JSON.stringify({ msg })}`),
    ).toHaveLength(MAX_ERROR_LENGTH);
  });
});
