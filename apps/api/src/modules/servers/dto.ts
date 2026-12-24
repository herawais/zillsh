import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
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
import {
  PROVIDER_KINDS,
  type ProviderKind,
} from '../integrations/cloud-provider.js';
import type { RunStatus, ServerKind, ServerStatus } from './entities.js';

const SERVER_STATUSES: ServerStatus[] = [
  'new',
  'creating',
  'bootstrapping',
  'ready',
  'unreachable',
  'failed',
];
const SERVER_KINDS: ServerKind[] = ['ssh', 'cluster'];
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

/** A provider's id for a region or size: `fsn1`, `s-2vcpu-4gb`. */
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The machine's and its firewall's name at the provider, and its host name. */
export const MACHINE_NAME = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** A server Zillsh creates at a provider (M23). */
export class CreateServerDto {
  @ApiProperty({ enum: PROVIDER_KINDS })
  @IsIn(PROVIDER_KINDS)
  provider: ProviderKind;

  @ApiProperty({
    example: 'web-1',
    maxLength: 63,
    description:
      "The server's name in Zillsh, and its machine's and firewall's at the provider: a host name, letters, digits and hyphens, not starting or ending with one",
  })
  @IsString()
  @Matches(MACHINE_NAME, {
    message:
      'name must be a host name: letters, digits and hyphens, at most 63, not starting or ending with a hyphen',
  })
  name: string;

  @ApiProperty({
    example: 'fsn1',
    description:
      'A region of GET /teams/{teamId}/integrations/{provider}/regions',
  })
  @IsString()
  @Matches(PROVIDER_ID, { message: 'region must be a region of the provider' })
  region: string;

  @ApiProperty({
    example: 'cpx22',
    description:
      'A size of GET /teams/{teamId}/integrations/{provider}/regions/{region}/sizes: on sale there, with at least 2 GB of memory',
  })
  @IsString()
  @Matches(PROVIDER_ID, { message: 'size must be a size of the provider' })
  size: string;
}

export class RemoveServerDto {
  @ApiPropertyOptional({
    default: false,
    description:
      'A server Zillsh created at a provider: also delete its machine, then its firewall, there. 400 for any other server. Whatever the provider answers, the server is removed from Zillsh',
  })
  @IsOptional()
  @IsBoolean()
  deleteMachine?: boolean;
}

/** What became of the machine, when its deletion was asked. */
export class RemovedServerDto {
  @ApiProperty({
    description:
      'True when the provider deleted the machine, or had it no more, or none was ever created',
  })
  machineDeleted: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '60000001',
    description:
      "The provider's id for the machine; null when none was created",
  })
  machineId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2000001',
    description:
      "The provider's id for the firewall; null when none was created",
  })
  firewallId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      "Hetzner didn't delete the machine 60000001 (Hetzner refused the token). Delete it, and its firewall 2000001, in Hetzner's console.",
    description:
      'Null when the machine and its firewall are gone. Otherwise what the provider failed to delete, with its ids: delete it in the provider’s console',
  })
  error: string | null;
}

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

  @ApiPropertyOptional({ example: '1.37.4', description: 'A cluster only' })
  kubernetesVersion?: string;

  @ApiPropertyOptional({ example: '1.31.0', description: 'A cluster only' })
  cloudnativepgVersion?: string;

  @ApiPropertyOptional({
    enum: ['ok', 'slow', 'failed'],
    description:
      "A cluster only: whether file locks work between pods on its storage, by its last check that passed. Its instances' login links are off when they failed, or when this is missing",
  })
  fileLocks?: 'ok' | 'slow' | 'failed';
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

  @ApiProperty({
    enum: SERVER_KINDS,
    description:
      '`ssh`: a machine Zillsh reaches over SSH. `cluster`: the Kubernetes cluster Zillsh runs in (POST /teams/{teamId}/this-cluster), with no host, port, user or key: all null',
  })
  kind: ServerKind;

  @ApiProperty({ type: String, nullable: true })
  host: string | null;

  @ApiProperty({ type: Number, nullable: true })
  port: number | null;

  @ApiProperty({ type: String, nullable: true })
  user: string | null;

  @ApiProperty({
    enum: SERVER_STATUSES,
    description:
      '`creating`: Zillsh is creating its machine at its provider, before its bootstrap. `bootstrapping`, for a cluster: its check is queued or running',
  })
  status: ServerStatus;

  @ApiProperty({
    enum: PROVIDER_KINDS,
    nullable: true,
    description:
      'The provider Zillsh created it at; null for a server added by its address. Until its machine has an address, `host` is empty',
  })
  provider: ProviderKind | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '60000001',
    description:
      "The provider's id for its machine (Hetzner's server, DigitalOcean's Droplet), once created",
  })
  providerId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'fsn1' })
  region: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'cpx22' })
  size: string | null;

  @ApiProperty()
  createdAt: Date;
}

export class ServerDto extends ServerSummaryDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Zillsh's public key for this server: one authorized_keys line. Null for a cluster",
  })
  publicKey: string | null;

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
      "True when the installer prepared the machine Zillsh runs on (install.sh --this-server), this team doesn't manage it yet, and you are the first account, the one that set Zillsh up: only that account adds it. Always false on Kubernetes",
  })
  available: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Present, and true, when another team manages it already',
  })
  taken?: boolean;
}

export class ThisClusterDto {
  @ApiProperty({
    description:
      "True when Zillsh is set up to run Odoo in the cluster it runs in (the chart's instances.enabled), this team hasn't added it yet, and you are the first account, the one that set Zillsh up: only that account adds it",
  })
  available: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Present, and true, when another team has added it already',
  })
  taken?: boolean;
}

/** The name a team gives "This server", or "This cluster". */
export class NewThisServerDto {
  @ApiProperty({ minLength: 1, maxLength: 64 })
  @IsString()
  @Length(1, 64)
  name: string;
}
