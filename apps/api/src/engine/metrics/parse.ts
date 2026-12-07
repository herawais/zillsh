// The one command metrics are read with, and its parser. The command only
// reads: /proc, df, and systemd's accounting of the instances' units.

export const METRICS_COMMAND = [
  'sh',
  '-c',
  [
    'cat /proc/loadavg',
    "echo '--- meminfo'",
    'cat /proc/meminfo',
    "echo '--- disk'",
    'df -B1 --output=used,size / | tail -n 1',
    "echo '--- units'",
    // sudo: the management user always has it, and it does not depend on D-Bus.
    "units=$(sudo -n systemctl list-units 'zill-odoo@*' --plain --no-legend --all | awk '{print $1}')",
    'if [ -n "$units" ]; then sudo -n systemctl show $units --property=Id,MemoryCurrent,CPUUsageNSec --no-pager; fi',
  ].join('; '),
];

export interface ServerReading {
  load1: number;
  memoryUsed: number;
  memoryTotal: number;
  diskUsed: number;
  diskTotal: number;
  instances: { id: string; memory: number | null; cpuSeconds: number | null }[];
}

const UNIT = /^zill-odoo@([a-z0-9]{8})\.service$/;
const number = (value: string | undefined) => {
  const n = Number(value);
  return value !== undefined && /^\d+$/.test(value) && Number.isSafeInteger(n)
    ? n
    : null;
};

export function parseMetrics(output: string): ServerReading {
  const [loadPart, memPart = '', diskPart = '', unitsPart = ''] = output.split(
    /^--- (?:meminfo|disk|units)$/m,
  );
  const load1 = Number(loadPart.trim().split(/\s+/)[0]);

  const kb = (field: string) =>
    Number(
      new RegExp(`^${field}:\\s+(\\d+) kB$`, 'm').exec(memPart)?.[1] ?? NaN,
    ) * 1024;
  const memoryTotal = kb('MemTotal');
  const memoryUsed = memoryTotal - kb('MemAvailable');

  const [diskUsed, diskTotal] = diskPart.trim().split(/\s+/).map(Number);

  const instances: ServerReading['instances'] = [];
  for (const block of unitsPart.trim().split(/\n\s*\n/)) {
    const props = Object.fromEntries(
      block
        .split('\n')
        .map((line) => line.split('='))
        .filter((pair) => pair.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join('=').trim()]),
    );
    const id = UNIT.exec(props.Id ?? '')?.[1];
    if (!id) continue;
    const cpu = number(props.CPUUsageNSec);
    instances.push({
      id,
      memory: number(props.MemoryCurrent),
      cpuSeconds: cpu === null ? null : cpu / 1e9,
    });
  }

  for (const [name, value] of Object.entries({
    load1,
    memoryTotal,
    memoryUsed,
    diskUsed,
    diskTotal,
  }))
    if (!Number.isFinite(value))
      throw new Error(`Could not read ${name} from the server's metrics`);
  return { load1, memoryUsed, memoryTotal, diskUsed, diskTotal, instances };
}
