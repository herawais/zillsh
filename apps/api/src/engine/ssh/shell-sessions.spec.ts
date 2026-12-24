import { spawn } from 'node:child_process';
import type { Target } from '../ansible/ansible-runner.js';
import { ShellSessions, type TerminalEvents } from './shell-sessions.js';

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

describe('a shell around another terminal', () => {
  const terminal = () => {
    const calls: string[] = [];
    let on!: TerminalEvents;
    const connect = (
      size: { cols: number; rows: number },
      events: TerminalEvents,
    ) => {
      on = events;
      calls.push(`open ${size.cols}x${size.rows}`);
      return Promise.resolve({
        write: (data: Buffer) => void calls.push(`write ${data.toString()}`),
        end: () => {
          calls.push('end');
          on.onEnd();
          return Promise.resolve();
        },
      });
    };
    return {
      calls,
      connect,
      print: (text: string) => on.onData(Buffer.from(text)),
    };
  };

  it('is a session like any other: its owner, its size, its end', async () => {
    const shells = new ShellSessions();
    const { calls, connect, print } = terminal();
    const id = await shells.start('user-1', { cols: 5000, rows: 1 }, connect);
    print('hello');
    expect(shells.read(id, 'user-1').data.toString()).toBe('hello');
    expect(() => shells.read(id, 'user-2')).toThrow('Shell not found');
    shells.write(id, 'user-1', Buffer.from('ls'));
    await shells.onModuleDestroy();
    expect(shells.read(id, 'user-1').closed).toBe(true);
    expect(() => shells.write(id, 'user-1', Buffer.from('x'))).toThrow(
      'This shell has ended',
    );
    expect(calls).toEqual(['open 400x5', 'write ls', 'end']);
  });

  it('counts those being opened, and ends one that opens as the API stops', async () => {
    const shells = new ShellSessions({ maxSessions: 1 });
    const { calls, connect } = terminal();
    let go!: () => void;
    const slow = new Promise<void>((resolve) => (go = resolve));
    const size = { cols: 120, rows: 32 };
    const first = shells.start('user-1', size, async (checked, on) => {
      await slow;
      return connect(checked, on);
    });
    await expect(shells.start('user-1', size, connect)).rejects.toThrow(
      'Too many shells are open',
    );
    await shells.onModuleDestroy();
    go();
    expect(shells.read(await first, 'user-1').closed).toBe(true);
    expect(calls).toEqual(['open 120x32', 'end']);
  });

  it('that fails to open leaves room for the next', async () => {
    const shells = new ShellSessions({ maxSessions: 1 });
    const size = { cols: 120, rows: 32 };
    await expect(
      shells.start('user-1', size, () => Promise.reject(new Error('no'))),
    ).rejects.toThrow('no');
    await shells.start('user-1', size, terminal().connect);
    shells.closeAll();
  });
});
