import { MigrationInterface, QueryRunner } from 'typeorm';

export class Activity1796731601659 implements MigrationInterface {
  name = 'Activity1796731601659';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "activities" ("id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "team_id" uuid NOT NULL, "kind" character varying(32) NOT NULL, "project_id" uuid, "branch" character varying(200), "instance_id" character varying(8), "related_instance_id" character varying(8), "server_id" uuid, "actor_id" uuid, "message" character varying(500) NOT NULL, "link" character varying(300), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7f4004429f731ffb9c88eb486a8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c6e93a51e38050695b3df293ac" ON "activities"  ("server_id", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_44480dbf9065eb8b027c241ed8" ON "activities"  ("project_id", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e032bfa8bd3e495b747c87a3c3" ON "activities"  ("related_instance_id", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c6220c1d6bab7be2f67dbb5632" ON "activities"  ("instance_id", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_93cbf09506895890200b97666d" ON "activities"  ("team_id", "id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" ADD CONSTRAINT "FK_bf981758ae4fd24eb06b84829a4" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" ADD CONSTRAINT "FK_7297db78eb572fa29db5aaf8158" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" ADD CONSTRAINT "FK_5dafff8cda98e8203ac6571d2cc" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" ADD CONSTRAINT "FK_78e06b2e7a3bd9b9239de4aa285" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "activities" DROP CONSTRAINT "FK_78e06b2e7a3bd9b9239de4aa285"`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" DROP CONSTRAINT "FK_5dafff8cda98e8203ac6571d2cc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" DROP CONSTRAINT "FK_7297db78eb572fa29db5aaf8158"`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" DROP CONSTRAINT "FK_bf981758ae4fd24eb06b84829a4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_93cbf09506895890200b97666d"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c6220c1d6bab7be2f67dbb5632"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e032bfa8bd3e495b747c87a3c3"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_44480dbf9065eb8b027c241ed8"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c6e93a51e38050695b3df293ac"`,
    );
    await queryRunner.query(`DROP TABLE "activities"`);
  }
}
