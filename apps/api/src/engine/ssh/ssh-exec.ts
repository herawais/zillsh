// Runs one fixed command on a server over SSH, as the management user, with
// the server's key and trusted host key. Callers build the command from
// constants and checked values only (an instance id, a number).
import { spawn as nodeSpawn } from 'node:child_process';
import type { Target } from '../ansible/ansible-runner.js';
import { shellQuote, sshFiles } from './ssh-files.js';

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

const MAX_OUTPUT = 8 * 1024 * 1024;

export class SshExec {
  constructor(private readonly spawn: typeof nodeSpawn = nodeSpawn) {}

  async run(
    target: Target,
    command: string[],
    { timeoutMs = 30_000 } = {},
  ): Promise<ExecResult> {
    const files = await sshFiles(target);
    try {
      return await new Promise<ExecResult>((resolve, reject) => {
        const child = this.spawn(
          'ssh',
          [...files.args, command.map(shellQuote).join(' ')],
          {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { PATH: process.env.PATH, HOME: process.env.HOME },
          },
        );
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        let size = 0;
        const collect = (into: Buffer[]) => (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_OUTPUT) into.push(chunk);
        };
        child.stdout?.on('data', collect(out));
        child.stderr?.on('data', collect(err));
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        child.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on('close', (exitCode) => {
          clearTimeout(timer);
          resolve({
            exitCode,
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(err).toString('utf8'),
          });
        });
      });
    } finally {
      await files.cleanup();
    }
  }
}
