// Zillsh's own update (decision 0012, M20 points 3 to 5). The API checks for
// the newest release once a day, and lets the first account ask for it. The
// host updater, which runs as root, does the update: the API and the updater
// meet only through its folder, ZILL_UPDATE_DIR, where the API writes
// request.json and reads status.json. The check's result lives in memory.
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  access,
  link,
  lstat,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import { isFirstAccount } from '../users/first-account.js';
import { APP_DIR, readBuildInfo } from './about.service.js';
import {
  UPDATER_STATES,
  type UpdaterState,
  type UpdaterStatusDto,
  type ZillshUpdateDto,
  type ZillshUpdateRequestDto,
} from './dto.js';
import {
  checkableUrl,
  failureReason,
  isNewer,
  listReleases,
  loggableUrl,
  newestRelease,
} from './releases.js';

/** The first check, this long after the API starts. */
export const FIRST_CHECK_MS = 60_000;
/** Then one a day. */
export const CHECK_EVERY_MS = 24 * 60 * 60_000;

const REQUEST = 'request.json';
const STATUS = 'status.json';

export const NO_UPDATER =
  "This install can't update itself from the dashboard: it has no updater. Run Zillsh's installer again on its server to update it";
export const ON_KUBERNETES =
  "Zillsh runs on Kubernetes, so it can't be updated from the dashboard. Update it with helm upgrade";
export const WAITING =
  "An update was asked for already, and the updater hasn't started it yet";

/** What a request is judged on. Versions are vX.Y.Z. */
export interface RequestFacts {
  /** The user is the first account. */
  first: boolean;
  /** Zillsh runs on Kubernetes, where helm upgrade updates it (decision 0016). */
  kubernetes: boolean;
  /** The updater's folder exists and the API can write to it. */
  updatable: boolean;
  status: UpdaterStatusDto | null;
  /** A request.json is there, which the updater hasn't taken yet. */
  waiting: boolean;
  /** The newest release the last check found. */
  latest: string | null;
  running: string;
  /** The version asked for. */
  version: string;
  /** Now, for how long a running update has run. */
  now: Date;
}

/**
 * Longer than the updater may run: systemd stops zillsh-update.service after
 * 2 h (TimeoutStartSec), which leaves status.json saying running. Past this,
 * the status no longer blocks a new request.
 */
export const UPDATE_STALE_MS = 3 * 60 * 60 * 1000;

/** Whether a running update started too long ago to still be running, or when its start is unknown. */
export function stale(startedAt: string | null, now: Date): boolean {
  const started = startedAt === null ? NaN : Date.parse(startedAt);
  return Number.isNaN(started) || now.getTime() - started > UPDATE_STALE_MS;
}

/** Why a request is refused, or null. The first account is asked first, so no one else learns more. */
export function refusal(facts: RequestFacts): HttpException | null {
  const { status, latest, running, version } = facts;
  if (!facts.first)
    return new ForbiddenException(
      'Only the first account, the one setup made, may update Zillsh',
    );
  if (facts.kubernetes) return new ConflictException(ON_KUBERNETES);
  if (!facts.updatable) return new ConflictException(NO_UPDATER);
  if (status?.state === 'running' && !stale(status.startedAt, facts.now))
    return new ConflictException(
      `An update${status.version ? ` to ${status.version}` : ''} is running: wait for it to end`,
    );
  if (facts.waiting) return new ConflictException(WAITING);
  if (latest === null)
    return new BadRequestException(
      "No release is known yet: the update check hasn't found one",
    );
  if (version !== latest)
    return new BadRequestException(
      `${version} is not the newest release, ${latest}`,
    );
  if (!isNewer(version, running))
    return new BadRequestException(
      `${version} is not newer than ${running}, which runs here`,
    );
  return null;
}

/** status.json's six fields, or null when it isn't the updater's. */
export function statusOf(json: unknown): UpdaterStatusDto | null {
  if (typeof json !== 'object' || json === null) return null;
  const record = json as Record<string, unknown>;
  const state = record.state as UpdaterState;
  if (!UPDATER_STATES.includes(state)) return null;
  const text = (key: string) => {
    const value = record[key];
    return typeof value === 'string' ? value : null;
  };
  return {
    state,
    version: text('version'),
    from: text('from'),
    startedAt: text('startedAt'),
    finishedAt: text('finishedAt'),
    message: text('message'),
  };
}

/**
 * Writes request.json whole: to a temp name in the folder, then linked to
 * its name, so the updater's path unit never sees half of it. Unlike a
 * rename, the link never replaces a request that is waiting: that is a 409.
 */
export async function writeRequest(
  dir: string,
  request: ZillshUpdateRequestDto,
): Promise<void> {
  const temp = join(dir, `${REQUEST}.${randomBytes(6).toString('hex')}`);
  const { version, requestedBy, requestedAt } = request;
  await writeFile(
    temp,
    `${JSON.stringify({ version, requestedBy, requestedAt })}\n`,
    { flag: 'wx', mode: 0o640 },
  );
  try {
    await link(temp, join(dir, REQUEST));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new ConflictException(WAITING);
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}

@Injectable()
export class UpdateService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UpdateService.name);
  private readonly kubernetes: boolean;
  /** The updater's folder. Never on Kubernetes, whatever ZILL_UPDATE_DIR says. */
  private readonly dir: string | undefined;
  /** Null when the check is off: ZILL_UPDATE_CHECK=off, or no http(s) ZILL_REPO_URL. */
  private readonly repo: URL | null;
  /** What the last successful check found. */
  private checked: { latest: string | null; checkedAt: Date } | null = null;
  private version?: Promise<string>;
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Membership)
    private readonly memberships: Repository<Membership>,
  ) {
    const config = loadConfig();
    this.kubernetes = config.mode === 'kubernetes';
    this.dir = this.kubernetes ? undefined : config.updateDir;
    this.repo = config.updateCheck ? checkableUrl(config.repoUrl) : null;
  }

  onApplicationBootstrap() {
    if (this.repo) this.next(FIRST_CHECK_MS);
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private next(ms: number) {
    if (this.stopped) return;
    this.timer = setTimeout(
      () => void this.check().then(() => this.next(CHECK_EVERY_MS)),
      ms,
    );
    this.timer.unref();
  }

  /**
   * Lists the repository's releases and keeps the newest, with when. A
   * failure is logged once, without the URL's credentials, and the last
   * result stays. Never rejects.
   */
  async check(): Promise<void> {
    if (!this.repo) return;
    try {
      const latest = newestRelease(await listReleases(this.repo));
      this.checked = { latest, checkedAt: new Date() };
    } catch (error) {
      this.logger.warn(
        `Could not check ${loggableUrl(this.repo)} for a newer release of Zillsh: ${failureReason(error)}. The last result stays.`,
      );
    }
  }

  async state(userId: string): Promise<ZillshUpdateDto> {
    const [version, first, manager, dir] = await Promise.all([
      this.running(),
      this.isFirstAccount(userId),
      this.memberships.existsBy({ userId, role: In(MANAGERS) }),
      this.updaterDir(),
    ]);
    const shown = first || manager;
    const checked = shown ? this.checked : null;
    return {
      version,
      latest: checked?.latest ?? null,
      checkedAt: checked?.checkedAt ?? null,
      updateAvailable: checked
        ? checked.latest !== null && isNewer(checked.latest, `v${version}`)
        : null,
      updatable: dir !== null,
      mayUpdate: first,
      status: shown ? await this.status() : null,
    };
  }

  async request(
    userId: string,
    version: string,
  ): Promise<ZillshUpdateRequestDto> {
    const first = await this.isFirstAccount(userId);
    const dir = first ? await this.updaterDir() : null;
    const refused = refusal({
      first,
      kubernetes: this.kubernetes,
      updatable: dir !== null,
      status: dir ? await this.status() : null,
      waiting: dir ? await exists(join(dir, REQUEST)) : false,
      latest: this.checked?.latest ?? null,
      running: `v${await this.running()}`,
      version,
      now: new Date(),
    });
    if (refused || !dir) throw refused ?? new ConflictException(NO_UPDATER);
    const request = {
      version,
      requestedBy: userId,
      requestedAt: new Date().toISOString(),
    };
    await writeRequest(dir, request);
    this.logger.log(`The first account asked for an update to ${version}`);
    return request;
  }

  /** The first account: the oldest account still there, the one setup made. */
  isFirstAccount(userId: string): Promise<boolean> {
    return isFirstAccount(this.dataSource, userId);
  }

  /** Zillsh's running version, About's: build-info.json's, or package.json's. */
  private running(): Promise<string> {
    return (this.version ??= readBuildInfo(APP_DIR).then(
      (build) => build.version,
    ));
  }

  /** The updater's folder, when it exists and the API can write to it. */
  private async updaterDir(): Promise<string | null> {
    if (!this.dir) return null;
    try {
      await access(this.dir, constants.W_OK | constants.X_OK);
      return (await stat(this.dir)).isDirectory() ? this.dir : null;
    } catch {
      return null;
    }
  }

  /** The updater's last status.json, or null. */
  private async status(): Promise<UpdaterStatusDto | null> {
    if (!this.dir) return null;
    try {
      return statusOf(
        JSON.parse(await readFile(join(this.dir, STATUS), 'utf8')),
      );
    } catch {
      return null;
    }
  }
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
