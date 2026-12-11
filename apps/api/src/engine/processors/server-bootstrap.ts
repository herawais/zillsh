import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ActivityService } from '../../modules/activity/activity.service.js';
import { AlertsService } from '../../modules/monitoring/alerts.service.js';
import { Server } from '../../modules/servers/entities.js';
import type { ServerBootstrapJob } from '../jobs.js';
import { PlaybookRuns } from './playbook-runs.js';

@Injectable()
export class ServerBootstrap {
  constructor(
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    private readonly dataSource: DataSource,
    private readonly runs: PlaybookRuns,
    private readonly alerts: AlertsService,
    private readonly activity: ActivityService,
  ) {}

  async run({ serverId, runId }: ServerBootstrapJob): Promise<void> {
    const claimed = await this.runs.claim(runId);
    if (!claimed) return;
    const server = await this.servers.findOneBy({ id: serverId });
    const outcome = server
      ? await this.runs.execute(runId, server, 'server_bootstrap', () => ({}))
      : { ok: false, unreachable: false };
    await this.runs.finish(runId, outcome);

    const status = outcome.ok
      ? 'ready'
      : outcome.unreachable
        ? 'unreachable'
        : 'failed';
    const facts =
      outcome.ok && outcome.result ? JSON.stringify(outcome.result) : null;
    // Facts change only when the playbook reported them.
    await this.dataSource.query(
      `UPDATE servers SET status = $2, facts = COALESCE($3::jsonb, facts) WHERE id = $1`,
      [serverId, status, facts],
    );
    if (!server) return; // gone: no team to tell
    await this.activity.changed(server.teamId, {
      kind: 'server',
      id: serverId,
    });
    if (!outcome.ok) await this.alerts.runFailed(runId);
    // After the server's `ready` is recorded. Never throws.
    if (outcome.ok)
      await this.alerts.succeeded({ kind: 'server_ready', serverId });
    const result = outcome.ok ? 'succeeded' : 'failed';
    // No instance: a server-level row, in every feed of the server.
    await this.activity.record({
      teamId: server.teamId,
      kind: `server.bootstrap_${result}`,
      message: `Bootstrap of server ${server.name} ${result}`,
      link: `/teams/${server.teamId}/servers/${serverId}`,
      serverId,
      actorId: claimed.actorId,
    });
  }
}
