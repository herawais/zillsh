import { randomBytes } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { loadConfig } from '../config/config.js';
import { urlHint } from '../modules/monitoring/targets.js';
import { SecretBox } from '../modules/secrets/secret-box.js';

/** Every choice in the bell: what a team webhook received before M14. Fixed here, as it was then. */
const BELL = [
  'update_failed',
  'backup_failed',
  'restore_failed',
  'removal_failed',
  'bootstrap_failed',
  'server_problems',
];

/**
 * M14 (T-074): a team's notifications go to destinations. Each team webhook
 * becomes a `webhook` destination named "Webhook", with its existing secret,
 * taking every event in the bell, its URL now encrypted. Then the team's two
 * columns go. Encrypting needs ZILL_SECRET_KEY, which the app and the TypeORM
 * CLI both validate before they migrate. Safe to run again.
 */
export class Destinations1796970712176 implements MigrationInterface {
  name = 'Destinations1796970712176';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "destinations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "team_id" uuid NOT NULL, "name" character varying(60) NOT NULL, "type" character varying(16) NOT NULL, "url" text NOT NULL, "url_hint" character varying(300) NOT NULL, "secret" text, "events" text array NOT NULL, "production_only" boolean NOT NULL DEFAULT false, "last_success_at" TIMESTAMP WITH TIME ZONE, "last_failure_at" TIMESTAMP WITH TIME ZONE, "last_error" character varying(200), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_69c5e8db964dcb83d3a0640f3c7" PRIMARY KEY ("id"), CONSTRAINT "FK_e459ea21483ce579fe4b5af23bd" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_ed1f2f824d54e9ca571875acc4" ON "destinations" ("team_id", "name")`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "instance_id" character varying(8)`,
    );

    if (await queryRunner.hasColumn('teams', 'webhook_url')) {
      const teams = (await queryRunner.query(
        `SELECT id, webhook_url, webhook_secret FROM teams WHERE coalesce(webhook_url, '') <> ''`,
      )) as {
        id: string;
        webhook_url: string;
        webhook_secret: string | null;
      }[];
      // The key is read only when there is something to encrypt.
      const box = teams.length && new SecretBox(loadConfig().secretKey);
      for (const team of teams) {
        if (!box) break;
        // Its secret moves as stored, encrypted with the same key: receivers keep verifying.
        const secret =
          team.webhook_secret ?? box.encrypt(randomBytes(32).toString('hex'));
        await queryRunner.query(
          `INSERT INTO destinations (team_id, name, type, url, url_hint, secret, events)
           VALUES ($1, 'Webhook', 'webhook', $2, $3, $4, $5)
           ON CONFLICT (team_id, name) DO NOTHING`,
          [
            team.id,
            box.encrypt(team.webhook_url),
            urlHint(team.webhook_url),
            secret,
            BELL,
          ],
        );
      }
      await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "webhook_url"`);
    }
    await queryRunner.query(
      `ALTER TABLE "teams" DROP COLUMN IF EXISTS "webhook_secret"`,
    );
  }

  /**
   * Destinations are lost, URLs included: putting a URL back in plain text
   * would pass it through the migration's query log.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "teams" ADD "webhook_secret" text`);
    await queryRunner.query(
      `ALTER TABLE "teams" ADD "webhook_url" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "instance_id"`,
    );
    await queryRunner.query(`DROP TABLE "destinations"`);
  }
}
