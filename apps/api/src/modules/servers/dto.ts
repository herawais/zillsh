import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { HOST, SSH_USER } from '../../engine/ssh/rules.js';
import type { RunStatus, ServerStatus } from './entities.js';

const SERVER_STATUSES: ServerStatus[] = [
  'new',
  'bootstrapping',
  'ready',
  'unreachable',
  'failed',
];
const RUN_STATUSES = ['queued', 'running', 'success', 'failed'];

export class NewServerDto {
  @ApiProperty({ minLength: 1, maxLength: 64 })
  @IsString()
  @Length(1, 64)
  name: string;

  @ApiProperty({ description: 'Host name or IP address', maxLength: 253 })
  @IsString()
  @MaxLength(253)
  @Matches(HOST, { message: 'host must be a host name or IP address' })
  host: string;

  @ApiPropertyOptional({ default: 22, minimum: 1, maximum: 65535 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiProperty({
    description: 'The Linux user Zillsh logs in as',
    maxLength: 32,
  })
  @IsString()
  @MaxLength(32)
  @Matches(SSH_USER, { message: 'user must be a Linux user name' })
  user: string;
}

/**
 * Any of the fields of a new server, with the same rules. A new host, port
 * or user clears the trusted host key and makes the server `new` again.
 */
export class EditServerDto extends PartialType(NewServerDto) {}

export class BootstrapDto {
  @ApiPropertyOptional({
    description:
      "The host key fingerprint the user confirmed. Required until the server's host key is trusted.",
    example: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU',
  })
  @IsOptional()
  @Matches(/^SHA256:[A-Za-z0-9+/]{43}$/, {
    message: 'fingerprint must look like SHA256:…',
  })
  fingerprint?: string;
}

export class FactsDto {
  @ApiPropertyOptional({ example: '24.04' })
  ubuntuVersion?: string;

  @ApiPropertyOptional({ example: '16' })
  postgresVersion?: string;

  @ApiPropertyOptional({ example: '1.24.0' })
  nginxVersion?: string;

  @ApiPropertyOptional({ example: '0.13.13' })
  uvVersion?: string;

  @ApiPropertyOptional({ type: [String], example: ['3.10.22', '3.12.16'] })
  pythonVersions?: string[];

  @ApiPropertyOptional({ example: '0.12.6.1' })
  wkhtmltopdfVersion?: string;
}

export class RunSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'server_bootstrap' })
  playbook: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null;
}

export class RunDto extends RunSummaryDto {
  @ApiProperty({ description: "The playbook's output, from logOffset on" })
  log: string;

  @ApiProperty({ description: "The whole log's length, the next logOffset" })
  logLength: number;
}

export class ServerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  host: string;

  @ApiProperty()
  port: number;

  @ApiProperty()
  user: string;

  @ApiProperty({ enum: SERVER_STATUSES })
  status: ServerStatus;

  @ApiProperty()
  createdAt: Date;
}

export class ServerDto extends ServerSummaryDto {
  @ApiProperty({
    description:
      "Zillsh's public key for this server: one authorized_keys line",
  })
  publicKey: string;

  @ApiProperty({
    description:
      "The machine Zillsh runs on, added from the installer's key (POST /teams/{teamId}/this-server)",
  })
  thisServer: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The trusted host key's fingerprint",
  })
  hostKeyFingerprint: string | null;

  @ApiProperty({ type: FactsDto, nullable: true })
  facts: FactsDto | null;

  @ApiProperty({ type: RunSummaryDto, nullable: true })
  latestRun: RunSummaryDto | null;
}

export class ScannedHostKeyDto {
  @ApiProperty({
    example: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU',
  })
  fingerprint: string;
}

export class ServersQuery extends PageQuery {
  @ApiPropertyOptional({ enum: SERVER_STATUSES })
  @IsOptional()
  @IsIn(SERVER_STATUSES)
  status?: ServerStatus;
}

export class ThisServerDto {
  @ApiProperty({
    description:
      "True when the installer prepared the machine Zillsh runs on (install.sh --this-server) and this team doesn't manage it yet",
  })
  available: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Present, and true, when another team manages it already',
  })
  taken?: boolean;
}

export class NewThisServerDto {
  @ApiProperty({ minLength: 1, maxLength: 64 })
  @IsString()
  @Length(1, 64)
  name: string;
}
