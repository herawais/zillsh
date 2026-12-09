import { ApiProperty } from '@nestjs/swagger';
import { InstanceDto } from '../projects/dto.js';
import type { ServerStatus } from '../servers/entities.js';

export const ATTENTION_KINDS = [
  'build.failed',
  'server.failed',
  'alert.unreachable',
  'alert.disk',
  'alert.memory',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export class AttentionItemDto {
  @ApiProperty({ enum: ATTENTION_KINDS })
  kind: AttentionKind;

  @ApiProperty({ example: 'Build of main on Shop failed' })
  message: string;

  @ApiProperty({
    description:
      'When it started: the failed build finished, the bootstrap failed or the alert opened',
  })
  since: Date;

  @ApiProperty({ example: '/teams/…/projects/…/builds/…' })
  link: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiProperty({ type: String, nullable: true })
  branch: string | null;

  @ApiProperty({ type: String, nullable: true })
  instanceId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  serverId: string | null;
}

export class ProductionInstanceDto extends InstanceDto {
  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  projectName: string;

  @ApiProperty({ example: 'main' })
  branch: string;
}

export class ServerOverviewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({
    enum: ['new', 'bootstrapping', 'ready', 'unreachable', 'failed'],
  })
  status: ServerStatus;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      'When the readings below were taken: the latest of the last 5 minutes, null without one',
  })
  readingAt: Date | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'CPU: the load average over 1 minute',
  })
  load1: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'In bytes' })
  memoryUsed: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'In bytes' })
  memoryTotal: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'In bytes' })
  diskUsed: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'In bytes' })
  diskTotal: number | null;
}

export class ServerStatusCountsDto {
  @ApiProperty() new: number;
  @ApiProperty() bootstrapping: number;
  @ApiProperty() ready: number;
  @ApiProperty() unreachable: number;
  @ApiProperty() failed: number;
}

export class OverviewCountsDto {
  @ApiProperty() projects: number;
  @ApiProperty() instances: number;
}

export class OverviewDto {
  @ApiProperty({
    type: [AttentionItemDto],
    description: 'What needs a person, newest first, at most 25',
  })
  attention: AttentionItemDto[];

  @ApiProperty() attentionTotal: number;

  @ApiProperty({
    type: [ProductionInstanceDto],
    description: 'The instances of production branches, by project, at most 25',
  })
  production: ProductionInstanceDto[];

  @ApiProperty() productionTotal: number;

  @ApiProperty({
    type: [ServerOverviewDto],
    description: 'By name, at most 25',
  })
  servers: ServerOverviewDto[];

  @ApiProperty() serversTotal: number;

  @ApiProperty({ type: ServerStatusCountsDto })
  serversByStatus: ServerStatusCountsDto;

  @ApiProperty({ type: OverviewCountsDto })
  counts: OverviewCountsDto;
}
