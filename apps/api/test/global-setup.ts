// Creates the test database once per run. The app applies migrations itself
// when a test boots it.
import pg from 'pg';
import { TEST_DATABASE, withPath } from './test-env.js';

export default async function setup() {
  const adminUrl = withPath(process.env.DATABASE_URL, '/postgres');
  if (!adminUrl) return; // tests that need Postgres will say so
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const found = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [TEST_DATABASE],
    );
    if (!found.rowCount) await client.query(`CREATE DATABASE ${TEST_DATABASE}`);
  } finally {
    await client.end();
  }
}
