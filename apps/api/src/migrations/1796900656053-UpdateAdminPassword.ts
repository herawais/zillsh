import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A creation's admin password, random, kept encrypted on its update only
 * until the run ends. Replaces deriving it from the update's id.
 */
export class UpdateAdminPassword1796900656053 implements MigrationInterface {
  name = 'UpdateAdminPassword1796900656053';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "updates" ADD "admin_password" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "updates" DROP COLUMN "admin_password"`,
    );
  }
}
