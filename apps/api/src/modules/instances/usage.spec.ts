import { cpuPercent } from './usage.js';

const at = (seconds: number) =>
  new Date(Date.UTC(2026, 11, 10, 12, 0, seconds));

describe('cpuPercent', () => {
  it("divides the CPU seconds used by the time and the server's CPUs", () => {
    // 60 CPU seconds over 240 s on 2 CPUs: 12.5 %.
    expect(
      cpuPercent(
        [
          { at: at(0), cpuSeconds: 100 },
          { at: at(60), cpuSeconds: 115 },
          { at: at(120), cpuSeconds: 130 },
          { at: at(180), cpuSeconds: 145 },
          { at: at(240), cpuSeconds: 160 },
        ],
        2,
      ),
    ).toBe(12.5);
  });

  it('sorts the readings, and rounds to one decimal', () => {
    expect(
      cpuPercent(
        [
          { at: at(180), cpuSeconds: 11 },
          { at: at(0), cpuSeconds: 10 },
        ],
        3,
      ),
    ).toBe(0.2);
  });

  it('counts nothing for the interval of a restart', () => {
    // The counter drops to 2 at the restart: only 10 → 20 and 2 → 12 count.
    expect(
      cpuPercent(
        [
          { at: at(0), cpuSeconds: 10 },
          { at: at(100), cpuSeconds: 20 },
          { at: at(200), cpuSeconds: 2 },
          { at: at(300), cpuSeconds: 12 },
        ],
        1,
      ),
    ).toBe(6.7);
  });

  it('never goes over 100 %', () => {
    expect(
      cpuPercent(
        [
          { at: at(0), cpuSeconds: 0 },
          { at: at(60), cpuSeconds: 600 },
        ],
        2,
      ),
    ).toBe(100);
  });

  it('is null without two readings, CPU count or elapsed time', () => {
    expect(cpuPercent([], 2)).toBeNull();
    expect(cpuPercent([{ at: at(0), cpuSeconds: 1 }], 2)).toBeNull();
    const two = [
      { at: at(0), cpuSeconds: 1 },
      { at: at(60), cpuSeconds: 2 },
    ];
    expect(cpuPercent(two, null)).toBeNull();
    expect(cpuPercent(two, 0)).toBeNull();
    expect(
      cpuPercent(
        [
          { at: at(0), cpuSeconds: 1 },
          { at: at(0), cpuSeconds: 2 },
        ],
        2,
      ),
    ).toBeNull();
  });
});
