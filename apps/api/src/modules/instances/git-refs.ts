// A repository's branches, read from a git server's ref advertisement: what
// `git-upload-pack` sends first over SSH, and what smart HTTP answers to
// `<url>/info/refs?service=git-upload-pack` (git's protocol v0, which every
// server speaks). The reply is a run of pkt-lines: four hex digits giving the
// line's length, those four included, then the line; `0000` is a flush.
// Over HTTP a `# service=git-upload-pack` line and a flush come first. Then
// one line per ref, `<object id> <name>`, the first with the server's
// capabilities after a NUL, `symref=HEAD:refs/heads/<default>` among them;
// a flush ends the refs.
import { isBranchName } from './git.js';

/** The most branch names a listing returns; `truncated` says when there were more. */
export const MAX_BRANCHES = 500;

/**
 * The most of a reply read. Refs come sorted by name, so the branches come
 * before tags and pull request refs; a reply cut here is complete as far as
 * branches go once it reached a ref after `refs/heads/`.
 */
export const MAX_ADVERTISEMENT_BYTES = 8 * 1024 * 1024;

export interface BranchListing {
  /** Branch names, sorted, at most MAX_BRANCHES. */
  branches: string[];
  /** The branch the advertised HEAD points to, or null. */
  defaultBranch: string | null;
  /** True when the repository has more branches than `branches` holds. */
  truncated: boolean;
}

/** A reply that isn't a ref advertisement, or one the server ended with an error. */
export class AdvertisementError extends Error {
  override name = 'AdvertisementError';
}

const REF_LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+)$/;
const ZERO_ID = /^0+$/;
const HEADS = 'refs/heads/';
const MAX_PKT = 65520;

/** Reads an advertisement as it arrives: `push` each chunk until it returns true. */
export class RefAdvertisement {
  private pending: Buffer = Buffer.alloc(0);
  private stage: 'service' | 'header' | 'refs' | 'done';
  private first = true;
  private bytes = 0;
  private readonly heads = new Map<string, string>();
  private headId: string | null = null;
  private headTarget: string | null = null;
  /** A ref after every `refs/heads/…` was seen. */
  private pastHeads = false;
  /** Cut at MAX_ADVERTISEMENT_BYTES before reaching past the branches. */
  private cut = false;

  /** `http`: the reply starts with smart HTTP's service line. */
  constructor(http: boolean) {
    this.stage = http ? 'service' : 'refs';
  }

  get done(): boolean {
    return this.stage === 'done';
  }

  /** Takes the next chunk. True once the refs ended: the rest needn't be read. */
  push(chunk: Buffer): boolean {
    if (this.done) return true;
    this.bytes += chunk.length;
    const data = this.pending.length
      ? Buffer.concat([this.pending, chunk])
      : chunk;
    let at = 0;
    while (!this.done && data.length - at >= 4) {
      const size = pktLength(data, at);
      if (size === 0) {
        this.flush();
        at += 4;
        continue;
      }
      if (data.length - at < size) break;
      const line = data.toString('utf8', at + 4, at + size);
      this.line(line.endsWith('\n') ? line.slice(0, -1) : line);
      at += size;
    }
    this.pending = data.subarray(at);
    if (!this.done && this.bytes > MAX_ADVERTISEMENT_BYTES) {
      this.cut = !this.pastHeads;
      this.stage = 'done';
    }
    return this.done;
  }

  /** The branches. Call once `push` returned true. */
  listing(): BranchListing {
    if (!this.done) throw new AdvertisementError('The reply ended early');
    const names = [...this.heads.keys()].sort();
    const target = this.headTarget?.startsWith(HEADS)
      ? this.headTarget.slice(HEADS.length)
      : null;
    // A HEAD pointing to a branch that has no commit yet isn't a default.
    let defaultBranch =
      target && isBranchName(target) && (this.heads.has(target) || this.cut)
        ? target
        : null;
    // A server without the symref capability: the branch at HEAD's commit.
    if (!defaultBranch && !this.headTarget && this.headId)
      defaultBranch =
        names.find((name) => this.heads.get(name) === this.headId) ?? null;
    return {
      branches: names.slice(0, MAX_BRANCHES),
      defaultBranch,
      truncated: this.cut || names.length > MAX_BRANCHES,
    };
  }

  private flush() {
    if (this.stage === 'service')
      throw new AdvertisementError('Expected the service line');
    // Over HTTP, the flush after the header; then the flush that ends the refs.
    this.stage = this.stage === 'header' ? 'refs' : 'done';
  }

  private line(line: string) {
    if (line.startsWith('ERR '))
      throw new AdvertisementError('The server refused the request');
    if (this.stage === 'service') {
      if (line !== '# service=git-upload-pack')
        throw new AdvertisementError('Expected the service line');
      this.stage = 'header';
      return;
    }
    if (this.stage === 'header') return; // more header lines, up to the flush
    if (this.first && line === 'version 1') return;
    const [ref, capabilities] = this.first
      ? splitOnce(line, '\0')
      : [line, null];
    this.first = false;
    const match = REF_LINE.exec(ref);
    if (!match) throw new AdvertisementError('Not a ref line');
    const [, id, name] = match;
    if (capabilities !== null) {
      const symref = capabilities
        .split(' ')
        .find((c) => c.startsWith('symref=HEAD:'));
      if (symref) this.headTarget = symref.slice('symref=HEAD:'.length);
    }
    if (name === 'capabilities^{}' && ZERO_ID.test(id)) return; // an empty repository
    if (name === 'HEAD') {
      this.headId = id;
      return;
    }
    if (name.startsWith(HEADS)) {
      const branch = name.slice(HEADS.length);
      // Names Zillsh couldn't deploy anyway (isBranchName) aren't offered.
      if (isBranchName(branch)) this.heads.set(branch, id);
    } else if (name > HEADS) this.pastHeads = true;
  }
}

/** A pkt-line's length; throws for one git's protocol v0 never sends. */
function pktLength(data: Buffer, at: number): number {
  const hex = data.toString('latin1', at, at + 4);
  if (!/^[0-9a-fA-F]{4}$/.test(hex))
    throw new AdvertisementError('Not a pkt-line');
  const size = Number.parseInt(hex, 16);
  if (size !== 0 && (size <= 4 || size > MAX_PKT))
    throw new AdvertisementError('Not a pkt-line');
  return size;
}

function splitOnce(text: string, separator: string): [string, string | null] {
  const at = text.indexOf(separator);
  return at < 0 ? [text, null] : [text.slice(0, at), text.slice(at + 1)];
}

/** Why a listing failed. Each message says what to do, and never holds a key, a URL or the server's words. */
export const LISTING_PROBLEMS = {
  unreadable:
    "Zillsh can't read this repository. Add the deploy key to it, then try again.",
  not_found: "The repository wasn't found.",
  timeout: "The git host didn't answer in 10 seconds.",
  private_https:
    "Zillsh can't read this repository over HTTPS. Attach it with its SSH address and a deploy key.",
  private_address:
    "Zillsh doesn't read HTTPS repositories on private addresses. Attach it with its SSH address.",
  unreachable: "The git host couldn't be reached. Try again later.",
} as const;
export type ListingProblem = keyof typeof LISTING_PROBLEMS;

export class ListingError extends Error {
  override name = 'ListingError';
  constructor(readonly problem: ListingProblem) {
    super(LISTING_PROBLEMS[problem]);
  }
}
