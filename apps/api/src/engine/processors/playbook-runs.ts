import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SecretBox } from '../../modules/secrets/secret-box.js';
import type { Server } from '../../modules/servers/entities.js';
import { AnsibleRunner } from '../ansible/ansible-runner.js';
import { RunLog } from './run-log.js';

/** ansible-playbook's exit code when a host is unreachable, a wrong host key included. */
export const EXIT_UNREACHABLE = 4;

export interface PlaybookOutcome {
  ok: boolean;
  unreachable: boolean;
  result?: Record<string, unknown>;
}

/**
 * The steps every job shares: claim a queued run, run one playbook against
 * the run's server with its output appended to the run's log, then record
 * how the run ended.
 */
@Injectable()
export class PlaybookRuns {
  private readonly logger = new Logger(PlaybookRuns.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly runner: AnsibleRunner,
    private readonly secrets: SecretBox,
  ) {}

  /** Starts a run only if it is still queued, so a job never runs twice. */
  async claim(runId: string): Promise<boolean> {
    const claimed: [unknown[], number] = await this.dataSource.query(
      `UPDATE runs SET status = 'running', started_at = now()
       WHERE id = $1 AND status = 'queued' RETURNING id`,
      [runId],
    );
    return claimed[1] > 0;
  }

  /**
   * Runs the playbook. Never throws: anything that goes wrong is written to
   * the log and reported as a failure. `prepare` may add lines to the log
   * first and returns the playbook's variables; it runs inside the same guard.
   */
  async execute(
    runId: string,
    server: Server,
    playbook: string,
    prepare: (
      log: (line: string) => void,
    ) => Promise<Record<string, unknown>> | Record<string, unknown>,
  ): Promise<PlaybookOutcome> {
    const log = new RunLog((text) =>
      this.dataSource
        .query('UPDATE runs SET log = log || $2 WHERE id = $1', [runId, text])
        .then(() => undefined),
    );
    let outcome: PlaybookOutcome;
    try {
      const vars = await prepare((line) => log.add(line));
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
        playbook,
        vars,
        onLine: (line) => log.add(line),
      });
      outcome = {
        ok: result.ok,
        unreachable: result.exitCode === EXIT_UNREACHABLE,
        result: result.result,
      };
    } catch (error) {
      // Messages from here never contain keys: they only reach the runner.
      this.logger.error(
        `${playbook} for run ${runId} failed: ${(error as Error).message}`,
      );
      log.add(`Zill could not run the playbook: ${(error as Error).message}`);
      outcome = { ok: false, unreachable: false };
    }
    await log.close();
    return outcome;
  }

  async finish(runId: string, outcome: PlaybookOutcome): Promise<void> {
    await this.dataSource.query(
      `UPDATE runs SET status = $2, result = $3::jsonb, finished_at = now() WHERE id = $1`,
      [
        runId,
        outcome.ok ? 'success' : 'failed',
        outcome.ok && outcome.result ? JSON.stringify(outcome.result) : null,
      ],
    );
  }
}
