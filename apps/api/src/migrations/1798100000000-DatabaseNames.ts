import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * T-137 (decision 0017, point 18): a restore or a copy in the cluster gives an
 * instance a database of a new name. Null: `zill_<id>`, as always on a server,
 * so existing rows change in nothing.
 */
export class DatabaseNames1798100000000 implements MigrationInterface {
  name = 'DatabaseNames1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" ADD "database_name" character varying(63)`,
    );
  }

  /** Fails while an instance uses such a database: Zillsh would look for another. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "CHK_no_database_name" CHECK (database_name IS NULL)`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP COLUMN "database_name"`,
    );
  }
}
