import { MigrationInterface, QueryRunner } from 'typeorm';

export class Projects1796678845151 implements MigrationInterface {
  name = 'Projects1796678845151';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "projects" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "name" character varying NOT NULL, "slug" character varying NOT NULL, "git_url" character varying NOT NULL, "odoo_version" character varying(8) NOT NULL, "server_id" uuid NOT NULL, "deploy_public_key" character varying NOT NULL, "deploy_private_key" text NOT NULL, "webhook_secret" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_42935d8f272db5365aeb1d5a61" ON "projects"  ("team_id", "slug") `,
    );
    await queryRunner.query(
      `CREATE TABLE "branches" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "project_id" uuid NOT NULL, "name" character varying NOT NULL, "stage" character varying(16) NOT NULL DEFAULT 'development', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7f37d3b42defea97f1df0d19535" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_5f7e581540c04d43cbb66ccbd4" ON "branches"  ("project_id", "name") `,
    );
    await queryRunner.query(
      `CREATE TABLE "instances" ("id" character varying(8) NOT NULL, "branch_id" uuid NOT NULL, "server_id" uuid NOT NULL, "http_port" integer NOT NULL, "gevent_port" integer NOT NULL, "hostname" character varying NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'deploying', "current_build_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_a1da1cdc0761e631934db9a4e4f" UNIQUE ("branch_id"), CONSTRAINT "REL_a1da1cdc0761e631934db9a4e4" UNIQUE ("branch_id"), CONSTRAINT "PK_11862209053330b4765f7f54178" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_9a9cd2316b57010a36226659f3" ON "instances"  ("server_id", "http_port") `,
    );
    await queryRunner.query(
      `CREATE TABLE "builds" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "branch_id" uuid NOT NULL, "run_id" uuid NOT NULL, "commit" character varying(64), "commit_message" character varying(500), "trigger" character varying(16) NOT NULL, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c181c897db1d7b044faace6e86c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9e5f05e1fcad0801bdadaaeb71" ON "builds"  ("branch_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "teams" ADD "base_domain" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "teams" ADD "tls" character varying(16) NOT NULL DEFAULT 'none'`,
    );
    await queryRunner.query(
      `ALTER TABLE "teams" ADD "tls_email" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "FK_ce17f8b1c8016554cafa2dc8fb5" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "FK_07219bf6b680b7ec379ae9e8360" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "branches" ADD CONSTRAINT "FK_6dab82d7024195ac691c50f6942" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "FK_a1da1cdc0761e631934db9a4e4f" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" ADD CONSTRAINT "FK_5c15ce1f56130d6657a41f09e09" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "builds" ADD CONSTRAINT "FK_44d250021b25e2a9d1fb03a0ba9" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "builds" ADD CONSTRAINT "FK_c19cd4c38a7590eb56b396bfc79" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "builds" ADD CONSTRAINT "FK_301bd7bdc9a9fab9e93265a355a" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "builds" DROP CONSTRAINT "FK_301bd7bdc9a9fab9e93265a355a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "builds" DROP CONSTRAINT "FK_c19cd4c38a7590eb56b396bfc79"`,
    );
    await queryRunner.query(
      `ALTER TABLE "builds" DROP CONSTRAINT "FK_44d250021b25e2a9d1fb03a0ba9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP CONSTRAINT "FK_5c15ce1f56130d6657a41f09e09"`,
    );
    await queryRunner.query(
      `ALTER TABLE "instances" DROP CONSTRAINT "FK_a1da1cdc0761e631934db9a4e4f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "branches" DROP CONSTRAINT "FK_6dab82d7024195ac691c50f6942"`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" DROP CONSTRAINT "FK_07219bf6b680b7ec379ae9e8360"`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" DROP CONSTRAINT "FK_ce17f8b1c8016554cafa2dc8fb5"`,
    );
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "tls_email"`);
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "tls"`);
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "base_domain"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9e5f05e1fcad0801bdadaaeb71"`,
    );
    await queryRunner.query(`DROP TABLE "builds"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9a9cd2316b57010a36226659f3"`,
    );
    await queryRunner.query(`DROP TABLE "instances"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5f7e581540c04d43cbb66ccbd4"`,
    );
    await queryRunner.query(`DROP TABLE "branches"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_42935d8f272db5365aeb1d5a61"`,
    );
    await queryRunner.query(`DROP TABLE "projects"`);
  }
}
