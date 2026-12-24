// Interactive shells on instances, for the web shell: `ssh -tt` to the
// server, then a login shell as the instance's own user through sudo, never
// as root. Output is kept (the last 1 MB) so a reader can catch up from an
// offset; input is written as it arrives.
import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Target } from '../ansible/ansible-runner.js';
import { type SshFiles, shellQuote, sshFiles } from './ssh-files.js';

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

interface Session {
  ownerId: string;
  child: ChildProcess;
  files: SshFiles;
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
    size = { cols: 120, rows: 32 },
  ): Promise<string> {
    if (!INSTANCE_ID.test(instanceId))
      throw new ShellSessionError('Invalid instance id');
    const cols = Math.min(Math.max(Math.trunc(size.cols), 20), 400);
    const rows = Math.min(Math.max(Math.trunc(size.rows), 5), 200);
    if (this.openCount() >= this.options.maxSessions)
      throw new ShellSessionError('Too many shells are open; close one first');

    const files = await sshFiles(target, ['-tt']);
    const remote = `stty cols ${cols} rows ${rows}; exec sudo -iu ${shellQuote(`zill_${instanceId}`)}`;
    const child = this.spawn('ssh', [...files.args, remote], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    });
    const id = randomUUID();
    const now = Date.now();
    const session: Session = {
      ownerId,
      child,
      files,
      chunks: [],
      start: 0,
      end: 0,
      lastInput: now,
      openedAt: now,
      closed: false,
      closedAt: 0,
      listeners: new Set(),
    };
    const onData = (chunk: Buffer) => this.append(session, chunk);
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('close', () => void this.finish(session));
    child.on('error', () => void this.finish(session));
    // Input still on its way to an ssh that has ended fails here (EPIPE). The
    // shell's end is the child's `close`: this error only needs a listener.
    child.stdin?.on('error', () => undefined);
    this.sessions.set(id, session);
    return id;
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
    s.child.stdin?.write(data);
  }

  close(id: string, ownerId: string): void {
    const s = this.get(id, ownerId);
    s.child.kill('SIGTERM');
  }

  closeAll(): void {
    clearInterval(this.timer);
    for (const s of this.sessions.values()) s.child.kill('SIGTERM');
  }

  /** Nest calls this when the API stops: no shell outlives it. */
  onModuleDestroy(): void {
    this.closeAll();
  }

  private get(id: string, ownerId: string): Session {
    const s = this.sessions.get(id);
    // Someone else's session looks the same as one that does not exist.
    if (!s || s.ownerId !== ownerId)
      throw new ShellSessionError('Shell not found');
    return s;
  }

  private append(s: Session, chunk: Buffer) {
    s.chunks.push(chunk);
    s.end += chunk.length;
    while (s.end - s.start > KEEP_BYTES && s.chunks.length > 1)
      s.start += s.chunks.shift()!.length;
    for (const l of s.listeners) l.onData(chunk, s.end);
  }

  private async finish(s: Session) {
    if (s.closed) return;
    s.closed = true;
    s.closedAt = Date.now();
    for (const l of s.listeners) l.onClose();
    s.listeners.clear();
    await s.files.cleanup();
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
        s.child.kill('SIGTERM');
    }
  }

  private openCount() {
    let n = 0;
    for (const s of this.sessions.values()) if (!s.closed) n++;
    return n;
  }
}
