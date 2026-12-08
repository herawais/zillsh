import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { randomBytes, randomInt } from 'node:crypto';
import { DataSource, type EntityManager, Repository } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  INSTANCE_DEPLOY,
  INSTANCE_REMOVE,
  type InstanceDeployJob,
  type InstanceRemoveJob,
} from '../../engine/jobs.js';
import { SshTools } from '../../engine/ssh/ssh-tools.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run, Server } from '../servers/entities.js';
import type { Team } from '../teams/entities.js';
import type {
  BranchDto,
  BuildDto,
  BuildLogDto,
  CreatedProjectDto,
  InstanceDto,
  NewProjectDto,
  ProjectDto,
  ProjectSummaryDto,
  RemovalDto,
} from './dto.js';
import { Branch, Build, Instance, Project, type Stage } from './entities.js';
import type { Role } from '../teams/roles.js';
import { instanceHostname, isBranchName, projectSlug } from './git.js';
import { readWebhook, verifyWebhook } from './webhook.js';

const FIRST_PORT = 8100;
const LAST_PORT = 8998;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

const newInstanceId = () =>
  Array.from({ length: 8 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join(
    '',
  );

// Plain objects, not DTO instances, so they can be spread into larger ones.
const toSummary = (p: Project) => ({
  id: p.id,
  name: p.name,
  slug: p.slug,
  gitUrl: p.gitUrl,
  odooVersion: p.odooVersion,
  serverId: p.serverId,
  createdAt: p.createdAt,
});

const DATABASE_RESULTS = ['fresh', 'kept', 'copied'] as const;
/** The deploy playbook's `database` result (playbook-contract.md), when the run succeeded. */
const databaseOf = (run: Run) => {
  const value = run.status === 'success' ? run.result?.database : undefined;
  return DATABASE_RESULTS.find((d) => d === value) ?? null;
};

const toBuild = (build: Build, branch: string, run: Run) => ({
  id: build.id,
  branch,
  commit: build.commit,
  commitMessage: build.commitMessage,
  trigger: build.trigger,
  status: run.status,
  runId: run.id,
  createdAt: build.createdAt,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  database: databaseOf(run),
});

@Injectable()
export class ProjectsService {
  private readonly publicUrl = loadConfig().publicUrl;

  constructor(
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(Build) private readonly builds: Repository<Build>,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
  ) {}

  async list(teamId: string): Promise<ProjectSummaryDto[]> {
    const rows = await this.projects.find({
      where: { teamId },
      order: { name: 'ASC' },
    });
    return rows.map(toSummary);
  }

  async get(teamId: string, projectId: string): Promise<ProjectDto> {
    const project = await this.find(teamId, projectId, { team: true });
    const branches = await this.dataSource.manager.find(Branch, {
      where: { projectId },
      order: { name: 'ASC' },
    });
    const branchDtos: BranchDto[] = [];
    for (const branch of branches)
      branchDtos.push(await this.toBranch(branch, project.team));
    return {
      ...toSummary(project),
      deployKey: project.deployPublicKey,
      webhookUrl: this.webhookUrl(project.id),
      branches: branchDtos,
    };
  }

  async create(
    teamId: string,
    input: NewProjectDto,
  ): Promise<CreatedProjectDto> {
    const server = await this.dataSource.manager.findOneBy(Server, {
      id: input.serverId,
      teamId,
    });
    if (!server) throw new NotFoundException('Server not found in this team');
    const slug = projectSlug(input.name);
    if (await this.projects.existsBy({ teamId, slug }))
      throw new ConflictException(
        'This team already has a project with that name',
      );

    const deployKey = await this.ssh.generateKeyPair();
    const webhookSecret = randomBytes(32).toString('hex');
    const project = await this.projects.save(
      this.projects.create({
        teamId,
        name: input.name.trim(),
        slug,
        gitUrl: input.gitUrl,
        odooVersion: input.odooVersion,
        serverId: server.id,
        deployPublicKey: deployKey.publicKey,
        deployPrivateKey: this.secrets.encrypt(deployKey.privateKey),
        webhookSecret: this.secrets.encrypt(webhookSecret),
      }),
    );
    return {
      ...toSummary(project),
      deployKey: project.deployPublicKey,
      webhookUrl: this.webhookUrl(project.id),
      branches: [],
      webhookSecret,
    };
  }

  /** Queues a build of a branch, creating the branch and its instance when new. */
  async queueBuild(
    teamId: string,
    projectId: string,
    branchName: string,
    trigger: 'push' | 'manual',
    userId: string | null,
    commit: string | null = null,
    commitMessage: string | null = null,
  ): Promise<BuildDto> {
    if (!isBranchName(branchName))
      throw new NotFoundException('Not a valid branch name');
    const { build, run } = await this.dataSource.transaction(
      async (manager) => {
        const project = await manager.findOne(Project, {
          where: { id: projectId, teamId },
          relations: { team: true },
        });
        if (!project) throw new NotFoundException('Project not found');
        if (!project.team.baseDomain)
          throw new ConflictException(
            "Set the team's base domain in its settings before the first build",
          );

        await manager
          .createQueryBuilder()
          .insert()
          .into(Branch)
          .values({ projectId, name: branchName })
          .orIgnore()
          .execute();
        const branch = await manager.findOneByOrFail(Branch, {
          projectId,
          name: branchName,
        });
        let instance = await manager.findOneBy(Instance, {
          branchId: branch.id,
        });
        if (!instance)
          instance = await this.newInstance(manager, project, branch);
        else if (instance.status === 'removing')
          throw new ConflictException(
            "This branch's instance is being removed",
          );

        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_deploy',
            status: 'queued',
            createdBy: userId,
          }),
        );
        const build = await manager.save(
          manager.create(Build, {
            branchId: branch.id,
            runId: run.id,
            commit,
            commitMessage,
            trigger,
            createdBy: userId,
          }),
        );
        return { build, run };
      },
    );

    const job: InstanceDeployJob = { buildId: build.id, runId: run.id };
    await this.enqueue(INSTANCE_DEPLOY, job, run.id);
    return toBuild(build, branchName, run);
  }

  async setStage(
    teamId: string,
    projectId: string,
    branchName: string,
    stage: Stage,
    role: Role,
  ): Promise<BranchDto> {
    const project = await this.find(teamId, projectId, { team: true });
    const branch = await this.dataSource.manager.findOneBy(Branch, {
      projectId,
      name: branchName,
    });
    if (!branch) throw new NotFoundException('Branch not found');
    if (
      (stage === 'production' || branch.stage === 'production') &&
      role !== 'owner'
    )
      throw new ForbiddenException('Only owners choose the production branch');
    if (branch.stage !== stage) {
      branch.stage = stage;
      try {
        await this.dataSource.manager.save(branch);
      } catch (error) {
        // UQ_branches_one_production (23505): another branch is production.
        if (
          (error as { driverError?: { code?: string } }).driverError?.code ===
          '23505'
        )
          throw new ConflictException(
            'This project already has a production branch',
          );
        throw error;
      }
    }
    return this.toBranch(branch, project.team);
  }

  async listBuilds(
    teamId: string,
    projectId: string,
    branch?: string,
  ): Promise<BuildDto[]> {
    await this.find(teamId, projectId);
    const rows = await this.builds.find({
      where: { branch: { projectId, ...(branch ? { name: branch } : {}) } },
      relations: { branch: true, run: true },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return rows.map((b) => toBuild(b, b.branch.name, b.run));
  }

  // ponytail: loads the whole log and slices it; fine while logs are a few MB.
  async getBuild(
    teamId: string,
    projectId: string,
    buildId: string,
    logOffset = 0,
  ): Promise<BuildLogDto> {
    await this.find(teamId, projectId);
    const build = await this.builds.findOne({
      where: { id: buildId, branch: { projectId } },
      relations: { branch: true, run: true },
    });
    if (!build) throw new NotFoundException('Build not found');
    return {
      ...toBuild(build, build.branch.name, build.run),
      log: build.run.log.slice(logOffset),
      logLength: build.run.log.length,
    };
  }

  /** Removes a branch: right away without an instance, or through instance.remove. */
  /**
   * `actor` is null for a webhook: a push deleting the production branch
   * never removes its instance. By hand, only owners remove production.
   */
  async removeBranch(
    teamId: string,
    projectId: string,
    branchName: string,
    actor: { userId: string; role: Role } | null,
  ): Promise<RemovalDto> {
    const userId = actor?.userId ?? null;
    const removal = await this.dataSource.transaction(async (manager) => {
      await this.find(teamId, projectId, {}, manager);
      const branch = await manager.findOneBy(Branch, {
        projectId,
        name: branchName,
      });
      if (!branch) throw new NotFoundException('Branch not found');
      if (branch.stage === 'production') {
        if (!actor) return 'kept' as const;
        if (actor.role !== 'owner')
          throw new ForbiddenException(
            'Only owners remove the production branch',
          );
      }
      const instance = await manager.findOne(Instance, {
        where: { branchId: branch.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!instance) {
        await manager.delete(Branch, branch.id);
        return null;
      }
      if (instance.status === 'removing')
        throw new ConflictException('This instance is already being removed');
      instance.status = 'removing';
      await manager.save(instance);
      const run = await manager.save(
        manager.create(Run, {
          serverId: instance.serverId,
          playbook: 'instance_remove',
          status: 'queued',
          createdBy: userId,
        }),
      );
      return { instanceId: instance.id, runId: run.id };
    });
    if (!removal || removal === 'kept') return {};
    const job: InstanceRemoveJob = removal;
    await this.enqueue(INSTANCE_REMOVE, job, removal.runId);
    return { runId: removal.runId };
  }

  async remove(teamId: string, projectId: string, role: Role): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await this.find(teamId, projectId, {}, manager);
      if (
        role !== 'owner' &&
        (await manager.existsBy(Branch, { projectId, stage: 'production' }))
      )
        throw new ForbiddenException(
          'Only owners delete a project with a production branch',
        );
      const instances = await manager.count(Instance, {
        where: { branch: { projectId } },
      });
      if (instances)
        throw new ConflictException(
          "Remove the project's branches with instances first",
        );
      await manager.delete(Project, projectId);
    });
  }

  /** Verifies a push webhook, then builds or removes the branch it names. */
  async handleWebhook(
    projectId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
    body: unknown,
  ): Promise<void> {
    const project = UUID.test(projectId)
      ? await this.projects.findOneBy({ id: projectId })
      : null;
    const verified =
      project !== null &&
      rawBody !== undefined &&
      verifyWebhook(
        headers,
        rawBody,
        this.secrets.decrypt(project.webhookSecret),
      );
    if (!project || !verified)
      throw new UnauthorizedException('The webhook signature is not valid');

    const event = readWebhook(headers, body);
    if (event.kind === 'ignore' || !isBranchName(event.branch)) return;
    if (event.kind === 'push') {
      await this.queueBuild(
        project.teamId,
        project.id,
        event.branch,
        'push',
        null,
        event.commit,
        event.message,
      );
      return;
    }
    await this.removeBranch(
      project.teamId,
      project.id,
      event.branch,
      null,
    ).catch((error: unknown) => {
      if (!(error instanceof NotFoundException)) throw error; // never built here: nothing to remove
    });
  }

  private async newInstance(
    manager: EntityManager,
    project: Project,
    branch: Branch,
  ): Promise<Instance> {
    // Serialises port choices per server, so two new instances never share a port.
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `ports:${project.serverId}`,
    ]);
    const rows: { http_port: number }[] = await manager.query(
      'SELECT http_port FROM instances WHERE server_id = $1',
      [project.serverId],
    );
    const used = new Set(rows.map((row) => row.http_port));
    let port = FIRST_PORT;
    while (used.has(port)) port += 2;
    if (port > LAST_PORT)
      throw new ConflictException(
        'This server has no free ports left for instances',
      );

    let id = newInstanceId();
    while (await manager.existsBy(Instance, { id })) id = newInstanceId();
    return manager.save(
      manager.create(Instance, {
        id,
        branchId: branch.id,
        serverId: project.serverId,
        httpPort: port,
        geventPort: port + 1,
        hostname: instanceHostname(
          branch.name,
          project.slug,
          project.team.baseDomain as string,
        ),
        status: 'deploying',
      }),
    );
  }

  private async enqueue(
    name: string,
    data: InstanceDeployJob | InstanceRemoveJob,
    runId: string,
  ) {
    try {
      await this.queue.add(name, data, {
        jobId: runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever: record why it failed instead.
      await this.dataSource.manager.update(Run, runId, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }

  private async find(
    teamId: string,
    projectId: string,
    relations: { team?: boolean } = {},
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Project> {
    const project = UUID.test(projectId)
      ? await manager.findOne(Project, {
          where: { id: projectId, teamId },
          relations,
        })
      : null;
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  private webhookUrl(projectId: string) {
    return `${this.publicUrl}/api/webhooks/git/${projectId}`;
  }

  private async toBranch(branch: Branch, team: Team): Promise<BranchDto> {
    const instance = await this.dataSource.manager.findOneBy(Instance, {
      branchId: branch.id,
    });
    const latest = await this.builds.findOne({
      where: { branchId: branch.id },
      relations: { run: true },
      order: { createdAt: 'DESC' },
    });
    return {
      name: branch.name,
      stage: branch.stage,
      instance: instance && this.toInstance(instance, team),
      latestBuild: latest && toBuild(latest, branch.name, latest.run),
    };
  }

  private toInstance(instance: Instance, team: Team): InstanceDto {
    return {
      id: instance.id,
      hostname: instance.hostname,
      url: `${team.tls === 'letsencrypt' ? 'https' : 'http'}://${instance.hostname}`,
      status: instance.status,
      serverId: instance.serverId,
    };
  }
}
