import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Target } from '../../engine/ansible/ansible-runner.js';
import { serverTarget } from '../../engine/ssh/server-target.js';
import {
  ShellSessionError,
  ShellSessions,
} from '../../engine/ssh/shell-sessions.js';
import { SshExec } from '../../engine/ssh/ssh-exec.js';
import { Instance, type Stage } from '../projects/entities.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Server } from '../servers/entities.js';
import type { Role } from '../teams/roles.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;
const MESSAGE_ID = /^[A-Za-z0-9]{8,64}$/;
const MAILPIT = 'http://127.0.0.1:8025/api/v1';

interface Located {
  target: Target;
  stage: Stage;
  tag: string;
}

type Address = { Name?: string; Address?: string };
const address = (a?: Address) =>
  a?.Name ? `${a.Name} <${a.Address ?? ''}>` : (a?.Address ?? '');

@Injectable()
export class DevtoolsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshExec,
    private readonly shells: ShellSessions,
  ) {}

  async log(
    teamId: string,
    instanceId: string,
    lines: number,
  ): Promise<{ lines: string[] }> {
    const { target } = await this.locate(teamId, instanceId);
    const n = Math.min(Math.max(Math.trunc(lines) || 200, 1), 2000);
    const result = await this.ssh.run(target, [
      'sudo',
      '-n',
      'journalctl',
      '-u',
      `zill-odoo@${instanceId}.service`,
      '-n',
      String(n),
      '--no-pager',
      '-o',
      'short-iso',
    ]);
    if (result.exitCode !== 0)
      throw new ServiceUnavailableException(
        'Could not read the log from the server',
      );
    return {
      lines: result.stdout
        .split('\n')
        .filter((line) => line && line !== '-- No entries --'),
    };
  }

  async mails(teamId: string, instanceId: string) {
    const { target, tag } = await this.mailable(teamId, instanceId);
    const data = (await this.mailpit(
      target,
      `/search?query=${encodeURIComponent(`tag:${tag}`)}&limit=100`,
    )) as {
      messages?: {
        ID: string;
        From?: Address;
        To?: Address[];
        Subject?: string;
        Created?: string;
      }[];
    };
    return (data.messages ?? []).map((m) => ({
      id: m.ID,
      from: address(m.From),
      to: (m.To ?? []).map(address),
      subject: m.Subject ?? '',
      createdAt: m.Created ?? null,
    }));
  }

  async mail(teamId: string, instanceId: string, messageId: string) {
    if (!MESSAGE_ID.test(messageId))
      throw new NotFoundException('Message not found');
    const { target, tag } = await this.mailable(teamId, instanceId);
    const m = (await this.mailpit(target, `/message/${messageId}`)) as {
      ID?: string;
      From?: Address;
      To?: Address[];
      Subject?: string;
      Date?: string;
      Text?: string;
      HTML?: string;
      Tags?: string[];
    } | null;
    // Another instance's message looks the same as one that does not exist.
    if (!m?.ID || !(m.Tags ?? []).includes(tag))
      throw new NotFoundException('Message not found');
    return {
      id: m.ID,
      from: address(m.From),
      to: (m.To ?? []).map(address),
      subject: m.Subject ?? '',
      date: m.Date ?? null,
      text: m.Text ?? '',
      html: m.HTML ?? '',
    };
  }

  async openShell(
    teamId: string,
    instanceId: string,
    owner: string,
    role: Role,
    size?: { cols?: number; rows?: number },
  ) {
    const { target, stage } = await this.locate(teamId, instanceId);
    if (role === 'developer' && stage === 'production')
      throw new ForbiddenException(
        'Developers cannot open a shell on production',
      );
    try {
      const sessionId = await this.shells.open(target, instanceId, owner, {
        cols: size?.cols ?? 120,
        rows: size?.rows ?? 32,
      });
      return { sessionId };
    } catch (error) {
      if (error instanceof ShellSessionError)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
  }

  private async mailable(teamId: string, instanceId: string) {
    const located = await this.locate(teamId, instanceId);
    if (located.stage === 'production')
      throw new NotFoundException(
        'Production sends real mail: nothing is caught',
      );
    return located;
  }

  private async mailpit(target: Target, path: string): Promise<unknown> {
    const result = await this.ssh.run(target, [
      'curl',
      '-sf',
      '--max-time',
      '10',
      `${MAILPIT}${path}`,
    ]);
    if (result.exitCode === 22) return null; // Mailpit answered 404
    if (result.exitCode !== 0)
      throw new ServiceUnavailableException(
        "Could not reach the server's mail catcher",
      );
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw new ServiceUnavailableException(
        "The mail catcher's answer could not be read",
      );
    }
  }

  /** The instance in this team, its server, and its branch's stage. */
  private async locate(teamId: string, instanceId: string): Promise<Located> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, branch: { project: { teamId } } },
          relations: { branch: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const server = await this.dataSource.manager.findOneByOrFail(Server, {
      id: instance.serverId,
    });
    // A server whose host key nobody confirmed yet cannot be reached safely: say so,
    // instead of letting serverTarget's error become a 500.
    if (!server.hostKey)
      throw new ConflictException(
        "This instance's server has no trusted host key yet",
      );
    return {
      target: serverTarget(server, this.secrets),
      stage: instance.branch.stage,
      tag: `zill_${instance.id}`,
    };
  }
}
