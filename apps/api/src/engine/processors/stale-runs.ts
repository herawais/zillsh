import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

const INTERRUPTED = 'Interrupted: Zillsh restarted during this run\n';

/**
 * When the engine starts, runs a previous process left `running` can never
 * finish: mark them failed. A server whose bootstrap was interrupted is
 * `failed`; one whose instance run was interrupted stays as it is, since its
 * other instances still run and its metrics are still read (T-071: marking it
 * failed stopped the readings, so every instance on it showed "–" memory).
 * An instance an interrupted update was creating is `failed`; one it was
 * updating is `running` again.
 * An instance whose removal was interrupted is `failed`, so it can be removed
 * again. Queued runs are left alone, because their jobs survive in Redis and
 * will run. Then no update whose run ended keeps a creation's admin password,
 * and no settings version whose run ended stays pending.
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
      const [rows]: [
        { id: string; server_id: string; playbook: string }[],
        number,
      ] = await manager.query(
        `UPDATE runs SET status = 'failed', finished_at = now(), log = log || $1
           WHERE status = 'running' RETURNING id, server_id, playbook`,
        [INTERRUPTED],
      );
      if (rows.length) {
        await manager.query(
          `UPDATE servers SET status = 'failed' WHERE id = ANY($1)`,
          [
            rows
              .filter((row) => row.playbook === 'server_bootstrap')
              .map((row) => row.server_id),
          ],
        );
        await manager.query(
          `UPDATE instances i
           SET status = CASE WHEN i.current_update_id IS NULL THEN 'failed' ELSE 'running' END
           FROM updates u
           WHERE u.run_id = ANY($1) AND u.instance_id = i.id
             AND i.status IN ('creating', 'updating')`,
          [rows.map((row) => row.id)],
        );
        await manager.query(
          `UPDATE instances SET status = 'failed'
           WHERE status = 'removing' AND removal_run_id = ANY($1)`,
          [rows.map((row) => row.id)],
        );
        this.logger.warn(`Marked ${rows.length} interrupted run(s) as failed`);
      }
      // Interrupted here, or ended by a process that died before clearing it.
      await manager.query(
        `UPDATE updates u SET admin_password = NULL FROM runs r
         WHERE r.id = u.run_id AND u.admin_password IS NOT NULL
           AND r.status IN ('success', 'failed')`,
      );
      // The same for a settings version: its run's outcome is its own.
      await manager.query(
        `UPDATE settings_versions v
         SET status = CASE WHEN r.status = 'success' THEN 'applied' ELSE 'failed' END,
             error = CASE WHEN r.status = 'success' THEN NULL ELSE $1::text END
         FROM runs r
         WHERE r.id = v.run_id AND v.status = 'pending'
           AND r.status IN ('success', 'failed')`,
        [INTERRUPTED.trim()],
      );
    });
  }
}
