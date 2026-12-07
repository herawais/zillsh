import { MigrationInterface, QueryRunner } from 'typeorm';

export class Backups1796680653102 implements MigrationInterface {
  name = 'Backups1796680653102';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "backup_storages" ("team_id" uuid NOT NULL, "endpoint" character varying NOT NULL, "region" character varying NOT NULL, "bucket" character varying NOT NULL, "prefix" character varying NOT NULL DEFAULT '', "access_key" character varying NOT NULL, "secret_key" text NOT NULL, "keep_daily" integer NOT NULL DEFAULT '7', "keep_weekly" integer NOT NULL DEFAULT '4', "keep_monthly" integer NOT NULL DEFAULT '3', CONSTRAINT "PK_b700fc1f20da070c03bf3442096" PRIMARY KEY ("team_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "backups" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "instance_id" character varying(8), "source_instance_id" character varying(8) NOT NULL, "source_hostname" character varying NOT NULL, "project_id" uuid, "kind" character varying(16) NOT NULL, "key" character varying NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'queued', "run_id" uuid, "database_bytes" bigint, "filestore_bytes" bigint, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_ca30ff369eddfc7dac3b35d0d3c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5e4245b15b1f15ebae63ea36a5" ON "backups"  ("instance_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "backup_storages" ADD CONSTRAINT "FK_b700fc1f20da070c03bf3442096" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_d730d9d3a60a6c134494bebe3a1" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_0dd805a2b1ec102eade35e5ffc8" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_7bad8685c919fbe9eabcca61f93" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_e03476de84cbf478f4c35fc7e01" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_a2e1db4c86855e36b9682730cf9" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_a2e1db4c86855e36b9682730cf9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_e03476de84cbf478f4c35fc7e01"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_7bad8685c919fbe9eabcca61f93"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_0dd805a2b1ec102eade35e5ffc8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_d730d9d3a60a6c134494bebe3a1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backup_storages" DROP CONSTRAINT "FK_b700fc1f20da070c03bf3442096"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5e4245b15b1f15ebae63ea36a5"`,
    );
    await queryRunner.query(`DROP TABLE "backups"`);
    await queryRunner.query(`DROP TABLE "backup_storages"`);
  }
}
