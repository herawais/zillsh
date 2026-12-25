import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { SshTools } from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import { repositoryName } from '../instances/git.js';
import { SecretBox } from '../secrets/secret-box.js';
import { submoduleAddress } from './address.js';
import type { SubmoduleKeyDto, SubmoduleKeyInstanceDto } from './dto.js';
import { SubmoduleKey } from './entities.js';

const settingsLink = (teamId: string) =>
  `/teams/${teamId}/settings/submodule-keys`;

/** A team's submodule keys (decision 0018). A repository's choice of them is RepositoriesService's. */
@Injectable()
export class SubmoduleKeysService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
    private readonly activity: ActivityService,
  ) {}

  async list(teamId: string): Promise<SubmoduleKeyDto[]> {
    const keys = await this.dataSource.manager.find(SubmoduleKey, {
      where: { teamId },
      order: { address: 'ASC' },
    });
    const used = await this.usedBy(this.dataSource.manager, teamId);
    return keys.map((key) => toDto(key, used.get(key.id) ?? []));
  }

  async add(
    teamId: string,
    url: string,
    userId: string,
  ): Promise<SubmoduleKeyDto> {
    const pair = await this.ssh.generateKeyPair();
    const { identifiers } = await this.dataSource.manager
      .createQueryBuilder()
      .insert()
      .into(SubmoduleKey)
      .values({
        teamId,
        url,
        address: submoduleAddress(url),
        publicKey: pair.publicKey,
        privateKey: this.secrets.encrypt(pair.privateKey),
      })
      .orIgnore()
      .execute();
    const id = identifiers[0]?.id as string | undefined;
    if (!id)
      throw new ConflictException(
        `The team already has a key for ${repositoryName(url)}`,
      );
    await this.activity.record({
      teamId,
      kind: 'submodule_key.added',
      message: `Submodule key for ${repositoryName(url)} added`,
      link: settingsLink(teamId),
      actorId: userId,
    });
    return toDto(
      await this.dataSource.manager.findOneByOrFail(SubmoduleKey, { id }),
      [],
    );
  }

  /** Deletes it, and with `confirm` from the repositories that chose it too. */
  async delete(
    teamId: string,
    id: string,
    confirm: boolean,
    userId: string,
  ): Promise<void> {
    const { key, repositories } = await this.dataSource.transaction(
      async (manager) => {
        // Against teamKeyIds: no repository chooses it from here on.
        const key = await manager.findOne(SubmoduleKey, {
          where: { id, teamId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!key) throw new NotFoundException('Submodule key not found');
        const instances = (await this.usedBy(manager, teamId)).get(id) ?? [];
        if (instances.length && !confirm)
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: `Repositories of ${instances.map(({ name }) => name).join(', ')} use this key`,
            code: 'in_use',
            instances,
          });
        const [repositories] = (await manager.query(
          `UPDATE repositories SET submodule_key_ids = array_remove(submodule_key_ids, $1::uuid)
           WHERE $1::uuid = ANY (submodule_key_ids) RETURNING id, instance_id`,
          [id],
        )) as [{ id: string; instance_id: string }[], number];
        await manager.delete(SubmoduleKey, { id });
        return { key, repositories };
      },
    );
    await this.activity.record({
      teamId,
      kind: 'submodule_key.deleted',
      message: `Submodule key for ${repositoryName(key.url)} deleted`,
      link: settingsLink(teamId),
      actorId: userId,
    });
    for (const repository of repositories)
      await this.activity.changed(teamId, {
        kind: 'repository',
        id: repository.id,
        instanceId: repository.instance_id,
      });
  }

  /** The instances with a repository that chose each key, by name. By key id. */
  private async usedBy(manager: EntityManager, teamId: string) {
    const rows = (await manager.query(
      `SELECT DISTINCT k.key_id, i.id, i.name
       FROM repositories r JOIN instances i ON i.id = r.instance_id,
            unnest(r.submodule_key_ids) AS k (key_id)
       WHERE i.team_id = $1 ORDER BY i.name`,
      [teamId],
    )) as ({ key_id: string } & SubmoduleKeyInstanceDto)[];
    const used = new Map<string, SubmoduleKeyInstanceDto[]>();
    for (const { key_id, id, name } of rows)
      used.set(key_id, [...(used.get(key_id) ?? []), { id, name }]);
    return used;
  }
}

const toDto = (
  key: SubmoduleKey,
  instances: SubmoduleKeyInstanceDto[],
): SubmoduleKeyDto => ({
  id: key.id,
  url: key.url,
  name: repositoryName(key.url),
  publicKey: key.publicKey,
  instances,
  createdAt: key.createdAt,
});
