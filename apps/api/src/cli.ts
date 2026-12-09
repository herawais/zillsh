// Commands run inside the API container: `node dist/cli.js <command>`.
//
//   setup-token  Prints a one-time link that creates the first account, valid
//                for 24 hours, and voids any earlier one. Fails once an account
//                exists. The installer runs it (decision 0002).
//
// Prints nothing but its result: stdout is the link, stderr says why it failed.
import { DataSource } from 'typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';
import { createSetupToken } from './modules/auth/setup-token.js';

async function setupToken(): Promise<number> {
  const config = loadConfig();
  // The app applies migrations when it starts; this command only writes a row.
  const dataSource = new DataSource({
    ...databaseOptions(config.databaseUrl),
    migrationsRun: false,
  });
  await dataSource.initialize();
  try {
    const token = await createSetupToken(dataSource);
    if (!token) {
      process.stderr.write('Setup is already done\n');
      return 1;
    }
    process.stdout.write(`${config.publicUrl}/setup?token=${token}\n`);
    return 0;
  } finally {
    await dataSource.destroy();
  }
}

const [command] = process.argv.slice(2);
if (command === 'setup-token') {
  // The message alone, without a stack trace: the installer shows it as is.
  process.exitCode = await setupToken().catch((error: unknown) => {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  });
} else {
  process.stderr.write('Usage: node dist/cli.js setup-token\n');
  process.exitCode = 2;
}
