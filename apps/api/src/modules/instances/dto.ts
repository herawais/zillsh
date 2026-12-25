import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { ActorDto } from '../activity/dto.js';
import { BackupDto, BackupRepositoryDto } from '../backups/dto.js';
import { LoginLinksStateDto } from '../login-links/dto.js';
import type { RunStatus } from '../servers/entities.js';
import {
  CERTIFICATE_STATES,
  type CertificateState,
  CHALLENGES,
  type Challenge,
  CHECK_RESULTS,
  type CheckResult,
  DATABASE_MODES,
  type DatabaseMode,
  INSTANCE_STATUSES,
  type InstanceStatus,
  ODOO_VERSIONS,
  type OdooVersion,
  REPOSITORY_KINDS,
  type RepositoryKind,
  SETTINGS_STATUSES,
  type SettingsStatus,
  UPDATE_TRIGGERS,
  type Upgrade,
  type UpdateTrigger,
} from './entities.js';
import { GIT_URL } from './git.js';
import { MAX_BRANCHES } from './git-refs.js';
import { FILE_PATHS, type FilePath, MAX_FILE_BYTES } from './settings-files.js';
import { COUNTRY, INSTANCE_NAME, LANGUAGE } from './rules.js';
import { IsUpgrade } from './upgrade.js';

const INSTANCE_ID = /^[a-z0-9]{8}$/;
const RUN_STATUSES: RunStatus[] = ['queued', 'running', 'success', 'failed'];

const UPGRADE_SCHEMA = {
  oneOf: [
    { type: 'string', enum: ['none', 'all'] },
    { type: 'array', items: { type: 'string', pattern: '^[A-Za-z0-9_]+$' } },
  ],
  example: ['sale_custom'],
};

// ----- Requests -----

export class NewInstanceDto {
  @ApiProperty({
    example: 'shop',
    description:
      '2 to 32 characters: lowercase letters, digits and -, a letter first, not - last. Unique in the team; never changes',
  })
  @IsString()
  @Matches(INSTANCE_NAME, {
    message:
      'name must be 2 to 32 lowercase letters, digits and -, starting with a letter and not ending with -',
  })
  name: string;

  @ApiProperty({
    format: 'uuid',
    description: 'One of the team’s ready servers; never changes',
  })
  @IsUUID()
  serverId: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 1000,
    description:
      'Only for an instance in the cluster (400 with a server): the size of its volume, in GB, 10 when left out, for its filestore, sessions and last two releases (about 0.3 GB each). Never changes',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  volumeGb?: number;

  @ApiPropertyOptional({
    enum: ODOO_VERSIONS,
    description:
      'Never changes. Required, except with backupId, whose Odoo version it is: one that names another is 400. A backup that says none (GET …/backups/:backupId/instance has odooVersion null) needs it',
  })
  @ValidateIf(
    (o: NewInstanceDto) =>
      o.backupId === undefined || o.odooVersion !== undefined,
  )
  @IsIn(ODOO_VERSIONS)
  odooVersion?: OdooVersion;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "Start from one of the team's successful backups instead of a new database (decision 0015): its database and filestore, its repositories at its commits, and its odoo.conf lines and requirements.txt. Not with language, country or demo (400): its users and data are the backup's, and no admin password is made. Neutralized, its mail caught, unless production",
  })
  @IsOptional()
  @IsUUID()
  backupId?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'shop.example.com',
    description:
      "Its main domain, unique across Zillsh. Left out: <name>.<the team's base domain>, which the team must have. Later, domains are managed under /domains",
  })
  @IsOptional()
  @IsString()
  @MaxLength(253)
  domain?: string | null;

  @ApiPropertyOptional({
    default: false,
    description:
      'On: mail is sent, a backup runs daily, stricter rules apply. Off: mail is caught',
  })
  @IsOptional()
  @IsBoolean()
  production?: boolean;

  @ApiPropertyOptional({
    default: 'en_US',
    example: 'fr_BE',
    description: "An Odoo language code: the database's language",
  })
  @IsOptional()
  @IsString()
  @Matches(LANGUAGE, { message: 'language must be an Odoo language code' })
  language?: string;

  @ApiPropertyOptional({
    default: '',
    example: 'BE',
    description:
      "An ISO 3166 alpha-2 code: the main company's country and currency. Empty for none",
  })
  @IsOptional()
  @IsString()
  @Matches(COUNTRY, {
    message: 'country must be a two-letter country code, or empty',
  })
  country?: string;

  @ApiPropertyOptional({ default: false, description: "Load Odoo's demo data" })
  @IsOptional()
  @IsBoolean()
  demo?: boolean;
}

/** Domains are managed under /domains since T-084: `domain` is refused here. */
export class UpdateInstanceDto {
  @ApiPropertyOptional({
    description: 'Owners only. Queues an update',
  })
  @IsOptional()
  @IsBoolean()
  production?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "Owners and admins. The team's backup storage its backups go to, null to follow the team's default. Queues nothing; backups made before stay where they are",
  })
  @IsOptional()
  @IsUUID()
  backupStorageId?: string | null;
}

export class RemoveInstanceDto {
  @ApiPropertyOptional({
    example: 'shop',
    description:
      'Required to remove a production instance: its name, typed to confirm. Other instances need nothing',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  confirmName?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Keep the database: renamed zill_<id>_removed_<yyyymmdd>, owned by postgres, so no instance can use it. Its role is still dropped',
  })
  @IsOptional()
  @IsBoolean()
  keepDatabase?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      "Keep the filestore: moved to /opt/zill/removed/<id>-<yyyymmdd>/filestore, root's, mode 0700. The rest of the home is still deleted",
  })
  @IsOptional()
  @IsBoolean()
  keepFilestore?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      "Take a backup first, to the instance's backup storage (else the team's default), and remove only once it succeeded: if it fails, the instance stays as it was. 400 when there is no storage to go to, or with deleteBackups; 409 when that storage isn't ready, and no_database without a database. The dashboard defaults it on for Production; the API never does",
  })
  @IsOptional()
  @IsBoolean()
  finalBackup?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      "After a successful removal, delete the instance's backups from the team's storage, and their records. 400 with finalBackup",
  })
  @IsOptional()
  @IsBoolean()
  deleteBackups?: boolean;
}

export class InstancesQuery extends PageQuery {
  @ApiPropertyOptional({ enum: INSTANCE_STATUSES })
  @IsOptional()
  @IsIn(INSTANCE_STATUSES)
  status?: InstanceStatus;
}

/** A repository's choice of submodule keys, when attaching it and later. */
const SubmoduleKeyIds = (description: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: [String],
      format: 'uuid',
      maxItems: 100,
      description,
    }),
    IsOptional(),
    IsArray(),
    ArrayMaxSize(100),
    IsUUID(undefined, { each: true }),
  );

export class AttachRepositoryDto {
  @ApiProperty({
    example: 'git@github.com:acme/addons.git',
    description:
      "SSH (read with the repository's own deploy key) or HTTPS (public repositories)",
  })
  @IsString()
  @MaxLength(300)
  @Matches(GIT_URL, { message: 'url must be an SSH or HTTPS repository URL' })
  url: string;

  @ApiPropertyOptional({
    enum: REPOSITORY_KINDS,
    default: 'addons',
    description: 'At most one enterprise repository per instance',
  })
  @IsOptional()
  @IsIn(REPOSITORY_KINDS)
  kind?: RepositoryKind;

  @ApiPropertyOptional({
    example: 'main',
    description:
      "Default main. For enterprise, always the instance's Odoo version, its default",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  branch?: string;

  @ApiPropertyOptional({
    description: 'Default on, or off when the instance is production',
  })
  @IsOptional()
  @IsBoolean()
  updateOnPush?: boolean;

  @SubmoduleKeyIds(
    "The team's submodule keys it uses for its private submodules (decision 0018). Default none. 404 for one the team does not have",
  )
  submoduleKeyIds?: string[];
}

export class ChangeRepositoryDto {
  @ApiPropertyOptional({
    description:
      "Not for enterprise. Once the repository was deployed, queues an update that brings it to the new branch's head. Before, it queues nothing, as attaching doesn't",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  branch?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  updateOnPush?: boolean;

  @SubmoduleKeyIds(
    "All of the team's submodule keys it uses from now on, in place of those it chose before. 404 for one the team does not have. Queues nothing: the next update uses them",
  )
  submoduleKeyIds?: string[];
}

export class RepositoryOrderDto {
  @ApiProperty({
    type: [String],
    example: ['r4n8q2xd', 'm2k7c9wa'],
    description: "Every Addons repository's id, in the new order",
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids: string[];
}

export class UpdateNowDto {
  @ApiPropertyOptional({
    ...UPGRADE_SCHEMA,
    default: 'none',
    description:
      'none restarts only, all upgrades every module, a list upgrades those modules that are installed',
  })
  @IsOptional()
  @IsUpgrade()
  upgrade?: Upgrade;
}

export class CopyDto {
  @ApiProperty({
    example: 'k3x9m2pa',
    description:
      'Another instance of the team, on the same server, at the same Odoo version',
  })
  @IsString()
  @Matches(INSTANCE_ID, { message: 'fromInstanceId is not an instance id' })
  fromInstanceId: string;

  @ApiPropertyOptional({ ...UPGRADE_SCHEMA, default: 'all' })
  @IsOptional()
  @IsUpgrade()
  upgrade?: Upgrade;
}

export class UpdatesQuery extends PageQuery {
  @ApiPropertyOptional({
    enum: RUN_STATUSES,
    description: "The update's run status",
  })
  @IsOptional()
  @IsIn(RUN_STATUSES)
  status?: RunStatus;

  @ApiPropertyOptional({ enum: UPDATE_TRIGGERS })
  @IsOptional()
  @IsIn(UPDATE_TRIGGERS)
  trigger?: UpdateTrigger;
}

export const HISTORY_KINDS = ['update', 'backup', 'restore'] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export class HistoryQuery extends PageQuery {
  @ApiPropertyOptional({ enum: HISTORY_KINDS })
  @IsOptional()
  @IsIn(HISTORY_KINDS)
  kind?: HistoryKind;

  @ApiPropertyOptional({
    enum: RUN_STATUSES,
    description: "Its run's status; a backup's own, which follows its run",
  })
  @IsOptional()
  @IsIn(RUN_STATUSES)
  status?: RunStatus;
}

// ----- Responses -----

export class UpdateRepositoryDto {
  @ApiProperty({ example: 'r4n8q2xd' }) id: string;
  @ApiProperty({ example: 'acme/addons' }) name: string;
  @ApiProperty({ example: 'main' }) branch: string;

  @ApiProperty({
    description:
      "The full commit id it deployed; '' for the branch's head until the run reports it",
  })
  commit: string;

  @ApiProperty({ type: String, nullable: true }) commitMessage: string | null;
}

export class DuplicateDto {
  @ApiProperty({ example: 'sale_custom' }) module: string;

  @ApiProperty({
    type: [String],
    description:
      'The repositories that hold it, in addons path order: the first one’s copy is the one Odoo loads',
  })
  repositories: string[];
}

export class UpdateDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'k3x9m2pa' }) instanceId: string;
  @ApiProperty({ enum: UPDATE_TRIGGERS }) trigger: UpdateTrigger;
  @ApiProperty(UPGRADE_SCHEMA) upgrade: Upgrade;

  @ApiProperty({
    enum: DATABASE_MODES,
    description:
      "What it does to the database: create it (only base), keep it, copy another instance's, or restore a backup as a new instance's (decision 0015)",
  })
  database: DatabaseMode;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'For a copy: the source instance',
  })
  copyFromId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'For a restore: the backup it restores. Null once that backup is deleted',
  })
  backupId: string | null;

  @ApiProperty({
    type: [UpdateRepositoryDto],
    description:
      'What it deploys, in addons path order: set when it starts, with the commits once it succeeds',
  })
  repositories: UpdateRepositoryDto[];

  @ApiProperty({
    type: [DuplicateDto],
    description: 'Modules found in more than one repository',
  })
  duplicates: DuplicateDto[];

  @ApiProperty({
    type: [String],
    description: 'Modules of the upgrade list that are not installed',
  })
  skippedUpgrades: string[];

  @ApiProperty({ enum: RUN_STATUSES, description: "Its run's status" })
  status: RunStatus;

  @ApiProperty({ format: 'uuid' }) runId: string;
  @ApiProperty() createdAt: Date;
  @ApiProperty({ type: Date, nullable: true }) startedAt: Date | null;
  @ApiProperty({ type: Date, nullable: true }) finishedAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Install the Python packages',
    description:
      "The playbook task it is at, from its log. Only while it's running",
  })
  currentStep: string | null;
}

export class UpdateLogDto extends UpdateDto {
  @ApiProperty({ description: 'The log from logOffset on' })
  log: string;

  @ApiProperty({ description: "The whole log's length, the next logOffset" })
  logLength: number;
}

/** One row of an instance's History: an update, a backup or a restore. */
export class HistoryItemDto {
  @ApiProperty({ enum: HISTORY_KINDS }) kind: HistoryKind;

  @ApiProperty({
    format: 'uuid',
    description: "The update's, the backup's or the restore's id",
  })
  id: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Its run: GET /teams/:teamId/servers/:serverId/runs/:runId has its log. Null only for a backup whose run is gone',
  })
  runId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The server its run is on; null with runId',
  })
  serverId: string | null;

  @ApiProperty({
    enum: RUN_STATUSES,
    description: "Its run's status; a backup's own, which follows its run",
  })
  status: RunStatus;

  @ApiProperty() createdAt: Date;
  @ApiProperty({ type: Date, nullable: true }) startedAt: Date | null;
  @ApiProperty({ type: Date, nullable: true }) finishedAt: Date | null;

  @ApiProperty({
    type: ActorDto,
    nullable: true,
    description:
      'Who queued it. Null for pushes, the schedule and removed members',
  })
  actor: ActorDto | null;

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'An update, as the Updates list gives it; null for the others',
  })
  update: UpdateDto | null;

  @ApiProperty({
    type: BackupDto,
    nullable: true,
    description: 'A backup, as the Backups list gives it; null for the others',
  })
  backup: BackupDto | null;

  @ApiProperty({
    type: BackupDto,
    nullable: true,
    description:
      'A restore: the backup it restored, null once that backup is deleted. Null for the others',
  })
  restoredBackup: BackupDto | null;
}

export class LastBackupDto {
  @ApiProperty() at: Date;

  @ApiProperty({
    example: 'Backups',
    description: 'The name of the backup storage that holds it',
  })
  storage: string;
}

export class FirstRepositoryDto {
  @ApiProperty({ example: 'main' }) branch: string;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When an update last deployed it',
  })
  deployedAt: Date | null;
}

/** What this instance can do where it is. Everything, on a server. */
export class InstanceSupportsDto {
  @ApiProperty({
    description:
      'Back up, restore, start another instance from its backups, and a final backup',
  })
  backups: boolean;

  @ApiProperty({ description: 'Copy another instance into it' })
  copies: boolean;

  @ApiProperty({
    description:
      'Keep its database or its filestore when it is removed. Never in the cluster: take a final backup instead',
  })
  keepOnRemoval: boolean;

  @ApiProperty({
    description:
      'More domains than its main one, another main one, and HTTPS certificates',
  })
  domains: boolean;

  @ApiProperty({
    description:
      'Renew a certificate that a domain already has. Never in the cluster, where cert-manager renews by itself; for a domain without one, Renew still asks for it',
  })
  renewCertificates: boolean;

  @ApiProperty() logs: boolean;
  @ApiProperty({ description: 'Read the mail caught off production' })
  mail: boolean;
  @ApiProperty() shell: boolean;
  @ApiProperty({ description: 'CPU and memory' }) metrics: boolean;

  @ApiProperty({ description: 'The daily sizes of its database and filestore' })
  sizes: boolean;

  @ApiProperty({
    description:
      "Log in to its Odoo as one of its users. In the cluster only while the cluster's fileLocks is ok or slow",
  })
  loginLinks: boolean;
}

/** What an instance's card shows. */
export class InstanceDto {
  @ApiProperty({ example: 'k3x9m2pa' }) id: string;
  @ApiProperty({ example: 'shop' }) name: string;
  @ApiProperty({ enum: INSTANCE_STATUSES }) status: InstanceStatus;
  @ApiProperty() production: boolean;

  @ApiProperty({
    enum: ['community', 'enterprise'],
    description: 'enterprise when an Enterprise repository is attached',
  })
  edition: 'community' | 'enterprise';

  @ApiProperty({ format: 'uuid' }) serverId: string;
  @ApiProperty() serverName: string;
  @ApiProperty({ enum: ODOO_VERSIONS }) odooVersion: OdooVersion;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The main domain when it isn't <name>.<the team's base domain>, else null",
  })
  domain: string | null;

  @ApiProperty({
    example: 'shop.zill.test',
    description: 'The main domain',
  })
  hostname: string;

  @ApiProperty({
    example: 'https://shop.zill.test',
    description:
      "The main domain's URL: https once its certificate is issued, with Let's Encrypt on; http before",
  })
  url: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Memory in use, in bytes: the latest reading of the last 5 minutes',
  })
  memoryUsed: number | null;

  @ApiProperty({
    example: 2147483648,
    description: "The instance's memory limit, in bytes",
  })
  memoryLimit: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 12.5,
    description:
      "CPU used over the last 5 minutes, in % of the server's CPUs; null without two readings",
  })
  cpuPercent: number | null;

  @ApiProperty({
    type: LastBackupDto,
    nullable: true,
    description: 'Its latest successful backup',
  })
  lastBackup: LastBackupDto | null;

  @ApiProperty({
    type: FirstRepositoryDto,
    nullable: true,
    description: 'Its first repository in addons path order, null when none',
  })
  firstRepository: FirstRepositoryDto | null;

  @ApiProperty({
    type: InstanceSupportsDto,
    description: 'What works for this instance. What is false answers 409',
  })
  supports: InstanceSupportsDto;

  @ApiProperty({
    description:
      'Whether its CPU and memory can be read now. False in a cluster that has no metrics-server, or whose does not answer: then they are missing, not zero. Sizes need none. Always true on a server',
  })
  metricsAvailable: boolean;

  @ApiProperty() createdAt: Date;
}

export class InstanceDetailDto extends InstanceDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The size of its volume in the cluster, in GB; null on a server, whose disk it shares',
  })
  volumeGb: number | null;

  @ApiProperty({ example: 'en_US' }) language: string;
  @ApiProperty({ example: 'BE', description: "'' for none" }) country: string;
  @ApiProperty() demo: boolean;
  @ApiProperty({ enum: ['3.10', '3.12'] }) pythonVersion: '3.10' | '3.12';
  @ApiProperty({ example: 'zill_k3x9m2pa' }) database: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The backup storage it picked; null: it follows the team's default",
  })
  backupStorageId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Zillsh's lines of odoo.conf, the database manager password masked, as the last successful run reported them",
  })
  managedConf: string | null;

  @ApiProperty({
    type: LoginLinksStateDto,
    description:
      'Whether "Log in as…" can make a login link now, and if not, why (T-107)',
  })
  loginLinks: LoginLinksStateDto;

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'The latest successful update',
  })
  currentUpdate: UpdateDto | null;

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description:
      'The latest update, whatever its status: a failed one leaves a running instance running',
  })
  latestUpdate: UpdateDto | null;
}

export class CreatedInstanceDto {
  @ApiProperty({ type: InstanceDetailDto }) instance: InstanceDetailDto;

  @ApiProperty({
    type: UpdateDto,
    description:
      'The queued update that creates its database, or with backupId restores the backup (database `restore`)',
  })
  update: UpdateDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The password of the database's admin user. Shown only here, never stored. Null from a backup: its users and passwords are the backup's",
  })
  adminPassword: string | null;

  @ApiProperty({
    type: [BackupRepositoryDto],
    description:
      'From a backup: its repositories left out because no repository of the team has their SSH URL any more (`missing` true). Attach them afterwards. Empty otherwise',
  })
  missingRepositories: BackupRepositoryDto[];
}

export class InstanceChangeDto {
  @ApiProperty({ type: InstanceDetailDto }) instance: InstanceDetailDto;

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'The update the change queued, if any',
  })
  update: UpdateDto | null;
}

export class QueuedUpdateDto {
  @ApiProperty({ type: UpdateDto }) update: UpdateDto;

  @ApiPropertyOptional({
    description:
      "Only when this update creates the instance's database (no update created it yet): the new admin user's password. Shown only here, never stored",
  })
  adminPassword?: string;
}

export class RemovalDto {
  @ApiProperty({ format: 'uuid', description: 'The run removing it' })
  runId: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'With finalBackup: the backup taken first, listed with the others while it runs. Null without one',
  })
  backupId: string | null;
}

export class RepositoryDto {
  @ApiProperty({ example: 'r4n8q2xd' }) id: string;
  @ApiProperty({ example: 'k3x9m2pa' }) instanceId: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: '1, 2, … among Addons repositories; null for Enterprise',
  })
  position: number | null;

  @ApiProperty({ enum: REPOSITORY_KINDS }) kind: RepositoryKind;
  @ApiProperty() url: string;
  @ApiProperty({ example: 'acme/addons' }) name: string;
  @ApiProperty({ example: 'main' }) branch: string;

  @ApiProperty({
    description:
      'Add it to the repository as a read-only deploy key. Not used for HTTPS URLs',
  })
  deployKey: string;

  @ApiProperty({
    description:
      "The push webhook's URL (content type application/json, push events only)",
  })
  webhookUrl: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The webhook's secret: for owners and admins, null for developers",
  })
  webhookSecret: string | null;

  @ApiProperty() updateOnPush: boolean;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: "The team's submodule keys it uses",
  })
  submoduleKeyIds: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What the last update that included it deployed; null before',
  })
  deployedCommit: string | null;

  @ApiProperty({ type: String, nullable: true }) deployedMessage: string | null;
  @ApiProperty({ type: Date, nullable: true }) deployedAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The commit the next update brings it to; null for its branch's head. The deployed commit when nothing waits",
  })
  target: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'tabulate==0.9.0',
    description:
      'Its requirements.txt at the last update that included it, as text (show it as text, never markup): "" when it has none, null before',
  })
  requirements: string | null;

  @ApiProperty() createdAt: Date;
}

export class AttachedRepositoryDto extends RepositoryDto {
  @ApiProperty({ description: "The webhook's secret" })
  declare webhookSecret: string;
}

export class RepositoryChangeDto {
  @ApiProperty({ type: RepositoryDto }) repository: RepositoryDto;

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'The update a branch change queued, if any',
  })
  update: UpdateDto | null;
}

export class RepositoryOrderResultDto {
  @ApiProperty({ type: [RepositoryDto] }) repositories: RepositoryDto[];

  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'The update the new order queued; null when it did not change',
  })
  update: UpdateDto | null;
}

export class DetachedDto {
  @ApiProperty({
    type: UpdateDto,
    nullable: true,
    description: 'The update that deletes it from the server, if any',
  })
  update: UpdateDto | null;
}

export class BranchesQuery {
  @ApiProperty({
    example: 'https://github.com/OCA/web.git',
    description: 'A public HTTPS repository, not attached yet',
  })
  @IsString()
  @MaxLength(300)
  @Matches(GIT_URL, { message: 'url must be a repository URL' })
  @Matches(/^https:\/\//, { message: 'url must be an HTTPS repository URL' })
  url: string;
}

export class BranchesDto {
  @ApiProperty({
    type: [String],
    example: ['17.0', 'main'],
    description: `Branch names (refs/heads), sorted, at most ${MAX_BRANCHES}. Names Zillsh couldn't deploy are left out`,
  })
  branches: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'main',
    description: "The branch the repository's HEAD points to",
  })
  defaultBranch: string | null;

  @ApiProperty({
    description: `True when the repository has more branches than the ${MAX_BRANCHES} listed`,
  })
  truncated: boolean;
}

export class WebhookResultDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The update the push queued or joined; null when ignored',
  })
  updateId: string | null;
}

// ----- Settings files (T-068) -----

export class SaveSettingsDto {
  @ApiProperty({
    example: '; Two workers\nworkers = 2\n',
    description:
      "The whole file: odoo.conf's own lines (key = value, comments and blank lines), or requirements.txt. At most 64 KB",
  })
  @IsString()
  @MaxLength(MAX_FILE_BYTES)
  text: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The applied version the edit started from: the file's versionId, null while it has none. Any other answers 409, so two editors never overwrite each other",
  })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  basedOn: string | null;
}

export class SettingsVersionsQuery extends OmitType(PageQuery, [
  'q',
] as const) {}

export class SettingsProblemDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3,
    description:
      "The line of the text, from 1 (Zillsh's managed lines not counted); null for the whole file",
  })
  line: number | null;

  @ApiPropertyOptional({ example: 'workers' }) key?: string;

  @ApiProperty({
    example: 'workers must be a whole number of 0 or more',
    description: 'Never repeats a value',
  })
  message: string;
}

export class SettingsRefusedDto {
  @ApiProperty({ example: 400 }) statusCode: number;
  @ApiProperty({ example: 'Bad Request' }) error: string;

  @ApiProperty({
    type: [String],
    example: ['Line 3: workers must be a whole number of 0 or more'],
    description: 'Each problem as a sentence, its line first',
  })
  message: string[];

  @ApiProperty({
    type: [SettingsProblemDto],
    description: 'The first 100 problems, then one telling how many more',
  })
  errors: SettingsProblemDto[];
}

export class PendingVersionDto {
  @ApiProperty({ format: 'uuid' }) versionId: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The instance_configure run applying it: its log is the server's run",
  })
  runId: string | null;
}

export class FailedVersionDto extends PendingVersionDto {
  @ApiProperty({
    example:
      'Odoo did not answer on port 8100 with the new settings. The previous settings were restored and Odoo answers again. …',
    description: "The run's failure, as the playbook reported it",
  })
  error: string;
}

export class RepositoryRequirementsDto {
  @ApiProperty({ example: 'r4n8q2xd' }) id: string;
  @ApiProperty({ example: 'acme/addons' }) name: string;
  @ApiProperty({ enum: REPOSITORY_KINDS }) kind: RepositoryKind;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'tabulate==0.9.0',
    description:
      'Its requirements.txt at the last update that included it, as text (never markup): "" when it has none, null before',
  })
  requirements: string | null;
}

export class SettingsFileDto {
  @ApiProperty({ enum: Object.keys(FILE_PATHS) }) kind: FilePath;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "odoo-conf: Zillsh's lines of odoo.conf as the last run reported them, secrets masked; shown locked above the text. Without the workers line when the text sets workers. Null for requirements, and before the first update",
  })
  managed: string | null;

  @ApiProperty({
    example: 'workers = 2\n',
    description:
      "The current file: the latest applied version's text, '' before the first. For developers, odoo-conf values whose key contains pass, secret, token or key read ********",
  })
  text: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The applied version: send it back as basedOn. Null before the first',
  })
  versionId: string | null;

  @ApiProperty({
    type: PendingVersionDto,
    nullable: true,
    description: 'A version being applied: the instance restarts with it',
  })
  pending: PendingVersionDto | null;

  @ApiProperty({
    type: FailedVersionDto,
    nullable: true,
    description:
      'The latest failed version, if newer than the applied one: the applied file is still in place',
  })
  lastFailed: FailedVersionDto | null;

  @ApiProperty({
    type: [RepositoryRequirementsDto],
    nullable: true,
    description:
      "requirements: each attached repository's own requirements.txt, in addons path order, read-only. Null for odoo-conf",
  })
  repositories: RepositoryRequirementsDto[] | null;
}

export class SettingsVersionDto {
  @ApiProperty({ format: 'uuid' }) id: string;

  @ApiProperty({
    enum: SETTINGS_STATUSES,
    description: 'pending while its run applies it',
  })
  status: SettingsStatus;

  @ApiProperty({
    description:
      'The whole file. For developers, odoo-conf values whose key contains pass, secret, token or key read ********',
  })
  text: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  runId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why its run failed, for a failed version; otherwise null',
  })
  error: string | null;

  @ApiProperty({
    type: ActorDto,
    nullable: true,
    description: 'Null once that user is deleted',
  })
  createdBy: ActorDto | null;

  @ApiProperty() createdAt: Date;
}

export class SavedSettingsDto {
  @ApiProperty({
    type: SettingsVersionDto,
    nullable: true,
    description:
      'The new pending version (202); null when the text is unchanged (200)',
  })
  version: SettingsVersionDto | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The instance_configure run that applies it; null when unchanged',
  })
  runId: string | null;
}

/**
 * Why a settings save or a restart answers 409: `conflict`, the file changed
 * since the editor loaded it (a stale basedOn); `no_database`, no update has
 * created the database yet; `busy`, a run is active on the instance;
 * `removing`, it is being removed; `server_not_ready`, its server is `new`
 * (its connection was edited, and it waits for a bootstrap); `stopped`
 * (T-089), the instance is stopped: start it first; `not_ready` (T-107), a
 * login link before odoo.conf has the login lines.
 */
export const CONFLICT_CODES = [
  'conflict',
  'no_database',
  'busy',
  'removing',
  'server_not_ready',
  'stopped',
  'not_ready',
] as const;
export type ConflictCode = (typeof CONFLICT_CODES)[number];

export class InstanceConflictDto {
  @ApiProperty({ example: 409 }) statusCode: number;
  @ApiProperty({ example: 'Conflict' }) error: string;

  @ApiProperty({
    example: 'Something is running on this instance: save once it finishes',
  })
  message: string;

  @ApiProperty({
    enum: CONFLICT_CODES,
    description:
      'conflict: the file changed since it was loaded (a stale basedOn). no_database: no update has created the database yet. busy: a run is active on the instance. removing: it is being removed. server_not_ready: its server is new, waiting for a bootstrap after its connection changed. stopped: the instance is stopped, start it first. not_ready: a login link before odoo.conf has the login lines, until the next deploy or restart',
  })
  code: ConflictCode;
}

export class RestartDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The instance_configure run that restarts Odoo with its applied settings',
  })
  runId: string;
}

export class StopStartDto {
  @ApiProperty({
    format: 'uuid',
    description:
      "The instance_stop or instance_start run: its log is the server's run",
  })
  runId: string;
}

// ----- The database (T-089) -----

export class InstanceSizeDto {
  @ApiProperty({
    format: 'date',
    example: '2026-12-13',
    description: "The reading's day, in UTC",
  })
  day: string;

  @ApiProperty({
    example: 2463918,
    description: "The database's size in bytes (pg_database_size)",
  })
  databaseBytes: number;

  @ApiProperty({
    example: 5120731,
    description: "The filestore's size in bytes (du -sb)",
  })
  filestoreBytes: number;
}

export class DatabaseDto {
  @ApiProperty({ example: 'zill_k3x9m2pa' }) name: string;

  @ApiProperty({
    example: 'zill_k3x9m2pa',
    description: "The Postgres role that owns it: the instance's Linux user",
  })
  role: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '16',
    description:
      "The server's Postgres major version, as its bootstrap reported it; null before one",
  })
  postgresVersion: string | null;

  @ApiProperty({
    example: 'local socket',
    description:
      "Postgres answers on the local socket only; in the cluster, the Service of the instances' Postgres",
  })
  host: string;

  @ApiProperty({ example: 5432 }) port: number;

  @ApiProperty({
    example: 'sudo -u zill_k3x9m2pa psql zill_k3x9m2pa',
    description:
      'Connects to it over SSH as the management user; in the web shell, `psql` alone does. In the cluster, a kubectl command for its operator',
  })
  connectCommand: string;

  @ApiProperty({
    type: [InstanceSizeDto],
    description:
      'The daily readings of the last 30 days, today included, oldest first. The last one is the size now. Empty until the first reading',
  })
  sizes: InstanceSizeDto[];
}

// ----- Domains (T-084) -----

export class NewDomainDto {
  @ApiProperty({
    example: 'www.shop.example.com',
    description:
      'A host name of two labels or more, stored lower-case. Unique across Zillsh. No wildcards',
  })
  @IsString()
  @MaxLength(253)
  name: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'true: a 301 to the main domain, with the same path. false: it serves Odoo',
  })
  @IsOptional()
  @IsBoolean()
  redirect?: boolean;
}

export class ChangeDomainDto {
  @ApiPropertyOptional({
    description:
      "true makes it the main domain: the instance's host name, serving. The former main domain stays, serving. false is refused on the main domain",
  })
  @IsOptional()
  @IsBoolean()
  main?: boolean;

  @ApiPropertyOptional({
    description:
      'true: a 301 to the main domain. Refused on the main domain, which always serves',
  })
  @IsOptional()
  @IsBoolean()
  redirect?: boolean;
}

export class DomainCheckDto {
  @ApiProperty({
    enum: CHECK_RESULTS,
    description:
      "points_here: the domain answers with this instance's id (proxied says whether through Cloudflare's proxy). behind_cloudflare: every address is Cloudflare's and the check didn't reach this instance; see hint. elsewhere: another site or instance answers. not_found: DNS has no address for it. private: in production, a private address, which Zillsh doesn't reach; in the cluster, one of an internal network (10.x, 172.16 to 172.31, 192.168.x, fc00::/7) is checked like any other. error: no answer, see message",
  })
  result: CheckResult;

  @ApiProperty({
    type: [String],
    example: ['203.0.113.5'],
    description:
      'The addresses DNS gave. Empty for not_found and private, and when DNS did not answer',
  })
  addresses: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Another site answers at this domain (HTTP 404).',
    description:
      'One plain sentence: what answered instead, or what went wrong. Null for points_here and not_found',
  })
  message: string | null;

  @ApiProperty({
    description:
      "Every address DNS gave is in Cloudflare's published ranges: the domain is behind Cloudflare's proxy. True for behind_cloudflare, and possible with points_here",
  })
  proxied: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'Set this record to "DNS only" in Cloudflare until its certificate is issued, or add a Cloudflare token that can edit its zone in Settings → Integrations.',
    description:
      'With behind_cloudflare, what to do, one sentence: when a zone the team\'s Cloudflare token showed at its last test holds the domain, that its certificate comes through Cloudflare\'s DNS at the next domains run; otherwise, to set the record to "DNS only" until the certificate is issued, or add a token. Null otherwise',
  })
  hint: string | null;
}

export class DomainDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'k3x9m2pa' }) instanceId: string;
  @ApiProperty({ example: 'www.shop.example.com' }) name: string;

  @ApiProperty({
    description:
      "The main domain: the instance's host name and URL. Exactly one per instance",
  })
  main: boolean;

  @ApiProperty({
    description:
      'A 301 to the main domain with the same path; otherwise it serves Odoo. Always false for the main domain',
  })
  redirect: boolean;

  @ApiProperty({
    enum: CERTIFICATE_STATES,
    description:
      'As the last update or domains run reported it. issued: served over HTTPS. failed: the last attempt failed, see certificateError; served over HTTP. none: no certificate, and none asked for (see https)',
  })
  certificate: CertificateState;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "The certificate's expiry: from the last run, then as the daily probe reads it from the domain, or in the cluster from cert-manager",
  })
  certificateExpiresAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'DNS problem: NXDOMAIN looking up A for shop.acme.test - check that a DNS record exists for this domain',
    description:
      "certbot's error, as text, or cert-manager's. With failed: why there is no certificate. With issued: a renewal failed, and the previous certificate stays. In the cluster, a failed one may still come: Zillsh then applies it by itself",
  })
  certificateError: string | null;

  @ApiProperty({
    enum: CHALLENGES,
    nullable: true,
    description:
      "How the certificate was proven when certbot last got or renewed it: http (Let's Encrypt's HTTP check) or cloudflare (through Cloudflare's DNS, with the team's token). Null without a certificate. A cloudflare one is renewed by Zillsh itself, 30 days before it expires. In the cluster always http, whatever the issuer does",
  })
  certificateChallenge: Challenge | null;

  @ApiProperty({
    type: DomainCheckDto,
    nullable: true,
    description: 'The last Check DNS; null before the first',
  })
  check: DomainCheckDto | null;

  @ApiProperty({ type: Date, nullable: true }) checkedAt: Date | null;
  @ApiProperty() createdAt: Date;
}

export class DomainsRunDto {
  @ApiProperty({
    format: 'uuid',
    description: "The run's id: its log is the server's run",
  })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES }) status: RunStatus;
  @ApiProperty() createdAt: Date;
  @ApiProperty({ type: Date, nullable: true }) finishedAt: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Why it failed, as the playbook said, for a failed run; otherwise null. A certificate that fails doesn't fail the run",
  })
  error: string | null;
}

export class DomainsDto {
  @ApiProperty({
    description:
      "Whether these domains get certificates: on a server with the team's Let's Encrypt; in the cluster when the operator named a cert-manager issuer, whatever the team's setting",
  })
  https: boolean;

  @ApiProperty({
    type: [DomainDto],
    description: 'Main first, then in the order they were added. At most 20',
  })
  domains: DomainDto[];

  @ApiProperty({
    type: DomainsRunDto,
    nullable: true,
    description:
      "The instance's latest domains run, whatever its status; null before the first",
  })
  run: DomainsRunDto | null;
}

export class DomainChangeDto {
  @ApiProperty({ type: DomainDto }) domain: DomainDto;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The queued domains run that applies it. Null when nothing changed, or before an update created the database: that update applies it',
  })
  runId: string | null;
}

export class DomainRunDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The queued domains run. Null for a removal before an update created the database',
  })
  runId: string | null;
}
