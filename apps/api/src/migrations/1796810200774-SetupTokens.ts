import { MigrationInterface, QueryRunner } from 'typeorm';

export class SetupTokens1796810200774 implements MigrationInterface {
  name = 'SetupTokens1796810200774';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "setup_tokens" ("token_hash" character varying NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_38e8b2c8ceb99dce3e046da7c57" PRIMARY KEY ("token_hash"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "setup_tokens"`);
  }
}
