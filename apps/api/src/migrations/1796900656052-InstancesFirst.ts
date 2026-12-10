import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M12, decision 0004's fresh start: instances become team records with
 * repositories and updates, and projects, branches and builds go away.
 *
 * Nothing of the old model is migrated. The projects, branches, builds and
 * instances tables are dropped, with the backups and activity rows about them
 * and the project and branch columns. Users, teams, memberships, servers,
 * runs, backup storage, notifications, alerts and metrics stay. Backup files
 * already in a team's storage stay there, no longer listed. Instances the old
 * model deployed keep running on their servers until someone removes them by
 * hand (server-layout.md, "Removing an instance").
 */
export class InstancesFirst1796900656052 implements MigrationInterface {
  name = 'InstancesFirst1796900656052';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The rows about the old model.
    await queryRunner.query(`DELETE FROM "backups"`);
    await queryRunner.query(
      `DELETE FROM "activities" WHERE "project_id" IS NOT NULL OR "instance_id" IS NOT NULL
         OR "related_instance_id" IS NOT NULL OR "kind" LIKE 'build.%' OR "kind" = 'stage.changed'`,
    );

    // The project and branch columns.
    await queryRunner.query(
      `ALTER TABLE "activities" DROP CONSTRAINT "FK_7297db78eb572fa29db5aaf8158"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_44480dbf9065eb8b027c241ed8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "activities" DROP COLUMN "project_id"`,
    );
    await queryRunner.query(`ALTER TABLE "activities" DROP COLUMN "branch"`);
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_7bad8685c919fbe9eabcca61f93"`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" DROP CONSTRAINT "FK_0dd805a2b1ec102eade35e5ffc8"`,
    );
    await queryRunner.query(`ALTER TABLE "backups" DROP COLUMN "project_id"`);

    // The old model's tables.
    await queryRunner.query(`DROP TABLE "builds"`);
    await queryRunner.query(`DROP TABLE "instances"`);
    await queryRunner.query(`DROP TABLE "branches"`);
    await queryRunner.query(`DROP TABLE "projects"`);

    // The new model.
    await queryRunner.query(
      `CREATE TABLE "instances" ("id" character varying(8) NOT NULL, "team_id" uuid NOT NULL, "name" character varying(32) NOT NULL, "server_id" uuid NOT NULL, "odoo_version" character varying(8) NOT NULL, "domain" character varying(253), "hostname" character varying(253) NOT NULL, "production" boolean NOT NULL DEFAULT false, "language" character varying(16) NOT NULL DEFAULT 'en_US', "country" character varying(2) NOT NULL DEFAULT '', "demo" boolean NOT NULL DEFAULT false, "status" character varying(16) NOT NULL DEFAULT 'creating', "http_port" integer NOT NULL, "gevent_port" integer NOT NULL, "current_update_id" uuid, "managed_conf" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_11862209053330b4765f7f54178" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_8161a7a9594df2886b91e951e4" ON "instances"  ("team_id", "name") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_9a9cd2316b57010a36226659f3" ON "instances"  ("server_id", "http_port") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_732f1d4b7010ffec58e6381d73" ON "instances"  ("hostname") `,
    );
    await queryRunner.query(
      `CREATE TABLE "repositories" ("id" character varying(8) NOT NULL, "instance_id" character varying(8) NOT NULL, "position" integer, "kind" character varying(16) NOT NULL, "url" character varying(300) NOT NULL, "branch" character varying(200) NOT NULL, "deploy_public_key" character varying NOT NULL, "deploy_private_key" text NOT NULL, "webhook_secret" text NOT NULL, "update_on_push" boolean NOT NULL, "deployed_commit" character varying(40), "deployed_message" character varying(500), "deployed_at" TIMESTAMP WITH TIME ZONE, "target" character varying(40), "requirements" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_repositories_position" UNIQUE ("instance_id", "position") DEFERRABLE INITIALLY DEFERRED, CONSTRAINT "PK_ef0c358c04b4f4d29b8ca68ddff" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_repositories_one_enterprise" ON "repositories"  ("instance_id") WHERE kind = 'enterprise'`,
    );
    await queryRunner.query(
      `CREATE TABLE "updates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "instance_id" character varying(8) NOT NULL, "run_id" uuid NOT NULL, "trigger" character varying(16) NOT NULL, "upgrade" jsonb NOT NULL, "database" character varying(8) NOT NULL, "to_heads" boolean NOT NULL DEFAULT false, "copy_from_id" character varying(8), "repositories" jsonb NOT NULL DEFAULT '[]', "duplicates" jsonb NOT NULL DEFAULT '[]', "skipped_upgrades" jsonb NOT NULL DEFAULT '[]', "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6029912acac4189b62b8b57c880" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_25f5877e03c67037c72919b1c9" ON "updates"  ("instance_id", "created_at") `,
    );
    // A backup keeps its instance's id, name and host name after the instance is removed.
    await queryRunner.query(
      `ALTER TABLE "backups" ADD "source_name" character varying(32) NOT NULL`,
    );
    // The server's CPU count, for an instance's CPU %.
    await queryRunner.query(`ALTER TABLE "metrics" ADD "cpu_count" smallint`);

    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "FK_ad7edfafaa1a1e2cfeb91f9fbf3" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "FK_5c15ce1f56130d6657a41f09e09" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "repositories" ADD CONSTRAINT "FK_6fa95ecd134a39e07a6bddae34b" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD CONSTRAINT "FK_aedf797df4ff7ea7436e5174545" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD CONSTRAINT "FK_0f1e4dbb4cfdd672d618761c46c" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD CONSTRAINT "FK_179a10dc77264359ae7cdc45b0f" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "backups" ADD CONSTRAINT "FK_0dd805a2b1ec102eade35e5ffc8" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(): Promise<void> {
    // The old model's rows are gone: there is nothing to go back to.
    throw new Error(
      'InstancesFirst is a fresh start (decision 0004) and cannot be undone. Restore a database backup taken before it instead.',
    );
  }
}
