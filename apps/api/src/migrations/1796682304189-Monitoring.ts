import { MigrationInterface, QueryRunner } from 'typeorm';

export class Monitoring1796682304189 implements MigrationInterface {
  name = 'Monitoring1796682304189';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "kind" character varying(32) NOT NULL, "severity" character varying(16) NOT NULL, "message" character varying(500) NOT NULL, "link" character varying(300), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b52d6d356cdd4e90c258967223" ON "notifications"  ("team_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notification_reads" ("notification_id" uuid NOT NULL, "user_id" uuid NOT NULL, CONSTRAINT "PK_5c38c21e1fb176c9f55575cd678" PRIMARY KEY ("notification_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "alerts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "server_id" uuid NOT NULL, "kind" character varying(16) NOT NULL, "opened_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "resolved_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_60f895662df096bfcdfab7f4b96" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_alerts_open" ON "alerts"  ("server_id", "kind") WHERE resolved_at IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "teams" ADD "webhook_url" character varying`,
    );
    await queryRunner.query(`ALTER TABLE "teams" ADD "webhook_secret" text`);
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_b71f6686254f9e0c8aa707aa64e" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" ADD CONSTRAINT "FK_30122217fe6ea5e114793efd4d5" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" ADD CONSTRAINT "FK_8a89aac7f3083b0fceadc99c404" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "alerts" ADD CONSTRAINT "FK_40d08d5c6c40d985d3a852d06e4" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "alerts" DROP CONSTRAINT "FK_40d08d5c6c40d985d3a852d06e4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" DROP CONSTRAINT "FK_8a89aac7f3083b0fceadc99c404"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" DROP CONSTRAINT "FK_30122217fe6ea5e114793efd4d5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_b71f6686254f9e0c8aa707aa64e"`,
    );
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "webhook_secret"`);
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "webhook_url"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_alerts_open"`);
    await queryRunner.query(`DROP TABLE "alerts"`);
    await queryRunner.query(`DROP TABLE "notification_reads"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_b52d6d356cdd4e90c258967223"`,
    );
    await queryRunner.query(`DROP TABLE "notifications"`);
  }
}
