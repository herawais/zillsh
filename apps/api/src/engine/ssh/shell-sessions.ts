// Interactive shells on instances, for the web shell: `ssh -tt` to the
// server, then a login shell as the instance's own user through sudo, never
// as root. In the cluster, a shell in one of its pods (InstancePods.shell).
// Output is kept (the last 1 MB) so a reader can catch up from an offset;
// input is written as it arrives.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Target } from '../ansible/ansible-runner.js';
import { shellQuote, sshFiles } from './ssh-files.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;
const KEEP_BYTES = 1024 * 1024;
const KEEP_CLOSED_MS = 60_000;

export interface ShellOptions {
  idleMs: number;
  maxMs: number;
  maxSessions: number;
  checkEveryMs: number;
}

const DEFAULTS: ShellOptions = {
  idleMs: 15 * 60_000,
  maxMs: 2 * 60 * 60_000,
  maxSessions: 20,
  checkEveryMs: 30_000,
};

/** `end` is the offset just past `chunk`: where a reader that reconnects should resume. */
type Listener = {
  onData: (chunk: Buffer, end: number) => void;
  onClose: () => void;
};

/** What a session is around: ssh to a server, or a command in a pod. */
export interface Terminal {
  write(data: Buffer): void;
  /** Ends the shell; `onEnd` follows. */
  end(): Promise<void>;
}

export interface TerminalEvents {
  onData: (chunk: Buffer) => void;
  /** The shell has ended. May be called again. */
  onEnd: () => void;
}

export interface ShellSize {
  cols: number;
  rows: number;
}

interface Session {
  ownerId: string;
  terminal: Terminal;
  chunks: Buffer[];
  /** The offset of chunks[0] in everything the session has written. */
  start: number;
  end: number;
  lastInput: number;
  openedAt: number;
  closed: boolean;
  closedAt: number;
  listeners: Set<Listener>;
}

export class ShellSessionError extends Error {}

export class ShellSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly options: ShellOptions;
  private readonly timer: NodeJS.Timeout;
  /** Being opened: they count among those that are open. */
  private opening = 0;
  private stopped = false;

  constructor(
    options: Partial<ShellOptions> = {},
    private readonly spawn: typeof nodeSpawn = nodeSpawn,
  ) {
    this.options = { ...DEFAULTS, ...options };
    this.timer = setInterval(() => this.expire(), this.options.checkEveryMs);
    this.timer.unref();
  }

  async open(
    target: Target,
    instanceId: string,
    ownerId: string,
    size: ShellSize = { cols: 120, rows: 32 },
  ): Promise<string> {
    if (!INSTANCE_ID.test(instanceId))
      throw new ShellSessionError('Invalid instance id');
    return this.start(ownerId, size, async ({ cols, rows }, on) => {
      const files = await sshFiles(target, ['-tt']);
      const remote = `stty cols ${cols} rows ${rows}; exec sudo -iu ${shellQuote(`zill_${instanceId}`)}`;
      const child = this.spawn('ssh', [...files.args, remote], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      });
      const ended = () => {
        on.onEnd();
        void files.cleanup();
      };
      child.stdout?.on('data', on.onData);
      child.stderr?.on('data', on.onData);
      child.on('close', ended);
      child.on('error', ended);
      // Input still on its way to an ssh that has ended fails here (EPIPE). The
      // shell's end is the child's `close`: this error only needs a listener.
      child.stdin?.on('error', () => undefined);
      return {
        write: (data) => void child.stdin?.write(data),
        end: () => Promise.resolve(void child.kill('SIGTERM')),
      };
    });
  }

  /** A session around the terminal that `connect` opens, at the size it is given. */
  async start(
    ownerId: string,
    size: ShellSize,
    connect: (size: ShellSize, on: TerminalEvents) => Promise<Terminal>,
  ): Promise<string> {
    if (this.openCount() + this.opening >= this.options.maxSessions)
      throw new ShellSessionError('Too many shells are open; close one first');
    const now = Date.now();
    const session: Omit<Session, 'terminal'> = {
      ownerId,
      chunks: [],
      start: 0,
      end: 0,
      lastInput: now,
      openedAt: now,
      closed: false,
      closedAt: 0,
      listeners: new Set(),
    };
    this.opening++;
    try {
      const terminal = await connect(
        {
          cols: Math.min(Math.max(Math.trunc(size.cols), 20), 400),
          rows: Math.min(Math.max(Math.trunc(size.rows), 5), 200),
        },
        {
          onData: (chunk) => this.append(session, chunk),
          onEnd: () => this.finish(session),
        },
      );
      const id = randomUUID();
      this.sessions.set(id, Object.assign(session, { terminal }));
      // The API stopped meanwhile: no shell outlives it.
      if (this.stopped) await terminal.end();
      return id;
    } finally {
      this.opening--;
    }
  }

  /** Output from `offset` (or the oldest kept byte), and where to read next. */
  read(
    id: string,
    ownerId: string,
    offset = 0,
  ): { data: Buffer; next: number; closed: boolean } {
    const s = this.get(id, ownerId);
    const from = Math.max(offset, s.start);
    const all = Buffer.concat(s.chunks);
    return {
      data: all.subarray(from - s.start),
      next: s.end,
      closed: s.closed,
    };
  }

  /** Calls `onData` with output from `offset`, then with everything new, until closed. */
  subscribe(
    id: string,
    ownerId: string,
    offset: number,
    listener: Listener,
  ): () => void {
    const s = this.get(id, ownerId);
    const backlog = this.read(id, ownerId, offset);
    if (backlog.data.length) listener.onData(backlog.data, backlog.next);
    if (s.closed) {
      listener.onClose();
      return () => {};
    }
    s.listeners.add(listener);
    return () => s.listeners.delete(listener);
  }

  write(id: string, ownerId: string, data: Buffer): void {
    const s = this.get(id, ownerId);
    if (s.closed) throw new ShellSessionError('This shell has ended');
    s.lastInput = Date.now();
    s.terminal.write(data);
  }

  close(id: string, ownerId: string): void {
    const s = this.get(id, ownerId);
    void s.terminal.end();
  }

  closeAll(): void {
    void this.endAll();
  }

  /** Nest calls this when the API stops: no shell outlives it. */
  onModuleDestroy(): Promise<void> {
    return this.endAll();
  }

  private async endAll(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await Promise.all(
      [...this.sessions.values()]
        .filter((s) => !s.closed)
        .map((s) => s.terminal.end()),
    );
  }

  private get(id: string, ownerId: string): Session {
    const s = this.sessions.get(id);
    // Someone else's session looks the same as one that does not exist.
    if (!s || s.ownerId !== ownerId)
      throw new ShellSessionError('Shell not found');
    return s;
  }

  private append(s: Omit<Session, 'terminal'>, chunk: Buffer) {
    s.chunks.push(chunk);
    s.end += chunk.length;
    while (s.end - s.start > KEEP_BYTES && s.chunks.length > 1)
      s.start += s.chunks.shift()!.length;
    for (const l of s.listeners) l.onData(chunk, s.end);
  }

  private finish(s: Omit<Session, 'terminal'>) {
    if (s.closed) return;
    s.closed = true;
    s.closedAt = Date.now();
    for (const l of s.listeners) l.onClose();
    s.listeners.clear();
  }

  private expire() {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (s.closed) {
        // Keep a closed session a minute, so a reader can see that it ended.
        if (now - s.closedAt > KEEP_CLOSED_MS) this.sessions.delete(id);
        continue;
      }
      if (
        now - s.lastInput > this.options.idleMs ||
        now - s.openedAt > this.options.maxMs
      )
        void s.terminal.end();
    }
  }

  private openCount() {
    let n = 0;
    for (const s of this.sessions.values()) if (!s.closed) n++;
    return n;
  }
}
