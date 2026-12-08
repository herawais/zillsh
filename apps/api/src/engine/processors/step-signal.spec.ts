import { StepSignal } from './step-signal.js';

const TASK = 'TASK [zill_instance : Install the Python packages] ******';

describe('StepSignal', () => {
  let emits: number[];
  let signal: StepSignal;

  beforeEach(() => {
    vi.useFakeTimers();
    emits = [];
    signal = new StepSignal(() => emits.push(Date.now()));
  });

  afterEach(() => {
    signal.close();
    vi.useRealTimers();
  });

  it('emits on the first TASK line', () => {
    signal.line(TASK);
    expect(emits).toHaveLength(1);
  });

  it('emits at most once per 3 s however many TASK lines arrive', () => {
    const start = Date.now();
    // A TASK line every 100 ms for 10 s: 100 lines.
    for (let i = 0; i < 100; i++) {
      signal.line(TASK);
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(10_000);
    expect(emits.map((at) => at - start)).toEqual([0, 3000, 6000, 9000, 12000]);
  });

  it('emits once more for the last TASK line after the interval', () => {
    signal.line(TASK);
    vi.advanceTimersByTime(1000);
    signal.line('TASK [Write the unit] ***');
    signal.line('TASK [Start the instance] ***');
    vi.advanceTimersByTime(1999);
    expect(emits).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(emits).toHaveLength(2);
    // Nothing more without another TASK line.
    vi.advanceTimersByTime(60_000);
    expect(emits).toHaveLength(2);
    // After a quiet spell, the next TASK line emits at once again.
    signal.line(TASK);
    expect(emits).toHaveLength(3);
  });

  it('ignores other lines', () => {
    for (const line of [
      'PLAY [Deploy an instance] ***',
      'ok: [testserver]',
      'changed: [testserver] => (item=odoo)',
      'RUNNING HANDLER [zill_instance : Reload nginx] ***',
      '  TASK [indented, so not a header]',
      'PLAY RECAP ***',
      '',
    ])
      signal.line(line);
    expect(emits).toHaveLength(0);
    // Nor do they make a trailing emit while a TASK line's interval runs.
    signal.line(TASK);
    signal.line('ok: [testserver]');
    vi.advanceTimersByTime(10_000);
    expect(emits).toHaveLength(1);
  });

  it('close() drops a trailing emit that has not happened yet', () => {
    signal.line(TASK);
    signal.line(TASK);
    signal.close();
    vi.advanceTimersByTime(10_000);
    expect(emits).toHaveLength(1);
  });
});
