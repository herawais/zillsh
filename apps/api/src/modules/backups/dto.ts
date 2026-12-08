import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import type { BackupStatus } from './entities.js';

const BACKUP_STATUSES: BackupStatus[] = [
  'queued',
  'running',
  'success',
  'failed',
];

export class StorageInputDto {
  @ApiProperty({ example: 'https://s3.eu-central-1.amazonaws.com' })
  @IsString()
  @MaxLength(300)
  @Matches(/^https?:\/\/[^\s/]+(:\d+)?\/?$/, {
    message: 'endpoint must be an http(s) URL with no path',
  })
  endpoint: string;

  @ApiProperty({ example: 'eu-central-1' })
  @IsString()
  @Length(1, 64)
  region: string;

  @ApiProperty({ example: 'acme-backups' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, {
    message: 'bucket must be a valid bucket name',
  })
  bucket: string;

  @ApiPropertyOptional({
    example: 'zill',
    description: 'Objects are stored under it',
  })
  @IsOptional()
  @IsString()
  @Matches(/^([A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*)?$/, {
    message: 'prefix must be a plain path without slashes at either end',
  })
  @MaxLength(200)
  prefix?: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  accessKey: string;

  @ApiPropertyOptional({
    description: 'Required the first time; omit it to keep the stored one',
  })
  @IsOptional()
  @IsString()
  @Length(1, 400)
  secretKey?: string;

  @ApiPropertyOptional({ default: 7, minimum: 0, maximum: 365 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  keepDaily?: number;

  @ApiPropertyOptional({ default: 4, minimum: 0, maximum: 104 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(104)
  keepWeekly?: number;

  @ApiPropertyOptional({ default: 3, minimum: 0, maximum: 120 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  keepMonthly?: number;
}

export class StorageDto {
  @ApiProperty()
  endpoint: string;

  @ApiProperty()
  region: string;

  @ApiProperty()
  bucket: string;

  @ApiProperty()
  prefix: string;

  @ApiProperty()
  accessKey: string;

  @ApiProperty()
  keepDaily: number;

  @ApiProperty()
  keepWeekly: number;

  @ApiProperty()
  keepMonthly: number;
}

export class BackupDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null once the instance is removed',
  })
  instanceId: string | null;

  @ApiProperty({
    description: "The instance's host name when it was backed up",
  })
  hostname: string;

  @ApiProperty({ enum: ['scheduled', 'manual'] })
  kind: 'scheduled' | 'manual';

  @ApiProperty({ enum: BACKUP_STATUSES })
  status: BackupStatus;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  runId: string | null;

  @ApiProperty({ type: Number, nullable: true })
  databaseBytes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  filestoreBytes: number | null;

  @ApiProperty()
  createdAt: Date;
}

export class RestoreDto {
  @ApiProperty({
    example: 'k3x9m2pa',
    description: 'The instance to restore into',
  })
  @IsString()
  @Matches(/^[a-z0-9]{8}$/)
  instanceId: string;

  @ApiProperty({
    description: "The target instance's host name, typed to confirm",
  })
  @IsString()
  @MaxLength(253)
  confirm: string;
}

export class DownloadDto {
  @ApiProperty()
  database: string;

  @ApiProperty()
  filestore: string;

  @ApiProperty()
  expiresInSeconds: number;
}

export class QueuedRunDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;
}

export class BackupsQuery extends PageQuery {
  @ApiPropertyOptional({
    example: 'a1b2c3d4',
    description: "The instance's backups",
  })
  @IsOptional()
  @Matches(/^[a-z0-9]{8}$/, { message: 'instanceId is not an instance id' })
  instanceId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "The project's backups" })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ enum: BACKUP_STATUSES })
  @IsOptional()
  @IsIn(BACKUP_STATUSES)
  status?: BackupStatus;
}
