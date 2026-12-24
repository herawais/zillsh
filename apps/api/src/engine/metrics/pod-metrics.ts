// What metrics.k8s.io says of an instance's Odoo pods, as the metrics table
// has it (T-140). Pure, so the rules are unit-tested.
import type { KubernetesObject } from '@kubernetes/client-node';
import { INSTANCE } from '../cluster/instance-objects.js';

export interface PodMetrics extends KubernetesObject {
  /** When it was read, and so what its CPU is averaged up to. */
  timestamp?: string;
  containers?: { name: string; usage?: { cpu?: string; memory?: string } }[];
}

export interface PodReading {
  at: Date;
  /** In use, in cores. */
  cores: number;
  /** In bytes. */
  memory: number;
}

const UNITS: Record<string, number> = {
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  '': 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
  Pi: 2 ** 50,
  Ei: 2 ** 60,
};

/** A quantity as Kubernetes writes it (`3020964n`, `13480Ki`, `1.5`, `1e3`); null when it is none. */
export function quantity(text: string | undefined): number | null {
  const [, value, unit] =
    /^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/.exec(text ?? '') ?? [];
  const scale = UNITS[unit];
  return value === undefined || scale === undefined
    ? null
    : Number(value) * scale;
}

/**
 * Each instance's reading: its Odoo containers together, as of the newest.
 * An instance with a pod that can't be read has none, not a part of one.
 */
export function readingsOf(pods: PodMetrics[]): Map<string, PodReading> {
  const readings = new Map<string, PodReading | null>();
  for (const { metadata, timestamp, containers } of pods) {
    const id = metadata?.labels?.[INSTANCE];
    const usage = containers?.find(({ name }) => name === 'odoo')?.usage;
    if (!id) continue;
    const at = new Date(timestamp ?? NaN);
    const cores = quantity(usage?.cpu);
    const memory = quantity(usage?.memory);
    const sum = readings.get(id);
    readings.set(
      id,
      sum === null ||
        cores === null ||
        memory === null ||
        Number.isNaN(at.getTime())
        ? null
        : {
            at: sum && sum.at > at ? sum.at : at,
            cores: (sum?.cores ?? 0) + cores,
            memory: (sum?.memory ?? 0) + memory,
          },
    );
  }
  return new Map(
    [...readings].filter((entry): entry is [string, PodReading] => !!entry[1]),
  );
}

/**
 * The table holds CPU seconds that only grow, whose growth between two rows
 * the charts read as the cores used. Kubernetes gives the cores: this is the
 * counter that grows by just that. Null for a reading that was stored before.
 */
export function nextCpuSeconds(
  last: { at: Date; cpuSeconds: number } | null,
  { at, cores }: Pick<PodReading, 'at' | 'cores'>,
): number | null {
  if (!last) return 0;
  const seconds = (at.getTime() - last.at.getTime()) / 1000;
  return seconds > 0 ? last.cpuSeconds + cores * seconds : null;
}
