import { parseMetrics } from './parse.js';

const output = `0.42 0.30 0.25 2/345 6789
--- meminfo
MemTotal:        8000000 kB
MemFree:         1000000 kB
MemAvailable:    6000000 kB
Buffers:          100000 kB
--- disk
  21474836480  107374182400
--- units
Id=zill-odoo@k3x9m2pa.service
MemoryCurrent=314572800
CPUUsageNSec=12500000000

Id=zill-odoo@stopped1.service
MemoryCurrent=[not set]
CPUUsageNSec=[not set]

Id=zill-odoo@bad-name.service
MemoryCurrent=1
CPUUsageNSec=1
--- cpus
4
`;

describe('parseMetrics', () => {
  it('reads load, memory, disk and each instance', () => {
    expect(parseMetrics(output)).toEqual({
      load1: 0.42,
      memoryTotal: 8_000_000 * 1024,
      memoryUsed: 2_000_000 * 1024,
      diskUsed: 21474836480,
      diskTotal: 107374182400,
      cpuCount: 4,
      instances: [
        { id: 'k3x9m2pa', memory: 314572800, cpuSeconds: 12.5 },
        { id: 'stopped1', memory: null, cpuSeconds: null },
      ],
    });
  });

  it('reads a server with no instances', () => {
    expect(
      parseMetrics(output.split('--- units')[0] + '--- units\n').instances,
    ).toEqual([]);
  });

  it('reads the CPU count after the units, and none when it is missing or odd', () => {
    const noUnits = `${output.split('--- units')[0]}--- units\n--- cpus\n2\n`;
    expect(parseMetrics(noUnits).cpuCount).toBe(2);
    expect(parseMetrics(output.split('--- cpus')[0]).cpuCount).toBeNull();
    expect(
      parseMetrics(output.replace('--- cpus\n4', '--- cpus\n0')).cpuCount,
    ).toBeNull();
    expect(
      parseMetrics(output.replace('--- cpus\n4', '--- cpus\nmany')).cpuCount,
    ).toBeNull();
  });

  it('refuses output it cannot read', () => {
    expect(() => parseMetrics('garbage')).toThrow(/Could not read/);
  });
});
