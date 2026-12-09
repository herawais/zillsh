import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

const INTERRUPTED = 'Interrupted: Zillsh restarted during this run\n';

/**
 * When the engine starts, runs a previous process left `running` can never
 * finish: mark them failed, with their servers, and drop the settings an
 * interrupted settings run was applying. Queued runs are left alone,
 * because their jobs survive in Redis and will run.
 */
// ponytail: assumes one engine process. With several, a starting process
// would fail runs another one is still executing; track the owner first.
@Injectable()
export class StaleRuns implements OnApplicationBootstrap {
  private readonly logger = new Logger(StaleRuns.name);

  constructor(private readonly dataSource: DataSource) {}

  onApplicationBootstrap(): Promise<void> {
    return this.sweep();
  }

  async sweep(): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const [rows]: [{ id: string; server_id: string }[], number] =
        await manager.query(
          `UPDATE runs SET status = 'failed', finished_at = now(), log = log || $1
           WHERE status = 'running' RETURNING id, server_id`,
          [INTERRUPTED],
        );
      if (!rows.length) return;
      await manager.query(
        `UPDATE servers SET status = 'failed' WHERE id = ANY($1)`,
        [rows.map((row) => row.server_id)],
      );
      // A settings change that never finished: the applied settings stay.
      await manager.query(
        `UPDATE instances SET pending_settings = NULL WHERE settings_run_id = ANY($1)`,
        [rows.map((row) => row.id)],
      );
      this.logger.warn(`Marked ${rows.length} interrupted run(s) as failed`);
    });
  }
}
