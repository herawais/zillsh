import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';

// src/ when running from source (tests), dist/ when built.
const root = join(import.meta.dirname, '..');

// Shared by the app (app.module.ts) and the TypeORM CLI (data-source.ts).
export function databaseOptions(databaseUrl: string): DataSourceOptions {
  return {
    type: 'postgres',
    url: databaseUrl,
    entities: [join(root, '**/*.entity.{ts,js}')],
    migrations: [join(root, 'migrations/*.{ts,js}')],
    synchronize: false,
    // Fail fast instead of hanging when Postgres is unreachable.
    extra: { connectionTimeoutMillis: 3000 },
  };
}
