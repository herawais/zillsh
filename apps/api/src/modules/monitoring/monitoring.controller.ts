import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/guards.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Team, type Membership } from '../teams/entities.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';

const RANGES = { '1h': 3600, '24h': 86400, '7d': 604800 } as const;
type Range = keyof typeof RANGES;
const BUCKETS = 120;

class PointDto {
  @ApiProperty() t: Date;
  @ApiPropertyOptional({ type: Number, nullable: true }) load1?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) memoryUsed?:
    number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) memoryTotal?:
    number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) diskUsed?:
    number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) diskTotal?:
    number | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'CPU use, in cores',
  })
  cpu?: number | null;
}

class NotificationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() kind: string;
  @ApiProperty({ enum: ['info', 'warning', 'critical', 'resolved'] })
  severity: string;
  @ApiProperty() message: string;
  @ApiProperty({ type: String, nullable: true }) link: string | null;
  @ApiProperty() createdAt: Date;
  @ApiProperty() read: boolean;
}

class NotificationListDto {
  @ApiProperty({ type: [NotificationDto] }) items: NotificationDto[];
  @ApiProperty() unread: number;
}

class WebhookInputDto {
  @ApiProperty({ example: 'https://hooks.example.com/zill' })
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\/[^\s]+$/, { message: 'url must be an http(s) URL' })
  url: string;
}

class WebhookDto {
  @ApiProperty() url: string;
  @ApiProperty({
    description: 'Verify X-Zill-Signature with it. Shown only here.',
  })
  secret: string;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const rangeOf = (range?: string): Range =>
  range && range in RANGES ? (range as Range) : '1h';

@ApiTags('monitoring')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId')
@UseGuards(TeamGuard)
export class MonitoringController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
  ) {}

  @Get('servers/:serverId/metrics')
  @ApiQuery({ name: 'range', enum: Object.keys(RANGES), required: false })
  @ApiOkResponse({
    type: [PointDto],
    description: `Averaged into at most ${BUCKETS} buckets`,
  })
  async serverMetrics(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Query('range') range?: string,
  ): Promise<PointDto[]> {
    const [server] = await this.dataSource.query(
      'SELECT 1 FROM servers WHERE id = $1 AND team_id = $2',
      [serverId, me.teamId],
    );
    if (!server) throw new NotFoundException('Server not found');
    const seconds = RANGES[rangeOf(range)];
    const rows: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT to_timestamp(floor(extract(epoch FROM at) / $3) * $3) AS t,
              avg(load1) AS load1, avg(memory_used) AS memory_used, avg(memory_total) AS memory_total,
              avg(disk_used) AS disk_used, avg(disk_total) AS disk_total
       FROM metrics WHERE server_id = $1 AND instance_id IS NULL AND at > now() - make_interval(secs => $2)
       GROUP BY 1 ORDER BY 1`,
      [serverId, seconds, seconds / BUCKETS],
    );
    return rows.map((r) => ({
      t: r.t as Date,
      load1: num(r.load1),
      memoryUsed: num(r.memory_used),
      memoryTotal: num(r.memory_total),
      diskUsed: num(r.disk_used),
      diskTotal: num(r.disk_total),
    }));
  }

  @Get('instances/:instanceId/metrics')
  @ApiQuery({ name: 'range', enum: Object.keys(RANGES), required: false })
  @ApiOkResponse({
    type: [PointDto],
    description: 'Memory in bytes, CPU in cores',
  })
  async instanceMetrics(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query('range') range?: string,
  ): Promise<PointDto[]> {
    const [instance] = /^[a-z0-9]{8}$/.test(instanceId)
      ? await this.dataSource.query(
          `SELECT i.server_id FROM instances i JOIN branches b ON b.id = i.branch_id
           JOIN projects p ON p.id = b.project_id WHERE i.id = $1 AND p.team_id = $2`,
          [instanceId, me.teamId],
        )
      : [];
    if (!instance) throw new NotFoundException('Instance not found');
    const seconds = RANGES[rangeOf(range)];
    // CPU seconds only ever grow: the rate between readings is the CPU used.
    const rows: Record<string, unknown>[] = await this.dataSource.query(
      `WITH r AS (
         SELECT at, memory_used,
                (cpu_seconds - lag(cpu_seconds) OVER w) / nullif(extract(epoch FROM at - lag(at) OVER w), 0) AS cpu
         FROM metrics WHERE server_id = $1 AND instance_id = $2 AND at > now() - make_interval(secs => $3)
         WINDOW w AS (ORDER BY at))
       SELECT to_timestamp(floor(extract(epoch FROM at) / $4) * $4) AS t,
              avg(memory_used) AS memory_used, avg(greatest(cpu, 0)) AS cpu
       FROM r GROUP BY 1 ORDER BY 1`,
      [instance.server_id, instanceId, seconds, seconds / BUCKETS],
    );
    return rows.map((r) => ({
      t: r.t as Date,
      memoryUsed: num(r.memory_used),
      cpu: num(r.cpu),
    }));
  }

  @Get('notifications')
  @ApiOkResponse({
    type: NotificationListDto,
    description: 'Newest first, at most 100',
  })
  async notifications(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
  ): Promise<NotificationListDto> {
    const rows: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT n.id, n.kind, n.severity, n.message, n.link, n.created_at, (r.user_id IS NOT NULL) AS read
       FROM notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $2
       WHERE n.team_id = $1 ORDER BY n.created_at DESC LIMIT 100`,
      [me.teamId, user.id],
    );
    const [{ unread }] = await this.dataSource.query(
      `SELECT count(*)::int AS unread FROM notifications n
       WHERE n.team_id = $1 AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = $2)`,
      [me.teamId, user.id],
    );
    return {
      items: rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as string,
        severity: r.severity as string,
        message: r.message as string,
        link: r.link as string | null,
        createdAt: r.created_at as Date,
        read: r.read as boolean,
      })),
      unread: unread as number,
    };
  }

  @Post('notifications/:notificationId/read')
  @HttpCode(204)
  @ApiNoContentResponse()
  async markRead(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ): Promise<void> {
    const inserted = await this.dataSource.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT id, $3 FROM notifications WHERE id = $1 AND team_id = $2
       ON CONFLICT DO NOTHING RETURNING notification_id`,
      [notificationId, me.teamId, user.id],
    );
    if (!inserted.length) {
      const [exists] = await this.dataSource.query(
        'SELECT 1 FROM notifications WHERE id = $1 AND team_id = $2',
        [notificationId, me.teamId],
      );
      if (!exists) throw new NotFoundException('Notification not found');
    }
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  @ApiNoContentResponse()
  async markAllRead(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT id, $2 FROM notifications WHERE team_id = $1 ON CONFLICT DO NOTHING`,
      [me.teamId, user.id],
    );
  }

  @Put('webhook')
  @TeamRoles('owner')
  @ApiOkResponse({
    type: WebhookDto,
    description: 'A new secret, shown only here',
  })
  async setWebhook(
    @CurrentMembership() me: Membership,
    @Body() body: WebhookInputDto,
  ): Promise<WebhookDto> {
    const secret = randomBytes(32).toString('hex');
    await this.dataSource.manager.update(Team, me.teamId, {
      webhookUrl: body.url,
      webhookSecret: this.secrets.encrypt(secret),
    });
    return { url: body.url, secret };
  }

  @Delete('webhook')
  @HttpCode(204)
  @TeamRoles('owner')
  @ApiNoContentResponse()
  async removeWebhook(@CurrentMembership() me: Membership): Promise<void> {
    await this.dataSource.manager.update(Team, me.teamId, {
      webhookUrl: null,
      webhookSecret: null,
    });
  }
}
