// The daily expiry probe (decision 0009, point 10): Zillsh reads the expiry
// of every certificate it issued from what each domain really serves. With
// certbot renewing 30 days ahead, fewer than 14 days left means automatic
// renewal is failing: certificate_expiring, once per domain until its expiry
// moves later. The engine runs it daily (CERTIFICATES_PROBE), then queues the
// renewals of the certificates proven through Cloudflare's DNS, which
// certbot's timer never renews (decision 0012, M21).
// In the cluster, cert-manager says the expiry of its certificates, and renews
// them; there, a certificate that came after its run ended gets a run here
// (T-136).
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_DOMAINS,
  type InstanceDomainsJob,
} from '../../engine/jobs.js';
import { ActivityService } from '../activity/activity.service.js';
import { AlertsService } from '../monitoring/alerts.service.js';
import { Run } from '../servers/entities.js';
import { DnsResolver, readCertificateExpiry } from './domain-check.js';
import { Instance } from './entities.js';
import { lockReadyServer } from './server-ready.js';
import { runsOn } from './updates.service.js';
import { instanceLink } from './views.js';

export const EXPIRY_WARNING_DAYS = 14;
/** Zillsh renews a certificate proven through Cloudflare's DNS this many days ahead, as certbot does. */
export const RENEWAL_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
/** Domains probed at once: each takes at most 10 s. */
const AT_ONCE = 10;

/** Fewer than 14 days left, or none. */
export const expiringSoon = (expiresAt: Date, now: Date) =>
  expiresAt.getTime() - now.getTime() < EXPIRY_WARNING_DAYS * DAY_MS;

/** Expiring soon, and not warned about yet: never, or for an earlier expiry. */
export const shouldWarn = (
  expiresAt: Date,
  warnedFor: Date | null,
  now: Date,
) =>
  expiringSoon(expiresAt, now) &&
  (warnedFor === null || expiresAt.getTime() > warnedFor.getTime());

/** When a domain's certificate in the cluster ends, as cert-manager says; undefined when it has none. */
export type ClusterExpiry = (
  instanceId: string,
  domain: string,
) => Date | null | undefined;

interface Probed {
  id: string;
  name: string;
  expiry_warned_for: Date | null;
  instance_id: string;
  instance: string;
  in_cluster: boolean;
  team_id: string;
}

@Injectable()
export class CertificateProbe {
  private readonly logger = new Logger(CertificateProbe.name);
  private readonly production = loadConfig().production;

  constructor(
    private readonly dataSource: DataSource,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
    private readonly dns: DnsResolver,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
  ) {}

  /** The expiry of the certificate `name` serves. Rejects with a safe message. */
  read(name: string): Promise<Date> {
    return readCertificateExpiry(name, {
      production: this.production,
      resolve: (host) => this.dns.resolve(host),
    });
  }

  /**
   * Reads the expiry of every issued certificate, on servers of the teams on
   * Let's Encrypt from what each domain serves, and in the cluster from
   * `inCluster`. Returns how many it read. A domain that can't be read is
   * skipped until the next day.
   */
  async probeAll(
    now = new Date(),
    inCluster: ClusterExpiry = () => undefined,
  ): Promise<number> {
    const rows: Probed[] = await this.dataSource.query(
      `SELECT d.id, d.name, d.expiry_warned_for, i.id AS instance_id, i.name AS instance, i.team_id,
              s.kind = 'cluster' AS in_cluster
       FROM instance_domains d
       JOIN instances i ON i.id = d.instance_id
       JOIN servers s ON s.id = i.server_id
       JOIN teams t ON t.id = i.team_id
       WHERE d.certificate = 'issued' AND i.status <> 'removing'
         AND (s.kind = 'cluster' OR t.tls = 'letsencrypt')
       ORDER BY i.team_id, i.id, d.name`,
    );
    const changed = new Map<string, string>();
    let read = 0;
    for (let start = 0; start < rows.length; start += AT_ONCE)
      await Promise.all(
        rows.slice(start, start + AT_ONCE).map(async (row) => {
          if (!(await this.probe(row, now, inCluster))) return;
          read++;
          changed.set(row.instance_id, row.team_id);
        }),
      );
    for (const [instanceId, teamId] of changed)
      await this.activity.changed(teamId, { kind: 'domains', id: instanceId });
    return read;
  }

  /**
   * Queues one domains run per instance that has certificates proven through
   * Cloudflare's DNS with fewer than 30 days left, renewing those, on teams
   * still on Let's Encrypt. Whether a domain is proven through Cloudflare
   * again is the run's to decide, from the zones then: without the token, it
   * goes back to HTTP and certbot's timer. Never while anything runs on the
   * instance, a domains run included: it tries again the next day. Returns
   * how many runs it queued.
   */
  async queueRenewals(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() + RENEWAL_DAYS * DAY_MS);
    const due: { instance_id: string }[] = await this.dataSource.query(
      `SELECT DISTINCT d.instance_id FROM instance_domains d
       JOIN instances i ON i.id = d.instance_id
       JOIN servers s ON s.id = i.server_id AND s.kind = 'ssh'
       JOIN teams t ON t.id = i.team_id
       WHERE d.certificate = 'issued' AND d.certificate_challenge = 'cloudflare'
         AND d.certificate_expires_at < $1 AND t.tls = 'letsencrypt'
       ORDER BY d.instance_id`,
      [before],
    );
    let queued = 0;
    for (const { instance_id } of due)
      if (await this.renew(instance_id, before)) queued++;
    return queued;
  }

  /** One instance's renewal run. */
  private renew(instanceId: string, before: Date): Promise<boolean> {
    return this.queueRun(instanceId, async (manager) => {
      const domains: { id: string }[] = await manager.query(
        `SELECT id FROM instance_domains
         WHERE instance_id = $1 AND certificate = 'issued'
           AND certificate_challenge = 'cloudflare' AND certificate_expires_at < $2
         ORDER BY name`,
        [instanceId, before],
      );
      if (!domains.length) return null;
      return {
        renew: domains.map((d) => d.id),
        what: `Renewal of ${domains.length === 1 ? '1 certificate' : `${domains.length} certificates`} through Cloudflare's DNS`,
      };
    });
  }

  /**
   * A domains run for an instance in the cluster, some of whose domains got
   * their certificate after their run had ended. False when something runs on
   * the instance: the next minute, then.
   */
  applyIssued(instanceId: string, names: string[]): Promise<boolean> {
    return this.queueRun(instanceId, async () => ({
      renew: [],
      what: `HTTPS for ${names.length === 1 ? names[0] : `${names.length} domains`}`,
    }));
  }

  /** One instance's domains run that nobody asked for, if nothing runs on it. True when queued. */
  private async queueRun(
    instanceId: string,
    plan: (
      manager: EntityManager,
    ) => Promise<{ renew: string[]; what: string } | null>,
  ): Promise<boolean> {
    let queued: {
      instance: Instance;
      run: Run;
      renew: string[];
      what: string;
    } | null;
    try {
      // The instance locked: a change, an update or another renewal waits,
      // and then sees this run (UpdatesService.active, DomainsService.apply).
      queued = await this.dataSource.transaction(async (manager) => {
        const instance = await manager.findOne(Instance, {
          where: { id: instanceId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!instance?.currentUpdateId || (await runsOn(manager, instance)))
          return null;
        const planned = await plan(manager);
        if (!planned) return null;
        await lockReadyServer(manager, instance.serverId);
        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_domains',
            status: 'queued',
          }),
        );
        await manager.update(Instance, instance.id, { domainsRunId: run.id });
        return { instance, run, ...planned };
      });
    } catch (error) {
      // A server waiting for its bootstrap: the next day, then.
      if (error instanceof HttpException) return false;
      throw error;
    }
    if (!queued) return false;
    const { instance, run, renew, what } = queued;
    const job: InstanceDomainsJob = {
      instanceId: instance.id,
      runId: run.id,
      renew,
    };
    try {
      await this.queue.add(INSTANCE_DOMAINS, job, {
        jobId: run.id,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever, and keep the instance busy.
      await this.dataSource.manager.update(Run, run.id, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      this.logger.warn(
        `Could not queue the domains run of instance ${instance.id}`,
      );
      return false;
    }
    await this.activity.record({
      teamId: instance.teamId,
      kind: 'domains.queued',
      message: `${what} queued for ${instance.name}`,
      link: `${instanceLink(instance.teamId, instance.id)}/domains`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: null,
    });
    await this.activity.changed(instance.teamId, {
      kind: 'domains',
      id: instance.id,
    });
    return true;
  }

  private async probe(
    row: Probed,
    now: Date,
    inCluster: ClusterExpiry,
  ): Promise<boolean> {
    let expiresAt: Date;
    try {
      if (row.in_cluster) {
        const known = inCluster(row.instance_id, row.name);
        if (!known) throw new Error('cert-manager has none');
        expiresAt = known;
      } else expiresAt = await this.read(row.name);
    } catch (error) {
      this.logger.warn(
        `Could not read the certificate of ${row.name}: ${(error as Error).message}`,
      );
      return false;
    }
    // Only while still issued: a run may have changed it meanwhile.
    const [, stored]: [unknown[], number] = await this.dataSource.query(
      `UPDATE instance_domains SET certificate_expires_at = $2
       WHERE id = $1 AND certificate = 'issued' RETURNING id`,
      [row.id, expiresAt],
    );
    if (!stored || !shouldWarn(expiresAt, row.expiry_warned_for, now))
      return stored > 0;
    // Claimed in Postgres, so two probes never warn twice for one expiry.
    const [, claimed]: [unknown[], number] = await this.dataSource.query(
      `UPDATE instance_domains SET expiry_warned_for = $2
       WHERE id = $1 AND (expiry_warned_for IS NULL OR expiry_warned_for < $2) RETURNING id`,
      [row.id, expiresAt],
    );
    if (claimed)
      await this.alerts.certificateExpiring({
        teamId: row.team_id,
        instanceId: row.instance_id,
        instanceName: row.instance,
        domain: row.name,
        expiresAt,
        now,
      });
    return true;
  }
}
