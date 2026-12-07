import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';

/** Boots the whole API against the test database. */
export async function createTestApp() {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app: INestApplication<App> = moduleRef.createNestApplication({
    rawBody: true,
  });
  await app.init();
  return { app, http: app.getHttpServer(), dataSource: app.get(DataSource) };
}

/** Empties every table, for tests that need a fresh install. */
export async function resetDatabase(dataSource: DataSource) {
  const tables = dataSource.entityMetadatas.map(
    (meta) => `"${meta.tableName}"`,
  );
  if (tables.length)
    await dataSource.query(`TRUNCATE ${tables.join(', ')} CASCADE`);
}

/** The session cookie from a response, ready to send back. */
export function sessionCookie(res: {
  headers: Record<string, unknown>;
}): string {
  const cookies = (res.headers['set-cookie'] as string[] | undefined) ?? [];
  const session = cookies.find((cookie) => cookie.startsWith('zill_session='));
  if (!session) throw new Error('No session cookie in the response');
  return session.split(';')[0];
}
