import { issuesCertificates } from '../servers/not-a-cluster.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_DOMAINS,
  type InstanceDomainsJob,
} from '../../engine/jobs.js';
import { runError } from '../../engine/processors/run-error.js';
import { ActivityService } from '../activity/activity.service.js';
import { zoneOf } from '../integrations/cloudflare.js';
import { TeamIntegration } from '../integrations/entities.js';
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { conflict } from './conflict.js';
import { checkDomain, DnsResolver, PROXY_HINTS } from './domain-check.js';
import { addProblem, ownDomain, planDomainChange } from './domain-rules.js';
import { domainsOf } from './domains-store.js';
import type {
  ChangeDomainDto,
  DomainChangeDto,
  DomainDto,
  DomainRunDto,
  DomainsDto,
  NewDomainDto,
} from './dto.js';
import { Domain, Instance } from './entities.js';
import { domainProblem, ownHostProblem } from './rules.js';
import { lockReadyServer } from './server-ready.js';
import { UpdatesService } from './updates.service.js';
import { instanceLink, toDomainDto } from './views.js';

/** Postgres's unique violation, for races the checks before it lost. */
const isUniqueViolation = (error: unknown) =>
  (error as { driverError?: { code?: string } }).driverError?.code === '23505';

/** What one change did, inside its transaction. */
interface Made {
  /** For Activity: what changed, as a sentence without its full stop. */
  message: string;
  /** Domain ids whose certificate the run renews. */
  renew?: string[];
  /** The main domain changed, and with it the instance's host name. */
  mainChanged?: boolean;
}

/**
 * An instance's domains (T-084, decision 0009). Every change, and every
 * renewal, queues a domains run (instance_domains) once an update created
 * the instance's database; before, the change is only stored and the update
 * that creates the database applies it. Check DNS answers at once.
 */
@Injectable()
export class DomainsService {
  private readonly production = loadConfig().production;
  private readonly clusterIssues = issuesCertificates(loadConfig().cluster);

  constructor(
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly updates: UpdatesService,
    private readonly activity: ActivityService,
    private readonly dns: DnsResolver,
  ) {}

  async list(teamId: string, instanceId: string): Promise<DomainsDto> {
    const instance = await this.updates.find(teamId, instanceId);
    const db = this.dataSource.manager;
    const run = instance.domainsRunId
      ? await db.findOneBy(Run, { id: instance.domainsRunId })
      : null;
    return {
      domains: (await domainsOf(db, instance.id)).map(toDomainDto),
      https: await this.getsCertificates(db, instance),
      run: run && {
        id: run.id,
        status: run.status,
        createdAt: run.createdAt,
        finishedAt: run.finishedAt,
        error: run.status === 'failed' ? runError(run.log) : null,
      },
    };
  }

  async add(
    teamId: string,
    instanceId: string,
    input: NewDomainDto,
    userId: string,
  ): Promise<DomainChangeDto> {
    const name = input.name.toLowerCase();
    if (domainProblem(name))
      throw new BadRequestException(
        'name must be a host name, such as www.shop.example.com, without wildcards',
      );
    const own = ownHostProblem(name, loadConfig().publicUrl);
    if (own) throw new ConflictException(own);
    let id = '';
    const { runId } = await this.apply(
      teamId,
      instanceId,
      userId,
      async (manager, instance, guard) => {
        await guard();
        const limit = addProblem(
          await manager.countBy(Domain, { instanceId: instance.id }),
        );
        if (limit) throw new ConflictException(limit);
        const taken = await manager.findOneBy(Domain, { name });
        if (taken)
          throw new ConflictException(
            taken.instanceId === instance.id
              ? `This instance already has the domain ${name}`
              : `${name} is already a domain of another instance`,
          );
        ({ id } = await manager.save(
          manager.create(Domain, {
            instanceId: instance.id,
            name,
            main: false,
            redirect: input.redirect ?? false,
          }),
        ));
        return {
          message: `Domain ${name} added to ${instance.name}${input.redirect ? ', redirecting' : ''}`,
        };
      },
    );
    return { domain: await this.dto(id), runId };
  }

  /** {main?, redirect?}. Nothing to change: 200 with no run. */
  async change(
    teamId: string,
    instanceId: string,
    domainId: string,
    input: ChangeDomainDto,
    userId: string,
  ): Promise<DomainChangeDto> {
    const { runId } = await this.apply(
      teamId,
      instanceId,
      userId,
      async (manager, instance, guard) => {
        const domain = await this.domainOf(manager, instance.id, domainId);
        const plan = planDomainChange(domain, input);
        if ('problem' in plan) throw new BadRequestException(plan.problem);
        const { change } = plan;
        if (change.main === undefined && change.redirect === undefined)
          return null;
        await guard();
        if (!change.main) {
          await manager.update(Domain, domain.id, {
            redirect: change.redirect,
          });
          return {
            message: change.redirect
              ? `Domain ${domain.name} of ${instance.name} now redirects to the main domain`
              : `Domain ${domain.name} of ${instance.name} now serves Odoo`,
          };
        }
        // The former main domain first: one main per instance, at every statement.
        await manager.update(
          Domain,
          { instanceId: instance.id, main: true },
          { main: false },
        );
        await manager.update(Domain, domain.id, {
          main: true,
          redirect: false,
        });
        const team = await manager.findOneByOrFail(Team, {
          id: instance.teamId,
        });
        await manager.update(Instance, instance.id, {
          hostname: domain.name,
          domain: ownDomain(domain.name, instance.name, team.baseDomain),
        });
        return {
          message: `Main domain of ${instance.name} now ${domain.name}`,
          mainChanged: true,
        };
      },
    );
    return { domain: await this.dto(domainId), runId };
  }

  /** The main domain stays: make another one main first. */
  async remove(
    teamId: string,
    instanceId: string,
    domainId: string,
    userId: string,
  ): Promise<DomainRunDto> {
    return this.apply(
      teamId,
      instanceId,
      userId,
      async (manager, instance, guard) => {
        const domain = await this.domainOf(manager, instance.id, domainId);
        if (domain.main)
          throw new BadRequestException(
            "The main domain can't be removed: make another domain main first",
          );
        await guard();
        await manager.delete(Domain, domain.id);
        return {
          message: `Domain ${domain.name} removed from ${instance.name}`,
        };
      },
    );
  }

  /**
   * Renew certificate: certbot renews it now, or gets a first one. Let's
   * Encrypt's own limits apply. Needs Let's Encrypt (400) and a database (409).
   */
  async renew(
    teamId: string,
    instanceId: string,
    domainId: string,
    userId: string,
  ): Promise<DomainRunDto> {
    return this.apply(
      teamId,
      instanceId,
      userId,
      async (manager, instance, guard) => {
        const server = await this.serverOf(manager, instance);
        const inCluster = server.kind === 'cluster';
        if (!(await this.getsCertificates(manager, instance)))
          throw new BadRequestException(
            inCluster
              ? "This cluster gives no certificates: whoever runs Zillsh names a cert-manager issuer in instances.ingress.annotations of its Helm chart first. The team's settings don't count here"
              : "This team doesn't get certificates: turn Let's Encrypt on in the team's settings first",
          );
        const domain = await this.domainOf(manager, instance.id, domainId);
        // cert-manager renews by itself, and Zillsh has no right to ask it to.
        if (inCluster && domain.certificate === 'issued')
          throw new ConflictException(
            `cert-manager renews the certificates of ${server.name} by itself: there is nothing to ask for`,
          );
        await guard();
        if (!instance.currentUpdateId)
          throw conflict(
            'no_database',
            'This instance has no database yet: renew once an update created it',
          );
        return {
          message: `Certificate renewal of ${domain.name} queued for ${instance.name}`,
          renew: [domain.id],
        };
      },
    );
  }

  /**
   * Apply the domains again as they are (T-086): a domains run with no
   * renewals, for Retry after a failed one. Needs a database (409), since
   * the update that creates it applies them.
   */
  async applyAgain(
    teamId: string,
    instanceId: string,
    userId: string,
  ): Promise<DomainRunDto> {
    return this.apply(
      teamId,
      instanceId,
      userId,
      async (_manager, instance, guard) => {
        await guard();
        if (!instance.currentUpdateId)
          throw conflict(
            'no_database',
            'This instance has no database yet: the update that creates it applies its domains',
          );
        return { message: `Domains run of ${instance.name} queued` };
      },
    );
  }

  /**
   * Check DNS: does the domain reach this instance? Answers at once, queues
   * nothing. Behind Cloudflare's proxy, its hint depends on whether the
   * zones the team's token showed at its last test hold the domain.
   */
  async check(
    teamId: string,
    instanceId: string,
    domainId: string,
  ): Promise<DomainDto> {
    const instance = await this.updates.find(teamId, instanceId);
    const domain = await this.domainOf(
      this.dataSource.manager,
      instance.id,
      domainId,
    );
    const cloudflare = await this.dataSource.manager.findOneBy(
      TeamIntegration,
      { teamId: instance.teamId, kind: 'cloudflare' },
    );
    const inCluster =
      (await this.serverOf(this.dataSource.manager, instance)).kind ===
      'cluster';
    const check = await checkDomain(domain.name, instance.id, {
      production: this.production,
      internal: inCluster,
      resolve: (host) => this.dns.resolve(host),
      covered: zoneOf(domain.name, cloudflare?.zones ?? []) !== null,
    });
    // The token is for certbot's certificates, on servers.
    if (check.hint && inCluster) check.hint = PROXY_HINTS.cluster;
    domain.check = check;
    domain.checkedAt = new Date();
    await this.dataSource.manager.update(Domain, domain.id, {
      check,
      checkedAt: domain.checkedAt,
    });
    await this.activity.changed(teamId, { kind: 'domains', id: instance.id });
    return toDomainDto(domain);
  }

  /**
   * One change, in one transaction with the instance locked: `change` checks
   * what it must, calls `guard` (409 while the instance is being removed or
   * anything runs on it) before it writes, and returns what it did, or null
   * for nothing. Then the domains run is stored, once there is a database.
   * After the commit: the job, Activity, and the live changes.
   */
  private async apply(
    teamId: string,
    instanceId: string,
    userId: string,
    change: (
      manager: EntityManager,
      instance: Instance,
      guard: () => Promise<void>,
    ) => Promise<Made | null>,
  ): Promise<{ runId: string | null }> {
    let applied: { instance: Instance; run: Run | null; made: Made } | null;
    try {
      applied = await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        const guard = async () => {
          if (instance.status === 'removing')
            throw conflict('removing', 'This instance is being removed');
          if (await this.updates.active(manager, instance))
            throw conflict(
              'busy',
              'Something is running on this instance: change its domains once it finishes',
            );
        };
        const made = await change(manager, instance, guard);
        if (!made) return null;
        if (!instance.currentUpdateId) return { instance, run: null, made };
        await lockReadyServer(manager, instance.serverId);
        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_domains',
            status: 'queued',
            createdBy: userId,
          }),
        );
        await manager.update(Instance, instance.id, { domainsRunId: run.id });
        return { instance, run, made };
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(
          'That domain is already a domain of an instance',
        );
      throw error;
    }
    if (!applied) return { runId: null };

    const { instance, run, made } = applied;
    if (run)
      await this.enqueue({
        instanceId: instance.id,
        runId: run.id,
        renew: made.renew ?? [],
      });
    await this.activity.record({
      teamId,
      kind: 'domains.queued',
      message: run
        ? made.message
        : `${made.message}: the update that creates its database applies it`,
      link: `${instanceLink(teamId, instance.id)}/domains`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: userId,
    });
    await this.activity.changed(teamId, { kind: 'domains', id: instance.id });
    if (made.mainChanged)
      await this.activity.changed(teamId, {
        kind: 'instance',
        id: instance.id,
      });
    return { runId: run?.id ?? null };
  }

  private serverOf(
    manager: EntityManager,
    instance: Pick<Instance, 'serverId'>,
  ): Promise<Server> {
    return manager.findOneByOrFail(Server, { id: instance.serverId });
  }

  /** On a server, with the team's Let's Encrypt; in the cluster, with its cert-manager. */
  private async getsCertificates(
    manager: EntityManager,
    instance: Pick<Instance, 'serverId' | 'teamId'>,
  ): Promise<boolean> {
    if ((await this.serverOf(manager, instance)).kind === 'cluster')
      return this.clusterIssues;
    const team = await manager.findOneByOrFail(Team, { id: instance.teamId });
    return team.tls === 'letsencrypt';
  }

  private async domainOf(
    manager: EntityManager,
    instanceId: string,
    domainId: string,
  ): Promise<Domain> {
    const domain = await manager.findOneBy(Domain, {
      id: domainId,
      instanceId,
    });
    if (!domain) throw new NotFoundException('Domain not found');
    return domain;
  }

  private async dto(domainId: string): Promise<DomainDto> {
    return toDomainDto(
      await this.dataSource.manager.findOneByOrFail(Domain, { id: domainId }),
    );
  }

  private async enqueue(job: InstanceDomainsJob) {
    try {
      await this.queue.add(INSTANCE_DOMAINS, job, {
        jobId: job.runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever, and keep the instance busy.
      await this.dataSource.manager.update(Run, job.runId, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }
}
