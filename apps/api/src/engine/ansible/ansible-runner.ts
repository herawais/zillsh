// Runs one playbook against one server, as docs/architecture/playbook-contract.md
// describes: a private run folder, no shell, secrets only in files, output
// streamed line by line, a timeout, and the folder deleted however the run ends.
import { spawn as nodeSpawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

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

// Inventory values are templated by Ansible, so anything that came from a
// user must be plain: no spaces, quotes, braces or newlines.
const PLAYBOOK = /^[a-z0-9_]+$/;
const HOST = /^[A-Za-z0-9.:-]+$/;
const USER = /^[a-z_][a-z0-9_-]*$/;
const HOST_KEY = /^[a-z0-9@.-]+ [A-Za-z0-9+/]+={0,3}( [^\r\n]*)?$/;

export class AnsibleRunner {
  constructor(
    private readonly config: RunnerConfig,
    private readonly spawn: typeof nodeSpawn = nodeSpawn,
  ) {}

  async run(req: RunRequest): Promise<RunResult> {
    const { target } = req;
    if (!PLAYBOOK.test(req.playbook)) throw new Error('Invalid playbook name');
    if (!HOST.test(target.host)) throw new Error('Invalid host');
    if (!USER.test(target.user)) throw new Error('Invalid SSH user');
    if (
      !Number.isInteger(target.port) ||
      target.port < 1 ||
      target.port > 65535
    )
      throw new Error('Invalid SSH port');
    if (!HOST_KEY.test(target.hostKey)) throw new Error('Invalid host key');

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
      const inventory = {
        target: {
          hosts: {
            [target.host]: {
              ansible_host: target.host,
              ansible_port: target.port,
              ansible_user: target.user,
              ansible_ssh_private_key_file: file('id_key'),
              ansible_ssh_common_args: [
                `-o UserKnownHostsFile=${file('known_hosts')}`,
                '-o StrictHostKeyChecking=yes',
                '-o IdentitiesOnly=yes',
                '-o BatchMode=yes',
              ].join(' '),
            },
          },
        },
      };
      await writeFile(file('inventory.yml'), JSON.stringify(inventory), secret);
      const vars = { ...req.vars, zill_result_file: file('result.json') };
      await writeFile(file('vars.json'), JSON.stringify(vars), secret);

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

async function readJson(
  path: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
