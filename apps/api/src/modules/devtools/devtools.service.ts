import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import type { Target } from '../../engine/ansible/ansible-runner.js';
import { ClusterError } from '../../engine/cluster/cluster-client.js';
import { InstancePods, NoPod } from '../../engine/cluster/instance-pods.js';
import { MailCatcher } from '../../engine/cluster/mail-catcher.js';
import { POD_CURSOR } from '../../engine/cluster/pod-log.js';
import { serverTarget } from '../../engine/ssh/server-target.js';
import {
  ShellSessionError,
  ShellSessions,
} from '../../engine/ssh/shell-sessions.js';
import { SshExec } from '../../engine/ssh/ssh-exec.js';
import { Instance } from '../instances/entities.js';
import { allowed } from '../instances/permissions.js';
import { refuseWhileStopped } from '../instances/stopped.js';
import { SecretBox } from '../secrets/secret-box.js';
import type { Role } from '../teams/roles.js';
import {
  CURSOR,
  cutLine,
  DOWNLOAD_MAX_BYTES,
  downloadCommand,
  LINES_MAX,
  type LogRange,
  logCommand,
  logFailure,
  parseLog,
  RANGE_SECONDS,
} from './journal.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;
const MESSAGE_ID = /^[A-Za-z0-9]{8,64}$/;
const MAILPIT = 'http://127.0.0.1:8025/api/v1';

interface Located {
  instance: Instance;
  /** Its server, over SSH; null in the cluster. */
  target: Target | null;
}

type Address = { Name?: string; Address?: string };
const address = (a?: Address) =>
  a?.Name ? `${a.Name} <${a.Address ?? ''}>` : (a?.Address ?? '');

/** Kubernetes that doesn't answer, or refuses, is a 503 with its reason. */
const unavailable =
  (what: string) =>
  (error: unknown): never => {
    if (error instanceof ClusterError)
      throw new ServiceUnavailableException(`${what}: ${error.message}`);
    throw error;
  };

@Injectable()
export class DevtoolsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshExec,
    private readonly shells: ShellSessions,
    private readonly pods: InstancePods,
    private readonly catcher: MailCatcher,
  ) {}

  /**
   * A page of the instance's log, oldest line first, with the oldest line's
   * cursor for the page before it (T-089): the newest 200 lines, or with
   * `before` the 2000 before that cursor; `lines` sets either. With `grep`,
   * only matching lines, searched on the server. In the cluster, from its
   * pods, whose names are in the answer.
   */
  async log(
    teamId: string,
    instanceId: string,
    query: { lines?: number; before?: string; grep?: string },
  ): Promise<{
    lines: string[];
    cursor: string | null;
    pods?: string[];
  }> {
    const { target } = await this.locate(teamId, instanceId);
    const lines = query.lines ?? (query.before ? LINES_MAX : 200);
    const { before } = query;
    if (before !== undefined && !(target ? CURSOR : POD_CURSOR).test(before))
      throw new BadRequestException(
        "before is not a cursor of this instance's log",
      );
    if (!target)
      return this.pods
        .log(instanceId, { ...query, lines })
        .catch(unavailable('Could not read the log from the cluster'));
    const result = await this.ssh.run(
      target,
      logCommand(instanceId, { ...query, lines }),
    );
    if (result.exitCode === 0) return parseLog(result.stdout, lines);
    const failure = logFailure(result);
    if (failure === 'empty') return { lines: [], cursor: null };
    if (failure !== 'unavailable')
      throw new BadRequestException(failure.badRequest);
    throw new ServiceUnavailableException(
      'Could not read the log from the server',
    );
  }

  /**
   * Streams the log of the last hour, day or week to `out` as text, oldest
   * line first, up to 50 MB: past them it stops with a line saying so. The
   * instance is found before the headers go out, so 404 and 409 are JSON
   * answers; a server that fails later ends the file with a line saying so.
   */
  async download(
    teamId: string,
    instanceId: string,
    range: LogRange,
    out: Response,
  ): Promise<void> {
    const { target, instance } = await this.locate(teamId, instanceId);
    out.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${instance.name}-${range}.log"`,
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    let result: { exitCode: number | null; cut: boolean };
    try {
      const limit = { maxBytes: DOWNLOAD_MAX_BYTES };
      result = target
        ? await this.ssh.stream(
            target,
            downloadCommand(instanceId, range),
            out,
            limit,
          )
        : {
            exitCode: 0,
            ...(await this.pods.download(
              instanceId,
              RANGE_SECONDS[range],
              out,
              limit,
            )),
          };
    } catch {
      result = { exitCode: null, cut: false };
    }
    if (result.cut)
      out.write(cutLine(range, target ? undefined : 'with kubectl logs'));
    else if (result.exitCode !== 0)
      out.write(
        `\n-- Zillsh: the download stopped: the ${target ? 'server' : 'cluster'} stopped sending the log --\n`,
      );
    out.end();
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
    const { target, instance } = await this.locate(teamId, instanceId);
    if (!allowed(role, 'shell', instance))
      throw new ForbiddenException(
        'Developers cannot open a shell on production',
      );
    refuseWhileStopped(instance);
    try {
      const wanted = { cols: size?.cols ?? 120, rows: size?.rows ?? 32 };
      const sessionId = target
        ? await this.shells.open(target, instanceId, owner, wanted)
        : await this.shells.start(owner, wanted, (checked, on) =>
            this.pods.shell(instance, checked, on),
          );
      return { sessionId };
    } catch (error) {
      if (error instanceof ShellSessionError)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      if (error instanceof NoPod) throw new ConflictException(error.message);
      return unavailable('Could not open a shell in the cluster')(error);
    }
  }

  private async mailable(teamId: string, instanceId: string) {
    const { target, instance } = await this.locate(teamId, instanceId);
    if (instance.production)
      throw new NotFoundException(
        'Production sends real mail: nothing is caught',
      );
    return { target, tag: `zill_${instance.id}` };
  }

  /** What Mailpit's API answers, on the server or in the cluster: null for its 404. */
  private async mailpit(target: Target | null, path: string): Promise<unknown> {
    const answer = target
      ? await this.mailpitOn(target, path)
      : await this.catcher
          .get(`${MAILPIT}${path}`)
          .catch(unavailable('Could not read caught mail'));
    if (answer === null) return null;
    try {
      return JSON.parse(answer);
    } catch {
      throw new ServiceUnavailableException(
        "The mail catcher's answer could not be read",
      );
    }
  }

  private async mailpitOn(
    target: Target,
    path: string,
  ): Promise<string | null> {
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
    return result.stdout;
  }

  /** The instance in this team, with its server, and how to reach that. */
  private async locate(teamId: string, instanceId: string): Promise<Located> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          relations: { server: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const { server } = instance;
    if (server.kind === 'cluster') return { instance, target: null };
    // A server whose host key nobody confirmed yet cannot be reached safely: say so,
    // instead of letting serverTarget's error become a 500.
    if (!server.hostKey)
      throw new ConflictException(
        "This instance's server has no trusted host key yet",
      );
    return { instance, target: serverTarget(server, this.secrets) };
  }
}
