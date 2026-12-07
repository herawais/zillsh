import { MigrationInterface, QueryRunner } from 'typeorm';

export class Metrics1796681734887 implements MigrationInterface {
  name = 'Metrics1796681734887';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "metrics" ("id" BIGSERIAL NOT NULL, "server_id" uuid NOT NULL, "instance_id" character varying(8), "at" TIMESTAMP WITH TIME ZONE NOT NULL, "load1" real, "memory_used" bigint, "memory_total" bigint, "disk_used" bigint, "disk_total" bigint, "cpu_seconds" double precision, CONSTRAINT "PK_5283cad666a83376e28a715bf0e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_db573f49b2259833e5ef1318e5" ON "metrics"  ("server_id", "instance_id", "at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "metrics" ADD CONSTRAINT "FK_e290370c49bcf6b7824788c0933" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "metrics" DROP CONSTRAINT "FK_e290370c49bcf6b7824788c0933"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_db573f49b2259833e5ef1318e5"`,
    );
    await queryRunner.query(`DROP TABLE "metrics"`);
  }
}
