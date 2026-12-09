import { MigrationInterface, QueryRunner } from 'typeorm';

export class InstanceSettings1796848946543 implements MigrationInterface {
  name = 'InstanceSettings1796848946543';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "odoo_options" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "python_packages" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "pending_settings" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "settings_run_id" uuid`,
    );
    await queryRunner.query(`ALTER TABLE "instances" ADD "requirements" text`);
    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "FK_41ba10c3b479c9131ca615eb0ae" FOREIGN KEY ("settings_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" DROP CONSTRAINT "FK_41ba10c3b479c9131ca615eb0ae"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "requirements"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "settings_run_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "pending_settings"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "python_packages"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "odoo_options"`,
    );
  }
}
