import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  ODOO_VERSIONS,
  type InstanceStatus,
  type OdooVersion,
  type Stage,
} from './entities.js';
import { PageQuery } from '../../common/pagination.js';
import type { RunStatus } from '../servers/entities.js';
import { GIT_URL } from './git.js';
import { MAX_PACKAGES } from './instance-settings.js';

export class NewProjectDto {
  @ApiProperty({ minLength: 1, maxLength: 64 })
  @IsString()
  @Length(1, 64)
  name: string;

  @ApiProperty({
    example: 'git@github.com:acme/addons.git',
    description: 'SSH (uses the deploy key) or HTTPS (public repositories)',
  })
  @IsString()
  @MaxLength(300)
  @Matches(GIT_URL, {
    message: 'gitUrl must be an SSH or HTTPS repository URL',
  })
  gitUrl: string;

  @ApiProperty({ enum: ODOO_VERSIONS })
  @IsIn(ODOO_VERSIONS)
  odooVersion: OdooVersion;

  @ApiProperty({
    format: 'uuid',
    description: 'The server new instances run on',
  })
  @IsUUID()
  serverId: string;
}

/** Name and repository; the slug, and so every host name, never changes. */
export class UpdateProjectDto extends PartialType(
  PickType(NewProjectDto, ['name', 'gitUrl'] as const),
) {}

const INSTANCE_STATUSES = ['deploying', 'running', 'failed', 'removing'];
const RUN_STATUSES: RunStatus[] = ['queued', 'running', 'success', 'failed'];

export class InstanceDto {
  @ApiProperty({ example: 'k3x9m2pa' })
  id: string;

  @ApiProperty({ example: 'main-acme-addons.zill.test' })
  hostname: string;

  @ApiProperty({ example: 'https://main-acme-addons.zill.test' })
  url: string;

  @ApiProperty({ enum: INSTANCE_STATUSES })
  status: InstanceStatus;

  @ApiProperty({ format: 'uuid' })
  serverId: string;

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
    type: Date,
    nullable: true,
    description: 'When its latest successful backup was made',
  })
  lastBackupAt: Date | null;
}

export class BuildDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  branch: string;

  @ApiProperty({ type: String, nullable: true })
  commit: string | null;

  @ApiProperty({ type: String, nullable: true })
  commitMessage: string | null;

  @ApiProperty({ enum: ['push', 'manual'] })
  trigger: 'push' | 'manual';

  @ApiProperty({ enum: RUN_STATUSES, description: "The build's run status" })
  status: string;

  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;

  @ApiProperty({
    enum: ['fresh', 'kept', 'copied'],
    nullable: true,
    description:
      "What the deploy did to the database: created it fresh, kept it, or copied production's (staging). Null until the build succeeds",
  })
  database: 'fresh' | 'kept' | 'copied' | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Install the Python packages of Odoo and the repository',
    description:
      "The playbook task the build is at, from its log. Only while it's running",
  })
  currentStep: string | null;
}

export class BuildLogDto extends BuildDto {
  @ApiProperty({ description: 'The log from logOffset on' })
  log: string;

  @ApiProperty({ description: "The whole log's length, the next logOffset" })
  logLength: number;
}

export class BranchDto {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['development', 'staging', 'production'] })
  stage: Stage;

  @ApiProperty({ type: InstanceDto, nullable: true })
  instance: InstanceDto | null;

  @ApiProperty({ type: BuildDto, nullable: true })
  latestBuild: BuildDto | null;
}

export class InstanceDetailDto extends InstanceDto {
  @ApiProperty({ enum: ['development', 'staging', 'production'] })
  stage: Stage;

  @ApiProperty({ description: "The branch's name" })
  branch: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  projectName: string;

  @ApiProperty()
  serverName: string;

  @ApiProperty({ enum: ODOO_VERSIONS })
  odooVersion: OdooVersion;

  @ApiProperty({ enum: ['3.10', '3.12'] })
  pythonVersion: '3.10' | '3.12';

  @ApiProperty({ example: 'zill_k3x9m2pa' })
  database: string;

  @ApiProperty({
    type: BuildDto,
    nullable: true,
    description: "The branch's latest build",
  })
  currentBuild: BuildDto | null;
}

export class ProjectSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  slug: string;

  @ApiProperty()
  gitUrl: string;

  @ApiProperty({ enum: ODOO_VERSIONS })
  odooVersion: OdooVersion;

  @ApiProperty({ format: 'uuid' })
  serverId: string;

  @ApiProperty({ description: 'How many branches have been built here' })
  branchCount: number;

  @ApiProperty()
  createdAt: Date;
}

export class ProjectDto extends ProjectSummaryDto {
  @ApiProperty({
    description: 'Add it to the repository as a read-only deploy key',
  })
  deployKey: string;

  @ApiProperty({
    description: "Add it to the repository's push webhooks (content type JSON)",
  })
  webhookUrl: string;

  @ApiProperty({ type: [BranchDto] })
  branches: BranchDto[];
}

export class CreatedProjectDto extends ProjectDto {
  @ApiProperty({ description: "The webhook's secret. Shown only once." })
  webhookSecret: string;
}

export class StageDto {
  @ApiProperty({
    enum: ['development', 'staging', 'production'],
    description: "Takes effect at the branch's next build",
  })
  @IsIn(['development', 'staging', 'production'])
  stage: Stage;
}

export class RemovalDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The run removing the instance, if it had one',
  })
  runId?: string;
}

export class ProjectsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ODOO_VERSIONS })
  @IsOptional()
  @IsIn(ODOO_VERSIONS)
  odooVersion?: OdooVersion;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Projects deployed to this server',
  })
  @IsOptional()
  @IsUUID()
  serverId?: string;
}

export class BuildsQuery extends PageQuery {
  @ApiPropertyOptional({ description: "Only this branch's builds" })
  @IsOptional()
  @IsString()
  branch?: string;

  @ApiPropertyOptional({
    enum: RUN_STATUSES,
    description: "The build's run status",
  })
  @IsOptional()
  @IsIn(RUN_STATUSES)
  status?: RunStatus;
}

/** The settings a person saves. Their rules are checked by instance-settings.ts. */
export class InstanceSettingsInput {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { workers: '2', limit_time_real: '240' },
    description:
      "Extra odoo.conf options, name to value. Names: lowercase letters, digits and _, starting with a letter; not one Zillsh sets, nor smtp_* while the stage catches mail, unless already applied with that value. Values: one line of at most 1024 characters, without control characters, { or }. workers, max_cron_threads, limit_time_cpu, limit_time_real, limit_request, limit_memory_soft and limit_memory_hard are whole numbers (memory in bytes), log_level one of Odoo's levels, server_wide_modules module names separated by commas, base and web included",
  })
  @IsObject()
  odooOptions: Record<string, string>;

  @ApiProperty({
    type: [String],
    maxItems: MAX_PACKAGES,
    example: ['phonenumbers==8.13.40'],
    description:
      'Extra Python packages, one requirement line each (at most 200 characters): a name, optional extras, versions and an environment marker. Removing one uninstalls it, unless Odoo or the repository needs it',
  })
  @IsArray()
  pythonPackages: string[];
}

export class PendingSettingsDto extends InstanceSettingsInput {
  @ApiProperty({ format: 'uuid', description: 'The run applying them' })
  runId: string;
}

export class SettingsRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;
}

export class InstanceSettingsDto extends InstanceSettingsInput {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'tabulate==0.9.0',
    description:
      'The repository\'s requirements.txt at the last successful deploy, as text (show it as text, never markup): "" when it has none, null before the first deploy',
  })
  requirements: string | null;

  @ApiProperty({
    type: PendingSettingsDto,
    nullable: true,
    description:
      'Settings being applied, null when none are. odooOptions and pythonPackages are the applied ones until the run succeeds',
  })
  pending: PendingSettingsDto | null;

  @ApiProperty({
    type: SettingsRunDto,
    nullable: true,
    description:
      "The latest settings run: the one applying `pending`, or the last one that ran. A failed one means the instance kept its previous settings. Its log: GET /teams/{teamId}/servers/{serverId}/runs/{id}, with the instance's serverId",
  })
  lastRun: SettingsRunDto | null;
}

export class SettingsErrorDto {
  @ApiProperty({ enum: ['odooOptions', 'pythonPackages'] })
  field: 'odooOptions' | 'pythonPackages';

  @ApiPropertyOptional({ description: 'The option the error is about' })
  option?: string;

  @ApiPropertyOptional({
    description: "The package's position in pythonPackages, from 0",
  })
  index?: number;

  @ApiProperty({ example: 'must be a whole number of 0 or more' })
  message: string;
}

export class SettingsErrorsDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: 'Bad Request' })
  error: string;

  @ApiProperty({
    type: [String],
    example: ['odooOptions.workers must be a whole number of 0 or more'],
    description: 'Each error as one sentence, naming its field and line',
  })
  message: string[];

  @ApiProperty({
    type: [SettingsErrorDto],
    description: 'The same errors, to show on their fields',
  })
  errors: SettingsErrorDto[];
}
