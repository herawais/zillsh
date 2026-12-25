import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * T-147 (decision 0018): a team's submodule keys, one per repository address,
 * the private part encrypted, and which of them each attached repository
 * chose: none, for those there are.
 */
export class SubmoduleKeys1798188898981 implements MigrationInterface {
  name = 'SubmoduleKeys1798188898981';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "submodule_keys" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "url" character varying(300) NOT NULL, "address" character varying(310) NOT NULL, "public_key" character varying NOT NULL, "private_key" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0c35d09f8004703a29c3b1e045a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_668f214b02f12f742d417c6e22" ON "submodule_keys" ("team_id", "address")`,
    );
    await queryRunner.query(
      `ALTER TABLE "submodule_keys" ADD CONSTRAINT "FK_578c6f8e7933d94af07aacf2749" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "repositories" ADD "submodule_key_ids" uuid array NOT NULL DEFAULT '{}'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "repositories" DROP COLUMN "submodule_key_ids"`,
    );
    await queryRunner.query(`DROP TABLE "submodule_keys"`);
  }
}
