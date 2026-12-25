import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { SshTools } from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import { SecretBox } from '../secrets/secret-box.js';
import { teamKeyIds } from '../submodule-keys/chosen-keys.js';
import type { Role } from '../teams/roles.js';
import { MANAGERS } from '../teams/roles.js';
import type {
  AttachedRepositoryDto,
  AttachRepositoryDto,
  BranchesDto,
  ChangeRepositoryDto,
  DetachedDto,
  RepositoryChangeDto,
  RepositoryDto,
  RepositoryOrderResultDto,
  UpdateDto,
} from './dto.js';
import { type Instance, Repository } from './entities.js';
import { isBranchName, isHttpsUrl, repositoryName } from './git.js';
import { listHttpBranches } from './git-http.js';
import { listSshBranches } from './git-ssh.js';
import { type BranchListing, ListingError } from './git-refs.js';
import { inOrder } from './convergence.js';
import {
  branchProblem,
  newId,
  orderProblem,
  repositoryChangeQueues,
} from './rules.js';
import { type Inserted, UpdatesService } from './updates.service.js';
import { instanceLink, toRepositoryDto } from './views.js';

const REPOSITORY_ID = /^[a-z0-9]{8}$/;

/** Postgres's unique violation, for races the checks before it lost. */
const isUniqueViolation = (error: unknown) =>
  (error as { driverError?: { code?: string } }).driverError?.code === '23505';

@Injectable()
export class RepositoriesService {
  private readonly publicUrl = loadConfig().publicUrl;
  private readonly production = loadConfig().production;

  constructor(
    private readonly dataSource: DataSource,
    private readonly updates: UpdatesService,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
    private readonly activity: ActivityService,
  ) {}

  /** In addons path order: Addons by position, the Enterprise one last. */
  async list(
    teamId: string,
    instanceId: string,
    role: Role,
  ): Promise<RepositoryDto[]> {
    const instance = await this.updates.find(teamId, instanceId);
    const repositories = await this.dataSource.manager.findBy(Repository, {
      instanceId: instance.id,
    });
    return inOrder(repositories).map((r) => this.toDto(r, role));
  }

  /** A public HTTPS repository's branches, before it is attached, for anyone who sees the instance. */
  async branchesOf(
    teamId: string,
    instanceId: string,
    url: string,
  ): Promise<BranchesDto> {
    await this.updates.find(teamId, instanceId);
    return this.listing(() => listHttpBranches(url, this.production));
  }

  /**
   * An attached repository's branches: over HTTPS, or over SSH with its
   * deploy key. Not the Enterprise one's, which is the instance's version.
   */
  async branches(
    teamId: string,
    instanceId: string,
    repositoryId: string,
  ): Promise<BranchesDto> {
    const instance = await this.updates.find(teamId, instanceId);
    const repository = await this.find(
      this.dataSource.manager,
      instance,
      repositoryId,
    );
    if (repository.kind === 'enterprise')
      throw new BadRequestException(
        `The Enterprise repository's branch is the instance's Odoo version, ${instance.odooVersion}`,
      );
    return this.listing(() =>
      isHttpsUrl(repository.url)
        ? listHttpBranches(repository.url, this.production)
        : listSshBranches(
            repository.url,
            this.secrets.decrypt(repository.deployPrivateKey), // in memory, then a 0600 file for the listing
            this.production,
          ),
    );
  }

  /** A failed listing is a 422 with one line saying what to do. */
  private async listing(list: () => Promise<BranchListing>) {
    try {
      return await list();
    } catch (error) {
      if (error instanceof ListingError)
        throw new UnprocessableEntityException(error.message);
      throw error;
    }
  }

  /** Stores it with a new deploy key and webhook secret. Queues nothing: "Deploy it" is an Update now. */
  async attach(
    teamId: string,
    instanceId: string,
    input: AttachRepositoryDto,
    userId: string,
  ): Promise<AttachedRepositoryDto> {
    const kind = input.kind ?? 'addons';
    // ssh-keygen before the transaction: it holds the instance's lock otherwise.
    const deployKey = await this.ssh.generateKeyPair();
    const webhookSecret = randomBytes(32).toString('hex');
    let attached: { repository: Repository; instance: Instance };
    try {
      attached = await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        this.updates.notRemoving(instance);
        const branch =
          input.branch ??
          (kind === 'enterprise' ? instance.odooVersion : 'main');
        this.checkBranch(kind, branch, instance);
        if (
          kind === 'enterprise' &&
          (await manager.existsBy(Repository, {
            instanceId: instance.id,
            kind: 'enterprise',
          }))
        )
          throw new ConflictException(
            'This instance already has an Enterprise repository',
          );
        const [{ last }] = (await manager.query(
          `SELECT coalesce(max(position), 0)::int AS last FROM repositories WHERE instance_id = $1`,
          [instance.id],
        )) as { last: number }[];
        let id = newId();
        while (await manager.existsBy(Repository, { id })) id = newId();
        const repository = await manager.save(
          manager.create(Repository, {
            id,
            instanceId: instance.id,
            position: kind === 'addons' ? last + 1 : null,
            kind,
            url: input.url,
            branch,
            deployPublicKey: deployKey.publicKey,
            deployPrivateKey: this.secrets.encrypt(deployKey.privateKey),
            webhookSecret: this.secrets.encrypt(webhookSecret),
            updateOnPush: input.updateOnPush ?? !instance.production,
            submoduleKeyIds: await this.choice(
              manager,
              teamId,
              input.submoduleKeyIds ?? [],
            ),
          }),
        );
        return { repository, instance };
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(
          'This instance already has an Enterprise repository',
        );
      throw error;
    }
    const { repository, instance } = attached;
    await this.activity.record({
      teamId,
      kind: 'repository.attached',
      message: `${repositoryName(repository.url)} attached to ${instance.name}`,
      link: `${instanceLink(teamId, instance.id)}/repositories`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: userId,
    });
    await this.changedRepository(instance, repository.id);
    return {
      ...toRepositoryDto(
        repository,
        this.webhookUrl(repository.id),
        webhookSecret,
      ),
      webhookSecret,
    };
  }

  /**
   * The branch (not the Enterprise one's), Update on push and the submodule
   * keys. A new branch queues an update once the repository was deployed;
   * before, it queues nothing, as attaching doesn't. Nor do the others.
   */
  async change(
    teamId: string,
    instanceId: string,
    repositoryId: string,
    input: ChangeRepositoryDto,
    actor: { userId: string; role: Role },
  ): Promise<RepositoryChangeDto> {
    const { repository, instance, inserted } =
      await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        this.updates.notRemoving(instance);
        const repository = await this.find(manager, instance, repositoryId);
        let inserted: Inserted | null = null;
        if (input.branch !== undefined && input.branch !== repository.branch) {
          this.checkBranch(repository.kind, input.branch, instance);
          repository.branch = input.branch;
          // The next update brings it to the new branch's head.
          repository.target = null;
          if (
            repositoryChangeQueues(
              repository,
              await this.updates.follows(manager, instance),
            )
          )
            inserted = await this.updates.insert(manager, instance, {
              trigger: 'repository',
              upgrade: 'none',
              database: 'keep',
              userId: actor.userId,
            });
        }
        if (input.updateOnPush !== undefined)
          repository.updateOnPush = input.updateOnPush;
        if (input.submoduleKeyIds !== undefined)
          repository.submoduleKeyIds = await this.choice(
            manager,
            teamId,
            input.submoduleKeyIds,
          );
        await manager.save(repository);
        return { repository, instance, inserted };
      });
    const update =
      inserted &&
      (await this.updates.announce(
        inserted,
        `${repositoryName(repository.url)} now on ${repository.branch}`,
      ));
    await this.changedRepository(instance, repository.id);
    return { repository: this.toDto(repository, actor.role), update };
  }

  /** Every Addons repository, in a new order. A changed order queues an update. */
  async reorder(
    teamId: string,
    instanceId: string,
    ids: string[],
    actor: { userId: string; role: Role },
  ): Promise<RepositoryOrderResultDto> {
    const { repositories, instance, inserted } =
      await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        this.updates.notRemoving(instance);
        const all = inOrder(
          await manager.findBy(Repository, { instanceId: instance.id }),
        );
        const addons = all.filter((r) => r.kind === 'addons');
        const problem = orderProblem(
          addons.map((r) => r.id),
          ids,
        );
        if (problem) throw new BadRequestException(problem);
        if (ids.every((id, i) => addons[i].id === id))
          return { repositories: all, instance, inserted: null };
        // One statement; the unique position is checked at commit.
        await manager.query(
          `UPDATE repositories r SET position = o.position
           FROM unnest($2::varchar[]) WITH ORDINALITY AS o (id, position)
           WHERE r.id = o.id AND r.instance_id = $1`,
          [instance.id, ids],
        );
        const inserted = (await this.updates.follows(manager, instance))
          ? await this.updates.insert(manager, instance, {
              trigger: 'repository',
              upgrade: 'none',
              database: 'keep',
              userId: actor.userId,
            })
          : null;
        return {
          repositories: inOrder(
            await manager.findBy(Repository, { instanceId: instance.id }),
          ),
          instance,
          inserted,
        };
      });
    const update =
      inserted &&
      (await this.updates.announce(inserted, 'repositories reordered'));
    if (inserted)
      for (const r of repositories)
        await this.changedRepository(instance, r.id);
    return {
      repositories: repositories.map((r) => this.toDto(r, actor.role)),
      update,
    };
  }

  /**
   * Detaches it. An update deletes it from the server, unless it was never
   * deployed there. Its modules stay installed in the database.
   */
  async detach(
    teamId: string,
    instanceId: string,
    repositoryId: string,
    userId: string,
  ): Promise<DetachedDto> {
    const { repository, instance, inserted } =
      await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        this.updates.notRemoving(instance);
        const repository = await this.find(manager, instance, repositoryId);
        await manager.delete(Repository, repository.id);
        // Close the gap, so the Addons repositories stay 1, 2, …
        await manager.query(
          `UPDATE repositories r SET position = o.n
           FROM (SELECT id, row_number() OVER (ORDER BY position) AS n
                 FROM repositories WHERE instance_id = $1 AND kind = 'addons') o
           WHERE r.id = o.id`,
          [instance.id],
        );
        const inserted = repositoryChangeQueues(
          repository,
          await this.updates.follows(manager, instance),
        )
          ? await this.updates.insert(manager, instance, {
              trigger: 'repository',
              upgrade: 'none',
              database: 'keep',
              userId,
            })
          : null;
        return { repository, instance, inserted };
      });
    let update: UpdateDto | null = null;
    const name = repositoryName(repository.url);
    if (inserted)
      update = await this.updates.announce(inserted, `${name} detached`);
    await this.activity.record({
      teamId,
      kind: 'repository.detached',
      message: `${name} detached from ${instance.name}`,
      link: `${instanceLink(teamId, instance.id)}/repositories`,
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: userId,
    });
    await this.changedRepository(instance, repository.id);
    return { update };
  }

  private async find(
    manager: EntityManager,
    instance: Instance,
    repositoryId: string,
  ): Promise<Repository> {
    const repository = REPOSITORY_ID.test(repositoryId)
      ? await manager.findOneBy(Repository, {
          id: repositoryId,
          instanceId: instance.id,
        })
      : null;
    if (!repository) throw new NotFoundException('Repository not found');
    return repository;
  }

  /** The submodule keys it is to use, each one of the team's. */
  private async choice(manager: EntityManager, teamId: string, ids: string[]) {
    const known = await teamKeyIds(manager, teamId, ids);
    if (known.length < new Set(ids).size)
      throw new NotFoundException('Submodule key not found');
    return known;
  }

  private checkBranch(
    kind: Repository['kind'],
    branch: string,
    instance: Instance,
  ) {
    if (!isBranchName(branch))
      throw new BadRequestException('branch must be a valid git branch name');
    const problem = branchProblem(kind, branch, instance.odooVersion);
    if (problem) throw new BadRequestException(problem);
  }

  private toDto(repository: Repository, role: Role): RepositoryDto {
    return toRepositoryDto(
      repository,
      this.webhookUrl(repository.id),
      MANAGERS.includes(role)
        ? this.secrets.decrypt(repository.webhookSecret)
        : null,
    );
  }

  private webhookUrl(repositoryId: string) {
    return `${this.publicUrl}/api/webhooks/repositories/${repositoryId}`;
  }

  private changedRepository(instance: Instance, id: string) {
    return this.activity.changed(instance.teamId, {
      kind: 'repository',
      id,
      instanceId: instance.id,
    });
  }
}
