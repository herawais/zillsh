import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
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
import { GIT_URL } from './git.js';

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

const INSTANCE_STATUSES = ['deploying', 'running', 'failed', 'removing'];
const RUN_STATUSES = ['queued', 'running', 'success', 'failed'];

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
