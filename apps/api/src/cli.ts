// Commands run where the API runs, inside its container or as the zillsh user
// of a native install: `node dist/cli.js <command>`.
//
//   migrate      Applies pending migrations and exits: a native install's
//                systemd unit runs it before the API starts. Prints one line
//                per migration applied, or that there was none.
//
//   setup-token  Prints a one-time link that creates the first account, valid
//                for 24 hours, and voids any earlier one. Fails once an account
//                exists. The installer runs it (decision 0002).
//
//   this-server-key --user USER --host-key "LINE" [--port 22]
//                Prepares access to the machine Zillsh runs on, so a team can
//                add it in the dashboard: a new key pair, its private key stored
//                only encrypted, replacing any earlier one, and LINE (from
//                /etc/ssh/ssh_host_ed25519_key.pub) trusted as its host key.
//                Prints the public key, for root's authorized_keys.
//   this-server-key --remove
//                Turns that off again.
//
// Prints nothing but its result: stdout is the link, the key or the migrations
// applied, stderr says why it failed.
import { parseArgs } from 'node:util';
import { DataSource } from 'typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';
import { SshTools } from './engine/ssh/ssh-tools.js';
import { createSetupToken } from './modules/auth/setup-token.js';
import { SecretBox } from './modules/secrets/secret-box.js';
import {
  prepareThisServer,
  removeThisServer,
} from './modules/servers/this-server-key.js';

const USAGE = `Usage: node dist/cli.js migrate
       node dist/cli.js setup-token
       node dist/cli.js this-server-key --user USER --host-key "LINE" [--port 22]
       node dist/cli.js this-server-key --remove
`;

async function withDatabase<T>(
  work: (dataSource: DataSource) => Promise<T>,
): Promise<T> {
  // Migrations run only when asked: `migrate`, or the app when it starts.
  const dataSource = new DataSource({
    ...databaseOptions(loadConfig().databaseUrl),
    migrationsRun: false,
  });
  await dataSource.initialize();
  try {
    return await work(dataSource);
  } finally {
    await dataSource.destroy();
  }
}

async function migrate(): Promise<number> {
  const applied = await withDatabase((dataSource) =>
    dataSource.runMigrations(),
  );
  process.stdout.write(
    applied.length
      ? applied.map((migration) => `Applied ${migration.name}\n`).join('')
      : 'No pending migrations\n',
  );
  return 0;
}

async function setupToken(): Promise<number> {
  const token = await withDatabase(createSetupToken);
  if (!token) {
    process.stderr.write('Setup is already done\n');
    return 1;
  }
  process.stdout.write(`${loadConfig().publicUrl}/setup?token=${token}\n`);
  return 0;
}

async function thisServerKey(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      user: { type: 'string' },
      port: { type: 'string', default: '22' },
      'host-key': { type: 'string' },
      remove: { type: 'boolean', default: false },
    },
  });
  if (values.remove) {
    await withDatabase(removeThisServer);
    return 0;
  }
  if (!values.user || !values['host-key']) {
    process.stderr.write(USAGE);
    return 2;
  }
  const secrets = new SecretBox(loadConfig().secretKey);
  const access = {
    user: values.user,
    port: Number(values.port),
    hostKey: values['host-key'],
  };
  const publicKey = await withDatabase((dataSource) =>
    prepareThisServer(dataSource, secrets, new SshTools(), access),
  );
  process.stdout.write(`${publicKey}\n`);
  return 0;
}

const commands = new Map<string, (args: string[]) => Promise<number>>([
  ['migrate', migrate],
  ['setup-token', setupToken],
  ['this-server-key', thisServerKey],
]);

const [command = '', ...args] = process.argv.slice(2);
const run = commands.get(command);
if (run) {
  // The message alone, without a stack trace: the installer shows it as is.
  process.exitCode = await run(args).catch((error: unknown) => {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  });
} else {
  process.stderr.write(USAGE);
  process.exitCode = 2;
}
