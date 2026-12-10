import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each instance's latest removal run, so a removal a restart interrupts sets
 * the instance back to `failed` instead of leaving it `removing` for good.
 */
export class InstanceRemovalRun1796900656054 implements MigrationInterface {
  name = 'InstanceRemovalRun1796900656054';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "removal_run_id" uuid`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "removal_run_id"`,
    );
  }
}
