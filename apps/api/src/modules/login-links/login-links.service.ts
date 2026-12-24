import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ClusterError } from '../../engine/cluster/cluster-client.js';
import { InstancePods, NoPod } from '../../engine/cluster/instance-pods.js';
import { serverTarget } from '../../engine/ssh/server-target.js';
import { type ExecResult, SshExec } from '../../engine/ssh/ssh-exec.js';
import { ActivityService } from '../activity/activity.service.js';
import { conflict } from '../instances/conflict.js';
import { Instance } from '../instances/entities.js';
import { databaseOf } from '../instances/rules.js';
import { refuseWhileStopped } from '../instances/stopped.js';
import { instanceLink, instanceUrl } from '../instances/views.js';
import { SecretBox } from '../secrets/secret-box.js';
import { noLoginLinks } from '../servers/not-a-cluster.js';
import type { User } from '../users/user.entity.js';
import type { LoginLinkDto, OdooUsersDto } from './dto.js';
import { LoginKeys } from './login-keys.js';
import {
  odooUsersCommand,
  parseOdooUsers,
  podUsersCommand,
} from './odoo-users.js';
import { loginRefusal, odooDown } from './rules.js';
import { MAX_TOKEN, newClaims } from './token.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;
/** The user list is read when the dialog opens: a server that takes longer is too slow for it. */
const READ_TIMEOUT_MS = 15_000;
/** ssh's own exit code: it could not connect, or the connection broke. */
const SSH_FAILED = 255;
/** Control characters (C0, DEL, C1): a login in Activity's one line shows them as spaces. */
const CONTROL = /\p{Cc}/gu;

/**
 * Login links (decision 0012, M22): an instance's active Odoo users, read
 * from its database over SSH or in its pod, and a signed one-time link that
 * logs a person in to Odoo as one of them, recorded in Activity.
 */
@Injectable()
export class LoginLinksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshExec,
    private readonly pods: InstancePods,
    private readonly keys: LoginKeys,
    private readonly activity: ActivityService,
  ) {}

  /** The users, read now. While stopped too on a server: Postgres still runs. In the cluster no pod does. */
  async users(teamId: string, instanceId: string): Promise<OdooUsersDto> {
    const instance = await this.find(teamId, instanceId);
    if (instance.status === 'removing')
      throw conflict('removing', 'This instance is being removed');
    if (!instance.currentUpdateId)
      throw conflict(
        'no_database',
        'This instance has no database yet: its users can be listed once an update created it',
      );
    if (instance.server.kind === 'cluster') refuseWhileStopped(instance);
    return this.read(instance);
  }

  /**
   * A link for `login`, checked against the database's active users now,
   * whatever the dashboard listed. The URL goes only into the answer: not
   * into Activity, a log or an error.
   */
  async link(
    teamId: string,
    instanceId: string,
    login: string,
    actor: Pick<User, 'id' | 'name'>,
  ): Promise<LoginLinkDto> {
    const instance = await this.find(teamId, instanceId);
    const refusal = loginRefusal(
      instance,
      await odooDown(this.dataSource.manager, instance),
    );
    if (refusal) throw conflict(refusal.code, refusal.message);
    const { users } = await this.read(instance);
    if (!users.some((user) => user.login === login))
      throw new BadRequestException(
        'This instance has no active user with that login',
      );

    const claims = newClaims(instance.id, databaseOf(instance), login);
    const token = await this.keys.token(claims);
    if (token.length > MAX_TOKEN)
      throw new BadRequestException('This login is too long for a login link');
    const [main] = (await this.dataSource.query(
      'SELECT certificate FROM instance_domains WHERE instance_id = $1 AND main',
      [instance.id],
    )) as { certificate: 'none' | 'issued' | 'failed' }[];
    const url = `${instanceUrl(instance.hostname, instance.server.kind, instance.team.tls, main?.certificate)}/zillsh/login?token=${token}`;

    await this.activity.record({
      teamId,
      kind: 'instance.logged_in',
      message: `${actor.name} logged in to ${instance.name} as ${login.replace(CONTROL, ' ')}`,
      link: instanceLink(teamId, instance.id),
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: actor.id,
    });
    return { url, expiresAt: new Date(claims.expiresAt * 1000) };
  }

  /** The team's instance, with its server and team. 404 for another team's. */
  private async find(teamId: string, instanceId: string) {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          relations: { server: true, team: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const off = noLoginLinks(instance.server);
    if (off) throw new ConflictException(off);
    return instance;
  }

  private async read(instance: Instance): Promise<OdooUsersDto> {
    const result =
      instance.server.kind === 'cluster'
        ? await this.askPod(instance)
        : await this.askServer(instance);
    const parsed = result.exitCode === 0 ? parseOdooUsers(result.stdout) : null;
    if (!parsed)
      throw new ServiceUnavailableException(
        "Could not read the users from the instance's database",
      );
    return parsed;
  }

  private async askServer(instance: Instance): Promise<ExecResult> {
    // A server whose host key nobody confirmed yet can't be reached safely.
    if (!instance.server.hostKey)
      throw new ConflictException(
        "This instance's server has no trusted host key yet",
      );
    const result = await this.ssh.run(
      serverTarget(instance.server, this.secrets),
      odooUsersCommand(instance.id),
      { timeoutMs: READ_TIMEOUT_MS },
    );
    if (result.exitCode === null)
      throw new ServiceUnavailableException(
        'The server did not answer within 15 seconds',
      );
    if (result.exitCode === SSH_FAILED)
      throw new ServiceUnavailableException('Could not reach the server');
    return result;
  }

  private async askPod(instance: Instance): Promise<ExecResult> {
    const result = await this.pods
      .run(instance, podUsersCommand, { timeoutMs: READ_TIMEOUT_MS })
      .catch((error: unknown) => {
        // Odoo is between two pods, as while an update runs.
        if (error instanceof NoPod) throw conflict('busy', error.message);
        if (error instanceof ClusterError)
          throw new ServiceUnavailableException(
            `Could not read the users from the cluster: ${error.message}`,
          );
        throw error;
      });
    if (result.exitCode === null)
      throw new ServiceUnavailableException(
        'The cluster did not answer within 15 seconds',
      );
    return result;
  }
}
