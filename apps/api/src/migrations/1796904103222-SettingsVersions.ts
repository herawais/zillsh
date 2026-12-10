import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * T-068: each instance's odoo.conf lines and requirements.txt as versioned
 * files. The odoo_conf text is encrypted by the api; requirements are plain.
 */
export class SettingsVersions1796904103222 implements MigrationInterface {
  name = 'SettingsVersions1796904103222';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "settings_versions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "instance_id" character varying(8) NOT NULL, "kind" character varying(16) NOT NULL, "text" text NOT NULL, "status" character varying(16) NOT NULL, "run_id" uuid, "error" text, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_446b4c756f34bc96fe08748e3a0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_189f446712585025e25a54a5af" ON "settings_versions"  ("instance_id", "kind", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "settings_versions" ADD CONSTRAINT "FK_3e696bfd548853ccdbbc5f75759" FOREIGN KEY ("instance_id") REFERENCES "instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "settings_versions" ADD CONSTRAINT "FK_d93acef69a85a65eee64f4dbf41" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "settings_versions" ADD CONSTRAINT "FK_ef04f634394752b109a8e980d73" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "settings_versions" DROP CONSTRAINT "FK_ef04f634394752b109a8e980d73"`,
    );
    await queryRunner.query(
      `ALTER TABLE "settings_versions" DROP CONSTRAINT "FK_d93acef69a85a65eee64f4dbf41"`,
    );
    await queryRunner.query(
      `ALTER TABLE "settings_versions" DROP CONSTRAINT "FK_3e696bfd548853ccdbbc5f75759"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_189f446712585025e25a54a5af"`,
    );
    await queryRunner.query(`DROP TABLE "settings_versions"`);
  }
}
