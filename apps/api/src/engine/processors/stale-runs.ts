import {
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ClusterInstances } from '../cluster/cluster-instances.js';

const INTERRUPTED = 'Interrupted: Zillsh restarted during this run\n';

/**
 * When the engine starts, runs a previous process left `running` can never
 * finish: mark them failed. A server whose bootstrap, or creation at its
 * provider (M23), or the cluster whose check was interrupted, is `failed`; one whose instance run was
 * interrupted stays as it is, since its other instances still run and its
 * metrics are still read (T-071: marking it
 * failed stopped the readings, so every instance on it showed "–" memory).
 * An instance an interrupted update was creating is `failed`; one it was
 * updating is `running` again.
 * One being restored is `failed`, or in the cluster `running` again; a backup
 * is `failed` (T-137).
 * An instance whose removal was interrupted is `failed`, so it can be removed
 * again. Either has no login links until a deploy or restart succeeds (M22):
 * odoo.conf may have changed without Odoo answering. Queued runs are left
 * alone, because their jobs survive in Redis and will run. Then no update
 * whose run ended keeps a creation's admin password, no settings version
 * whose run ended stays pending, and no server folder storage whose run
 * ended stays setting up or removing (T-093). What a run of an instance in
 * the cluster left there is then deleted, in the background (T-133).
 */
// ponytail: assumes one engine process. With several, a starting process
// would fail runs another one is still executing; track the owner first.
@Injectable()
export class StaleRuns implements OnApplicationBootstrap {
  private readonly logger = new Logger(StaleRuns.name);

  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly clusters?: ClusterInstances,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const interrupted = await this.sweep();
    if (interrupted.length) void this.clusters?.recover(interrupted);
  }

  /** The runs it found interrupted. */
  async sweep(): Promise<string[]> {
    let interrupted: string[] = [];
    await this.dataSource.transaction(async (manager) => {
      const [rows]: [
        { id: string; server_id: string; playbook: string }[],
        number,
      ] = await manager.query(
        `UPDATE runs SET status = 'failed', finished_at = now(), log = log || $1
           WHERE status = 'running' RETURNING id, server_id, playbook`,
        [INTERRUPTED],
      );
      interrupted = rows.map((row) => row.id);
      if (rows.length) {
        await manager.query(
          `UPDATE servers SET status = 'failed' WHERE id = ANY($1)`,
          [
            rows
              .filter((row) =>
                ['server_bootstrap', 'server_create', 'cluster_check'].includes(
                  row.playbook,
                ),
              )
              .map((row) => row.server_id),
          ],
        );
        await manager.query(
          `UPDATE instances i
           SET status = CASE WHEN i.current_update_id IS NULL THEN 'failed' ELSE 'running' END,
             login_ready = false
           FROM updates u
           WHERE u.run_id = ANY($1) AND u.instance_id = i.id
             AND i.status IN ('creating', 'updating')`,
          [rows.map((row) => row.id)],
        );
        // A restore on a server may have left the database half replaced. In the
        // cluster the instance has one whole set of data (T-137).
        await manager.query(
          `UPDATE instances i
           SET status = CASE WHEN s.kind = 'cluster' THEN 'running' ELSE 'failed' END
           FROM restores t, servers s
           WHERE t.run_id = ANY($1) AND t.instance_id = i.id AND s.id = i.server_id
             AND i.status = 'updating'`,
          [rows.map((row) => row.id)],
        );
        await manager.query(
          `UPDATE instances SET status = 'failed', login_ready = false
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
      // A backup is as good as its run, and only a run that succeeded has its
      // sizes. Left `running`, it would hold up the schedule for good.
      await manager.query(
        `UPDATE backups b
         SET status = r.status, database_bytes = (r.result->>'database_bytes')::bigint,
           filestore_bytes = (r.result->>'filestore_bytes')::bigint
         FROM runs r
         WHERE r.id = b.run_id AND b.status IN ('queued', 'running')
           AND r.status IN ('success', 'failed')`,
      );
      // A server folder storage whose backup_folder run ended without it: set it up or remove it again.
      await manager.query(
        `UPDATE backup_storages s SET status = 'failed' FROM runs r
         WHERE r.id = s.run_id AND s.status IN ('setting_up', 'removing')
           AND r.status IN ('success', 'failed')`,
      );
    });
    return interrupted;
  }
}
