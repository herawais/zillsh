import { spawn } from 'node:child_process';
import type { Target } from '../ansible/ansible-runner.js';
import { ShellSessions } from './shell-sessions.js';

// Needs no server: `sleep` stands in for ssh. ssh-sessions.spec.ts has the real ones.
const target: Target = {
  host: 'server.test',
  port: 22,
  user: 'ubuntu',
  privateKey: 'not a key: nothing connects here',
  hostKey: `ssh-ed25519 ${Buffer.alloc(51).toString('base64')}`,
};

describe('a shell whose ssh has died', () => {
  it('takes the input still on its way, as an error of its own', async () => {
    const errors: unknown[] = [];
    const note = (error: unknown) => errors.push(error);
    process.on('uncaughtException', note);
    const shells = new ShellSessions({}, (() =>
      spawn('sleep', ['600'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })) as unknown as typeof spawn);
    try {
      const sid = await shells.open(target, 'shtest01', 'user-1');
      // More than a pipe holds, which sleep never reads: the rest waits in Node.
      shells.write(sid, 'user-1', Buffer.alloc(4 * 1024 * 1024, 'x'));
      shells.close(sid, 'user-1');
      const end = Date.now() + 10_000;
      while (!shells.read(sid, 'user-1').closed && Date.now() < end)
        await new Promise((r) => setTimeout(r, 50));
      // The failed write is reported a turn after the child's end.
      await new Promise((r) => setTimeout(r, 200));
      expect(shells.read(sid, 'user-1').closed).toBe(true);
      expect(() => shells.write(sid, 'user-1', Buffer.from('x'))).toThrow(
        'This shell has ended',
      );
      expect(errors).toEqual([]);
    } finally {
      process.off('uncaughtException', note);
      shells.closeAll();
    }
  }, 20_000);
});
