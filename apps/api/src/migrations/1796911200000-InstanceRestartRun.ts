import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each instance's latest restart run, so "anything running on the instance"
 * sees a restart as it sees an update or a settings change (T-071).
 */
export class InstanceRestartRun1796911200000 implements MigrationInterface {
  name = 'InstanceRestartRun1796911200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "restart_run_id" uuid`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "restart_run_id"`,
    );
  }
}
