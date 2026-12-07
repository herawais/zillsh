import { MigrationInterface, QueryRunner } from 'typeorm';

export class Servers1796676313454 implements MigrationInterface {
  name = 'Servers1796676313454';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "servers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "name" character varying NOT NULL, "host" character varying NOT NULL, "port" integer NOT NULL DEFAULT '22', "ssh_user" character varying NOT NULL, "private_key" text NOT NULL, "public_key" character varying NOT NULL, "host_key" text, "scanned_host_key" text, "status" character varying(16) NOT NULL DEFAULT 'new', "facts" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c0947efd9f3db2dcc010164d20b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "runs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "server_id" uuid NOT NULL, "playbook" character varying NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'queued', "log" text NOT NULL DEFAULT '', "result" jsonb, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "started_at" TIMESTAMP WITH TIME ZONE, "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_46d6a1e257c38ba58f1a3c30836" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3a27f7ca01c8d9392df70b0031" ON "runs"  ("server_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "servers" ADD CONSTRAINT "FK_94276131eda21ca3d58a0f24992" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "runs" ADD CONSTRAINT "FK_122c525664d3b137206a0d1423f" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "runs" ADD CONSTRAINT "FK_e795f2334dd9cb80695c08730fd" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "runs" DROP CONSTRAINT "FK_e795f2334dd9cb80695c08730fd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "runs" DROP CONSTRAINT "FK_122c525664d3b137206a0d1423f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "servers" DROP CONSTRAINT "FK_94276131eda21ca3d58a0f24992"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3a27f7ca01c8d9392df70b0031"`,
    );
    await queryRunner.query(`DROP TABLE "runs"`);
    await queryRunner.query(`DROP TABLE "servers"`);
  }
}
