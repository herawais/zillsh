import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { Repository } from 'typeorm';
import { ApiPage, sendPage } from '../../common/pagination.js';
import { loadConfig } from '../../config/config.js';
import { Membership } from '../teams/entities.js';
import { CurrentMembership, TeamGuard } from '../teams/team.guard.js';
import { ActivityService } from './activity.service.js';
import {
  ACTIVITY_ID,
  ActivityDto,
  ActivityQueryDto,
  EventsQueryDto,
} from './dto.js';
import type { LiveEvent } from './kinds.js';
import { LiveEvents } from './live-events.js';

/** Open streams one user may hold, and this API process in all. */
const MAX_PER_USER = 10;
const MAX_STREAMS = 1000;
const HEARTBEAT_MS = 15_000;

@ApiTags('activity')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId')
@UseGuards(TeamGuard)
export class ActivityController {
  private readonly recheckMs = loadConfig().activityRecheckMs;
  private readonly openPerUser = new Map<string, number>();
  private openInAll = 0;

  constructor(
    private readonly activity: ActivityService,
    private readonly live: LiveEvents,
    @InjectRepository(Membership)
    private readonly memberships: Repository<Membership>,
  ) {}

  @Get('activity')
  @ApiPage(
    ActivityDto,
    'Newest first. `q` searches the message. With `before`, the total counts the rows older than it',
  )
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: ActivityQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ActivityDto[]> {
    const { rows, total } = await this.activity.list(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Get('events')
  @ApiProduces('text/event-stream')
  @ApiHeader({
    name: 'Last-Event-ID',
    required: false,
    description:
      'Replay the activity after this id. EventSource sends it when it reconnects',
  })
  @ApiOkResponse({ description: 'Server-sent events: see docs/api/events.md' })
  @ApiBadRequestResponse({ description: 'Not an activity id' })
  @ApiTooManyRequestsResponse({
    description: 'You have 10 streams open, or this API process has 1,000',
  })
  @ApiServiceUnavailableResponse({ description: 'Redis could not be reached' })
  async events(
    @CurrentMembership() me: Membership,
    @Query() query: EventsQueryDto,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const cursor = lastEventId ?? query.after;
    if (cursor !== undefined && !ACTIVITY_ID.test(cursor))
      throw new BadRequestException('Last-Event-ID must be an activity id');
    const { teamId, userId } = me;
    const mine = this.openPerUser.get(userId) ?? 0;
    if (mine >= MAX_PER_USER || this.openInAll >= MAX_STREAMS)
      throw new HttpException(
        'Too many open event streams',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.openPerUser.set(userId, mine + 1);
    this.openInAll++;

    // Everything below must be undone exactly once, however the stream ends.
    let ended = false;
    let unsubscribe: (() => Promise<void>) | undefined;
    const timers: NodeJS.Timeout[] = [];
    const cleanup = () => {
      if (ended) return;
      ended = true;
      timers.forEach(clearInterval);
      const left = (this.openPerUser.get(userId) ?? 1) - 1;
      if (left) this.openPerUser.set(userId, left);
      else this.openPerUser.delete(userId);
      this.openInAll--;
      void unsubscribe?.();
    };
    const finish = () => {
      cleanup();
      res.end();
    };
    res.on('close', cleanup);

    const frame = (event: string, data: object, id?: string) =>
      res.write(
        `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      );
    const recheck = async () => {
      const member = await this.memberships
        .existsBy({ teamId, userId })
        .catch(() => true); // a database hiccup is no reason to drop everyone
      if (!member) finish();
    };
    const send = (event: LiveEvent) => {
      if (ended) return;
      if (event.type === 'activity')
        frame('activity', event.activity, event.activity.id);
      else {
        const { kind, id, instanceId } = event;
        frame('changed', { kind, id, ...(instanceId ? { instanceId } : {}) });
        if (kind === 'member' && id === userId) void recheck();
      }
    };

    // Subscribe first, then replay, holding live events back until the replay
    // is sent: nothing falls between the two.
    let held: LiveEvent[] | null = [];
    try {
      unsubscribe = await this.live.subscribe(
        teamId,
        (event) => (held ? held.push(event) : send(event)),
        finish,
      );
    } catch {
      cleanup();
      throw new ServiceUnavailableException(
        'Live events are not available. Try again.',
      );
    }
    let replay: ActivityDto[] | 'reset' | null = null;
    let head = '0';
    try {
      if (cursor !== undefined)
        replay = await this.activity.replay(teamId, cursor);
      if (!Array.isArray(replay)) head = await this.activity.head(teamId);
    } catch (error) {
      cleanup();
      throw error;
    }
    if (ended) {
      void unsubscribe();
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let replayed: (id: string) => boolean;
    if (Array.isArray(replay)) {
      for (const activity of replay) frame('activity', activity, activity.id);
      const ids = new Set(replay.map((activity) => activity.id));
      replayed = (id) => ids.has(id);
    } else {
      // No cursor: `ready` gives the browser one, so its next reconnect replays from here.
      frame(replay ?? 'ready', {}, head);
      replayed = (id) => BigInt(id) <= BigInt(head);
    }
    for (const event of held)
      if (event.type !== 'activity' || !replayed(event.activity.id))
        send(event);
    held = null;
    if (ended) return;
    timers.push(
      setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS),
      setInterval(() => void recheck(), this.recheckMs),
    );
  }
}
