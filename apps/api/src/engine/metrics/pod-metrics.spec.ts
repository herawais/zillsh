import {
  nextCpuSeconds,
  type PodMetrics,
  quantity,
  readingsOf,
} from './pod-metrics.js';

const pod = (
  id: string,
  second: number,
  usage?: { cpu?: string; memory?: string },
): PodMetrics => ({
  metadata: { labels: { 'zillsh/instance': id } },
  timestamp: `2026-12-24T10:00:${String(second).padStart(2, '0')}Z`,
  containers: [
    // One that something else in the cluster added.
    { name: 'sidecar', usage: { cpu: '1', memory: '1Gi' } },
    { name: 'odoo', usage },
  ],
});

describe("the pods' CPU and memory", () => {
  it('reads any quantity of Kubernetes', () => {
    expect(quantity('3020964n')).toBeCloseTo(0.003020964, 12);
    expect(quantity('250m')).toBe(0.25);
    expect(quantity('2')).toBe(2);
    expect(quantity('13480Ki')).toBe(13480 * 1024);
    expect(quantity('1.5Gi')).toBe(1.5 * 1024 ** 3);
    expect(quantity('129e6')).toBe(129_000_000);
    expect(quantity('128M')).toBe(128_000_000);
    for (const none of [undefined, '', 'Ki', '1Xi', '-1', 'constructor'])
      expect(quantity(none)).toBeNull();
  });

  it("adds up an instance's pods, Odoo's container alone", () => {
    const readings = readingsOf([
      pod('aaaaaaaa', 5, { cpu: '100m', memory: '100Mi' }),
      pod('aaaaaaaa', 9, { cpu: '200m', memory: '50Mi' }),
      pod('bbbbbbbb', 5, { cpu: '1', memory: '1Mi' }),
      pod('cccccccc', 5, { cpu: '1' }),
      pod('cccccccc', 5, { cpu: '1', memory: '1Mi' }),
    ]);
    expect([...readings.keys()]).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    const sum = readings.get('aaaaaaaa')!;
    expect(sum.at.toISOString()).toBe('2026-12-24T10:00:09.000Z');
    expect(sum.cores).toBeCloseTo(0.3);
    expect(sum.memory).toBe(150 * 1024 ** 2);
  });

  it('makes the counter the charts read, and takes no reading twice', () => {
    const at = (second: number) => new Date(second * 1000);
    expect(nextCpuSeconds(null, { at: at(0), cores: 0.5 })).toBe(0);
    const last = { at: at(60), cpuSeconds: 10 };
    // 0.5 cores for a minute: the chart divides 30 by 60 again.
    expect(nextCpuSeconds(last, { at: at(120), cores: 0.5 })).toBe(40);
    expect(nextCpuSeconds(last, { at: at(60), cores: 0.5 })).toBeNull();
    expect(nextCpuSeconds(last, { at: at(45), cores: 0.5 })).toBeNull();
  });
});
