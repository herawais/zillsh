import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { ActorDto } from '../activity/dto.js';
import type { RunStatus } from '../servers/entities.js';
import {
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

  @ApiProperty({ enum: ODOO_VERSIONS, description: 'Never changes' })
  @IsIn(ODOO_VERSIONS)
  odooVersion: OdooVersion;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'shop.example.com',
    description:
      "Its own host name, unique across Zillsh. Left out: <name>.<the team's base domain>, which the team must have",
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

export class UpdateInstanceDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "Owners and admins. Its own host name, or null for <name>.<the team's base domain>. Queues an update",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(253)
  domain?: string | null;

  @ApiPropertyOptional({
    description: 'Owners only. Queues an update',
  })
  @IsOptional()
  @IsBoolean()
  production?: boolean;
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
}

export class InstancesQuery extends PageQuery {
  @ApiPropertyOptional({ enum: INSTANCE_STATUSES })
  @IsOptional()
  @IsIn(INSTANCE_STATUSES)
  status?: InstanceStatus;
}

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
      "What it does to the database: create it (only base), keep it, or copy another instance's",
  })
  database: DatabaseMode;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'For a copy: the source instance',
  })
  copyFromId: string | null;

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

export class LastBackupDto {
  @ApiProperty() at: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 's3.eu-central-1.amazonaws.com',
    description: "The host of the team's backup storage",
  })
  storage: string | null;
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
    description: 'Its own host name, null for the default',
  })
  domain: string | null;

  @ApiProperty({ example: 'shop.zill.test' }) hostname: string;
  @ApiProperty({ example: 'https://shop.zill.test' }) url: string;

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

  @ApiProperty() createdAt: Date;
}

export class InstanceDetailDto extends InstanceDto {
  @ApiProperty({ example: 'en_US' }) language: string;
  @ApiProperty({ example: 'BE', description: "'' for none" }) country: string;
  @ApiProperty() demo: boolean;
  @ApiProperty({ enum: ['3.10', '3.12'] }) pythonVersion: '3.10' | '3.12';
  @ApiProperty({ example: 'zill_k3x9m2pa' }) database: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Zillsh's lines of odoo.conf, the database manager password masked, as the last successful run reported them",
  })
  managedConf: string | null;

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
    description: 'The queued update that creates its database',
  })
  update: UpdateDto;

  @ApiProperty({
    description:
      "The password of the database's admin user. Shown only here, never stored",
  })
  adminPassword: string;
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
 * (its connection was edited, and it waits for a bootstrap).
 */
export const CONFLICT_CODES = [
  'conflict',
  'no_database',
  'busy',
  'removing',
  'server_not_ready',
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
      'conflict: the file changed since it was loaded (a stale basedOn). no_database: no update has created the database yet. busy: a run is active on the instance. removing: it is being removed. server_not_ready: its server is new, waiting for a bootstrap after its connection changed',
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
