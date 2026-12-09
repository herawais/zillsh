import { MigrationInterface, QueryRunner } from 'typeorm';

export class ThisServer1796824484572 implements MigrationInterface {
  name = 'ThisServer1796824484572';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "this_server_key" ("id" smallint NOT NULL DEFAULT '1', "ssh_user" character varying NOT NULL, "port" integer NOT NULL DEFAULT '22', "private_key" text NOT NULL, "public_key" character varying NOT NULL, "host_key" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_e88d07a7ec36acd3f4b2c6f275" CHECK ("id" = 1), CONSTRAINT "PK_e2c00ab4902a38537eda1308da2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "servers" ADD "this_server" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_servers_this_server" ON "servers"  ("this_server") WHERE this_server`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_servers_this_server"`);
    await queryRunner.query(`ALTER TABLE "servers" DROP COLUMN "this_server"`);
    await queryRunner.query(`DROP TABLE "this_server_key"`);
  }
}
