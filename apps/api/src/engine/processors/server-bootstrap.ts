import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import { Server, type ServerStatus } from '../../modules/servers/entities.js';
import { AnsibleRunner } from '../ansible/ansible-runner.js';
import type { ServerBootstrapJob } from '../jobs.js';
import { RunLog } from './run-log.js';

/** ansible-playbook's exit code when a host is unreachable, a wrong host key included. */
const EXIT_UNREACHABLE = 4;

@Injectable()
export class ServerBootstrap {
  private readonly logger = new Logger(ServerBootstrap.name);

  constructor(
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    private readonly dataSource: DataSource,
    private readonly runner: AnsibleRunner,
    private readonly secrets: SecretBox,
    private readonly alerts: AlertsService,
  ) {}

  async run({ serverId, runId }: ServerBootstrapJob): Promise<void> {
    // Claim the run: only a queued run starts, and only once.
    const claimed: [unknown[], number] = await this.dataSource.query(
      `UPDATE runs SET status = 'running', started_at = now()
       WHERE id = $1 AND server_id = $2 AND status = 'queued' RETURNING id`,
      [runId, serverId],
    );
    if (!claimed[1]) return;

    const log = new RunLog((text) =>
      this.dataSource
        .query('UPDATE runs SET log = log || $2 WHERE id = $1', [runId, text])
        .then(() => undefined),
    );
    let outcome: {
      run: 'success' | 'failed';
      server: ServerStatus;
      result?: Record<string, unknown>;
    };
    try {
      const server = await this.servers.findOneByOrFail({ id: serverId });
      if (!server.hostKey)
        throw new Error("the server's host key is not trusted yet");
      const result = await this.runner.run({
        target: {
          host: server.host,
          port: server.port,
          user: server.sshUser,
          privateKey: this.secrets.decrypt(server.privateKey), // in memory only
          hostKey: server.hostKey,
        },
        playbook: 'server_bootstrap',
        onLine: (line) => log.add(line),
      });
      outcome = result.ok
        ? { run: 'success', server: 'ready', result: result.result }
        : {
            run: 'failed',
            server:
              result.exitCode === EXIT_UNREACHABLE ? 'unreachable' : 'failed',
          };
    } catch (error) {
      // Messages from here never contain the key: it is only passed to the runner.
      this.logger.error(
        `Bootstrap of server ${serverId} failed: ${(error as Error).message}`,
      );
      log.add(`Zill could not run the playbook: ${(error as Error).message}`);
      outcome = { run: 'failed', server: 'failed' };
    }
    await log.close();

    const result = outcome.result ? JSON.stringify(outcome.result) : null;
    await this.dataSource.query(
      `UPDATE runs SET status = $2, result = $3::jsonb, finished_at = now() WHERE id = $1`,
      [runId, outcome.run, result],
    );
    // Facts change only when the playbook reported them.
    await this.dataSource.query(
      `UPDATE servers SET status = $2, facts = COALESCE($3::jsonb, facts) WHERE id = $1`,
      [serverId, outcome.server, result],
    );
    if (outcome.run === 'failed') await this.alerts.runFailed(runId);
  }
}
