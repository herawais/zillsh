import { MigrationInterface, QueryRunner } from 'typeorm';

export class Stages1796679518353 implements MigrationInterface {
  name = 'Stages1796679518353';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_branches_one_production" ON "branches"  ("project_id") WHERE stage = 'production'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_branches_one_production"`);
  }
}
