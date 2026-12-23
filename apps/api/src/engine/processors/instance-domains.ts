import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { CertificateProbe } from '../../modules/instances/certificate-probe.js';
import {
  domainNames,
  domainsVars,
} from '../../modules/instances/domain-rules.js';
import {
  domainsOf,
  recordCertificates,
} from '../../modules/instances/domains-store.js';
import { Instance } from '../../modules/instances/entities.js';
import { instanceLink } from '../../modules/instances/views.js';
import {
  DomainChallenges,
  type RunChallenges,
} from '../../modules/integrations/challenges.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { Server } from '../../modules/servers/entities.js';
import { issuesCertificates } from '../../modules/servers/not-a-cluster.js';
import { Team } from '../../modules/teams/entities.js';
import { loadConfig } from '../../config/config.js';
import type { Certificate } from '../cluster/certificates.js';
import { ClusterInstances } from '../cluster/cluster-instances.js';
import { tlsNameOf } from '../cluster/instance-objects.js';
import { ENGINE_QUEUE } from '../engine.module.js';
import { CERTIFICATES_PROBE, type InstanceDomainsJob } from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

const DAY_MS = 24 * 60 * 60_000;

/**
 * instance.domains (T-084): applies an instance's domains with
 * instance_domains, in seconds, without restarting Odoo, and records each
 * domain's certificate from the result. A certificate that fails never fails
 * the run; a run that fails is a failed run, with its notification. It also
 * schedules the daily certificate probe, which the api's CertificateProbe does.
 */
@Injectable()
export class InstanceDomains implements OnModuleInit {
  private readonly logger = new Logger(InstanceDomains.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
    private readonly certificates: CertificateProbe,
    private readonly challenges: DomainChallenges,
    private readonly clusters: ClusterInstances,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'certificates-probe',
      { every: DAY_MS },
      { name: CERTIFICATES_PROBE },
    );
  }

  /**
   * CERTIFICATES_PROBE: the daily expiry probe, then the renewals of the
   * certificates proven through Cloudflare's DNS, which certbot's timer
   * never renews (T-104). In the cluster, cert-manager says each expiry.
   */
  async probe(): Promise<void> {
    const [{ count }] = (await this.dataSource.query(
      `SELECT count(*)::int AS count FROM instance_domains d
       JOIN instances i ON i.id = d.instance_id
       JOIN servers s ON s.id = i.server_id AND s.kind = 'cluster'
       WHERE d.certificate = 'issued'`,
    )) as { count: number }[];
    const held = count ? await this.inCluster() : null;
    await this.certificates.probeAll(
      new Date(),
      (instanceId, name) => held?.get(tlsNameOf(instanceId, name))?.expiresAt,
    );
    await this.certificates.queueRenewals();
  }

  /**
   * Every minute (with METRICS_COLLECT): a certificate in the cluster may come
   * after the run that asked for it, once its domain is put right or
   * cert-manager tries again. Its instance then gets a domains run, which
   * serves the domain over HTTPS and records it. Not again after such a run
   * failed: the team was told, and the next one is theirs to ask for.
   */
  async noticeIssued(): Promise<void> {
    if (!issuesCertificates(loadConfig().cluster)) return;
    const missing: { instance_id: string; name: string }[] =
      await this.dataSource.query(
        `SELECT d.instance_id, d.name FROM instance_domains d
         JOIN instances i ON i.id = d.instance_id
         JOIN servers s ON s.id = i.server_id AND s.kind = 'cluster'
         LEFT JOIN runs r ON r.id = i.domains_run_id
         WHERE d.certificate <> 'issued' AND i.current_update_id IS NOT NULL
           AND i.status <> 'removing'
           AND (r.id IS NULL OR r.status <> 'failed' OR r.created_by IS NOT NULL)
         ORDER BY d.instance_id, d.name`,
      );
    const held = missing.length ? await this.inCluster() : null;
    if (!held) return;
    const issued = new Map<string, string[]>();
    for (const { instance_id: id, name } of missing)
      if (held.get(tlsNameOf(id, name))?.ready)
        issued.set(id, [...(issued.get(id) ?? []), name]);
    for (const [id, names] of issued)
      await this.certificates.applyIssued(id, names);
  }

  /** Every certificate in the cluster, by name; null, with a warning, when it doesn't answer. */
  private inCluster(): Promise<Map<string, Certificate> | null> {
    return this.clusters.certificates().catch((error: Error) => {
      this.logger.warn(
        `The cluster's certificates can't be read: ${error.message}`,
      );
      return null;
    });
  }

  async run({ instanceId, runId, renew }: InstanceDomainsJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const db = this.dataSource.manager;
    const instance = await db.findOneBy(Instance, {
      id: instanceId,
      domainsRunId: runId,
    });
    const server =
      instance && (await db.findOneBy(Server, { id: instance.serverId }));
    const team =
      instance && (await db.findOneBy(Team, { id: instance.teamId }));
    const skip = async (reason: string) => {
      await this.dataSource.query(
        'UPDATE runs SET log = log || $2 WHERE id = $1',
        [runId, `Zillsh: ${reason}\n`],
      );
      await this.runs.finish(runId, { ok: false, unreachable: false });
      if (instance)
        await this.activity.changed(instance.teamId, {
          kind: 'domains',
          id: instance.id,
        });
    };
    if (!instance || !server || !team)
      return skip(
        'the instance or its server is gone, so its domains were not applied.',
      );
    if (instance.status === 'removing')
      return skip(
        'the instance is being removed, so its domains were not applied.',
      );

    // The domains as they are now: changes wait for this run to end (409).
    const domains = await domainsOf(db, instance.id);
    const renewed = domains
      .filter((d) => (renew ?? []).includes(d.id))
      .map((d) => d.name);
    let challenges: RunChallenges['challenges'] = {};
    const outcome = await this.runs.execute(
      runId,
      server,
      'instance_domains',
      async (log) => {
        // The zones now (decision 0012, M21); the token only in vars.json.
        // In the cluster, certificates aren't certbot's (decision 0017, point 20).
        const proof: RunChallenges =
          server.kind === 'cluster'
            ? { challenges: {}, token: null }
            : await this.challenges.forRun(
                team,
                domainNames(instance.hostname, domains),
                log,
              );
        challenges = proof.challenges;
        return {
          zill_instance_id: instance.id,
          zill_http_port: instance.httpPort,
          zill_gevent_port: instance.geventPort,
          ...domainsVars(instance.hostname, domains, challenges),
          zill_renew: renewed,
          zill_tls: team.tls,
          zill_tls_email: team.tlsEmail ?? '',
          ...(proof.token ? { zill_cloudflare_token: proof.token } : {}),
        };
      },
    );
    await this.runs.finish(runId, outcome);
    const failures = outcome.ok
      ? await recordCertificates(db, instance.id, outcome.result?.domains, {
          challenges,
          renewed,
        })
      : 0;

    const { teamId } = instance;
    await this.activity.changed(teamId, { kind: 'domains', id: instance.id });
    // Its URL turns https once the main domain has its certificate.
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    const certificates =
      failures === 1
        ? '1 certificate failed'
        : `${failures} certificates failed`;
    await this.activity.record({
      teamId,
      kind: outcome.ok ? 'domains.applied' : 'domains.failed',
      message: outcome.ok
        ? `Domains of ${instance.name} applied${failures ? `, ${certificates}` : ''}`
        : `Applying the domains of ${instance.name} failed`,
      link: `${instanceLink(teamId, instance.id)}/domains`,
      instanceId: instance.id,
      serverId: server.id,
      actorId: claimed.actorId,
    });
    if (!outcome.ok)
      await this.alerts.runFailed(runId, {
        id: instance.id,
        name: instance.name,
      });
  }
}
