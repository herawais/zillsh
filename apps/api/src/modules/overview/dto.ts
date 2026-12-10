import { ApiProperty } from '@nestjs/swagger';
import { ActivityDto } from '../activity/dto.js';
import { InstanceDto } from '../instances/dto.js';

export const ATTENTION_KINDS = [
  'update.failed',
  'instance.failed',
  'backup.overdue',
  'server.failed',
  'alert.unreachable',
  'alert.disk',
  'alert.memory',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export class AttentionItemDto {
  @ApiProperty({ enum: ATTENTION_KINDS })
  kind: AttentionKind;

  @ApiProperty({ example: 'Update of shop failed' })
  details: string;

  @ApiProperty({
    description:
      'When it started: the failed update finished, the removal or restore failed, the backup fell due, the bootstrap failed or the alert opened',
  })
  since: Date;

  @ApiProperty({ example: '/teams/…/instances/…/updates/…' })
  link: string;

  @ApiProperty({ type: String, nullable: true })
  instanceId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  serverId: string | null;
}

export class InstancesTileDto {
  @ApiProperty({ description: 'Instances whose status is running' })
  running: number;

  @ApiProperty({ description: "All the team's instances" })
  total: number;

  @ApiProperty({ description: 'Instances whose status is failed' })
  failed: number;
}

export class ServersTileDto {
  @ApiProperty({ description: 'Servers whose status is ready' })
  ready: number;

  @ApiProperty({ description: "All the team's servers" })
  total: number;

  @ApiProperty({ description: 'Servers whose status is unreachable' })
  unreachable: number;
}

export class BackupsTileDto {
  @ApiProperty({
    description:
      'Production instances with a successful backup in the last 26 hours',
  })
  backedUp: number;

  @ApiProperty({ description: 'Production instances' })
  total: number;

  @ApiProperty({
    description:
      'Production instances with a database and no successful backup in the last 26 hours (counted from their creation before the first): the overdue backups that need attention',
  })
  overdue: number;
}

export class AlertsTileDto {
  @ApiProperty({ description: 'Alerts not resolved yet' })
  open: number;

  @ApiProperty({
    description: 'Alerts raised in the last 24 hours, resolved since or not',
  })
  raised: number;
}

export class UpdatesTileDto {
  @ApiProperty({ description: 'Updates queued in the last 7 days' })
  total: number;

  @ApiProperty({ description: 'Of those, the ones that failed' })
  failed: number;
}

export class OverviewTilesDto {
  @ApiProperty({ type: InstancesTileDto }) instances: InstancesTileDto;
  @ApiProperty({ type: ServersTileDto }) servers: ServersTileDto;
  @ApiProperty({ type: BackupsTileDto }) backups: BackupsTileDto;
  @ApiProperty({ type: AlertsTileDto }) alerts: AlertsTileDto;
  @ApiProperty({ type: UpdatesTileDto }) updates: UpdatesTileDto;
}

export class ServerPointDto {
  @ApiProperty({ description: 'The start of the 15-minute bucket' })
  t: Date;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "CPU in %: each reading's 1-minute load average divided by the server's CPU count, at most 100, averaged over the bucket. Null without a reading",
  })
  cpu: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Memory in use, in % of the total, averaged over the bucket. Null without a reading',
  })
  memory: number | null;
}

export class ServerSeriesDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;

  @ApiProperty({
    type: [ServerPointDto],
    description:
      'The 96 buckets of the last 24 hours, oldest first; the last is the current one',
  })
  points: ServerPointDto[];
}

export class UpdatesDayDto {
  @ApiProperty({ example: '2026-12-10', description: 'A day, in UTC' })
  day: string;

  @ApiProperty({ description: 'Updates queued that day that succeeded' })
  succeeded: number;

  @ApiProperty({ description: 'Updates queued that day that failed' })
  failed: number;
}

export class OverviewDto {
  @ApiProperty({ type: OverviewTilesDto })
  tiles: OverviewTilesDto;

  @ApiProperty({
    type: [ServerSeriesDto],
    description:
      'Each server with a reading in the last 24 hours, in the order they were added',
  })
  serverSeries: ServerSeriesDto[];

  @ApiProperty({
    type: [UpdatesDayDto],
    description: 'The last 14 days in UTC, oldest first, today last',
  })
  updatesPerDay: UpdatesDayDto[];

  @ApiProperty({
    type: [AttentionItemDto],
    description: 'What needs a person, newest first, at most 25',
  })
  attention: AttentionItemDto[];

  @ApiProperty() attentionTotal: number;

  @ApiProperty({
    type: [ActivityDto],
    description: "The team's last 10 activities, newest first",
  })
  activity: ActivityDto[];

  @ApiProperty({
    type: [InstanceDto],
    description: 'The production instances, by name, at most 25',
  })
  production: InstanceDto[];

  @ApiProperty() productionTotal: number;
}
