// Runs one playbook against one server, as docs/architecture/playbook-contract.md
// describes: a private run folder, no shell, secrets only in files, output
// streamed line by line, a timeout, and the folder deleted however the run ends.
import { spawn as nodeSpawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  assertHost,
  assertHostKey,
  assertPort,
  assertUser,
} from '../ssh/rules.js';

export interface Target {
  host: string;
  port: number;
  user: string;
  /** OpenSSH private key, decrypted for this run only. */
  privateKey: string;
  /** The host key recorded when the server was added, e.g. "ssh-ed25519 AAAA...". */
  hostKey: string;
}

export interface RunRequest {
  target: Target;
  playbook: string;
  vars?: Record<string, unknown>;
  onLine?: (line: string) => void;
  timeoutMs?: number;
}

export interface RunResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  /** What the playbook wrote to zill_result_file; present only on success. */
  result?: Record<string, unknown>;
}

export interface RunnerConfig {
  ansibleDir: string;
  playbookTimeoutMs: number;
}

const KILL_GRACE_MS = 5_000;

const PLAYBOOK = /^[a-z0-9_]+$/;

export class AnsibleRunner {
  constructor(
    private readonly config: RunnerConfig,
    private readonly spawn: typeof nodeSpawn = nodeSpawn,
  ) {}

  async run(req: RunRequest): Promise<RunResult> {
    const { target } = req;
    if (!PLAYBOOK.test(req.playbook)) throw new Error('Invalid playbook name');
    // Inventory values are templated by Ansible: see ../ssh/rules.ts.
    assertHost(target.host);
    assertUser(target.user);
    assertPort(target.port);
    assertHostKey(target.hostKey);

    const dir = await mkdtemp(join(tmpdir(), 'zill-run-'));
    try {
      await chmod(dir, 0o700);
      const file = (name: string) => join(dir, name);
      const hostPattern =
        target.port === 22 ? target.host : `[${target.host}]:${target.port}`;
      const secret = { mode: 0o600 };

      await writeFile(
        file('id_key'),
        target.privateKey.trimEnd() + '\n',
        secret,
      );
      await writeFile(
        file('known_hosts'),
        `${hostPattern} ${target.hostKey}\n`,
        secret,
      );
      // JSON is valid YAML, so no YAML library is needed.
      await writeFile(
        file('inventory.yml'),
        JSON.stringify(inventory(target, dir)),
        secret,
      );
      const vars = { ...req.vars, zill_result_file: file('result.json') };
      await writeFile(file('vars.json'), varsFile(vars), secret);

      const { exitCode, timedOut } = await this.exec(
        [
          '-i',
          file('inventory.yml'),
          '-e',
          `@${file('vars.json')}`,
          `playbooks/${req.playbook}.yml`,
        ],
        dir,
        req.onLine ?? (() => {}),
        req.timeoutMs ?? this.config.playbookTimeoutMs,
      );

      const ok = exitCode === 0 && !timedOut;
      const result = ok ? await readJson(file('result.json')) : undefined;
      return { ok, exitCode, timedOut, result };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private exec(
    args: string[],
    runDir: string,
    onLine: (line: string) => void,
    timeoutMs: number,
  ): Promise<{ exitCode: number | null; timedOut: boolean }> {
    return new Promise((resolve) => {
      const child = this.spawn('ansible-playbook', args, {
        cwd: this.config.ansibleDir,
        // Only what Ansible needs: the API's own secrets stay out of the child.
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          LANG: 'C.UTF-8',
          PYTHONUNBUFFERED: '1', // stream lines as they happen
          ANSIBLE_NOCOLOR: '1',
          // SSH master connections live in the run folder and die with it, so
          // no later run can reuse one that was opened with another key.
          ANSIBLE_SSH_CONTROL_PATH_DIR: join(runDir, 'cp'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true, // own process group, so a timeout also stops its ssh children
      });

      for (const stream of [child.stdout, child.stderr])
        if (stream) createInterface({ input: stream }).on('line', onLine);

      let timedOut = false;
      const killGroup = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {
          // already gone
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        onLine(
          `Stopped: the run took longer than ${Math.round(timeoutMs / 1000)}s`,
        );
        killGroup('SIGTERM');
        setTimeout(() => killGroup('SIGKILL'), KILL_GRACE_MS).unref();
      }, timeoutMs);

      child.on('error', (err) => {
        onLine(`Could not start ansible-playbook: ${err.message}`);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code, timedOut });
      });
    });
  }
}

/**
 * The inventory's one host, in the group `target`, for a run in `runDir`. Its
 * name is fixed and `ansible_host` holds the address. Ansible takes a host
 * named 127.0.0.1, localhost or ::1 for itself, and then runs the playbooks'
 * `delegate_to: localhost` tasks over SSH on the server instead of here. That
 * is "This server" without Docker, at 127.0.0.1 (T-073).
 */
export const INVENTORY_HOST = 'server';

export const inventory = (
  target: Pick<Target, 'host' | 'port' | 'user'>,
  runDir: string,
) => ({
  target: {
    hosts: {
      [INVENTORY_HOST]: {
        ansible_host: target.host,
        ansible_port: target.port,
        ansible_user: target.user,
        ansible_ssh_private_key_file: join(runDir, 'id_key'),
        ansible_ssh_common_args: [
          `-o UserKnownHostsFile=${join(runDir, 'known_hosts')}`,
          '-o StrictHostKeyChecking=yes',
          '-o IdentitiesOnly=yes',
          '-o BatchMode=yes',
        ].join(' '),
      },
    },
  },
});

/**
 * The text of vars.json. Ansible renders `{{ }}` and `{% %}` in any variable it
 * reads from there, lookups included, and lookups run here, in the control
 * plane. So the whole mapping is tagged `!unsafe`: Ansible never renders it,
 * nor anything inside it, whoever typed it. Ansible reads the file as YAML, of
 * which JSON is a subset, so the rest stays JSON (playbook-contract.md).
 *
 * The tag goes on the mapping, never on a string: Ansible 2.22 reads a tagged
 * scalar as if it were unquoted, so `!unsafe "17.0"` would be the float 17.0.
 * What YAML reads otherwise is escaped: DEL and the C1 controls, which it
 * refuses; NEL and the Unicode line and paragraph separators, which it folds
 * into spaces; the byte order mark and the non-characters.
 */
export const varsFile = (vars: Record<string, unknown>) =>
  `!unsafe ${JSON.stringify(vars).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )}`;

async function readJson(
  path: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
