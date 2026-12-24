import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBase64,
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
import type { Response } from 'express';
import { POD_CURSOR } from '../../engine/cluster/pod-log.js';
import {
  ShellSessionError,
  ShellSessions,
} from '../../engine/ssh/shell-sessions.js';
import { CurrentUser } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { CurrentMembership, TeamGuard } from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import { DevtoolsService } from './devtools.service.js';
import {
  CURSOR,
  CURSOR_MAX,
  GREP_MAX,
  GREP_TEXT,
  LINES_MAX,
  LOG_RANGES,
  type LogRange,
} from './journal.js';

class LogDto {
  @ApiProperty({
    type: [String],
    description:
      'Oldest first, as journalctl prints them (short-iso). In the cluster, the name of the pod is in place of the host',
  })
  lines: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The oldest line's cursor: send it as before for the lines before them. Null when nothing older is left (or, with grep, nothing older matches)",
  })
  cursor: string | null;

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'In the cluster only, the pods the log was read from: that of a pod that was replaced or stopped is gone. Empty when there is none.',
  })
  pods?: string[];
}

class LogQuery {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: LINES_MAX,
    description: '200 when left out, or 2000 with before',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LINES_MAX)
  lines?: number;

  @ApiPropertyOptional({
    maxLength: CURSOR_MAX,
    description:
      "The lines before this cursor, a previous answer's cursor, URL-encoded",
  })
  @IsOptional()
  @IsString()
  @MaxLength(CURSOR_MAX)
  @Matches(new RegExp(`${CURSOR.source}|${POD_CURSOR.source}`), {
    message: 'before must be a cursor this log returned',
  })
  before?: string;

  @ApiPropertyOptional({
    minLength: 1,
    maxLength: GREP_MAX,
    description:
      'Only lines matching it, searched on the server (journalctl --grep): a regular expression, case-insensitive when all lowercase. 400 when it is not a valid one. In the cluster, plain text instead, in any case when it is all lowercase, and never a 400',
  })
  @IsOptional()
  @IsString()
  @Length(1, GREP_MAX)
  @Matches(GREP_TEXT, { message: 'grep must be printable text' })
  grep?: string;
}

class LogDownloadQuery {
  @ApiProperty({ enum: Object.keys(LOG_RANGES) })
  @IsIn(Object.keys(LOG_RANGES))
  range: LogRange;
}

class MailSummaryDto {
  @ApiProperty() id: string;
  @ApiProperty() from: string;
  @ApiProperty({ type: [String] }) to: string[];
  @ApiProperty() subject: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  createdAt: string | null;
}

class MailDto {
  @ApiProperty() id: string;
  @ApiProperty() from: string;
  @ApiProperty({ type: [String] }) to: string[];
  @ApiProperty() subject: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) date:
    string | null;
  @ApiProperty() text: string;
  @ApiProperty({ description: 'Untrusted: show it only in a sandboxed frame' })
  html: string;
}

class OpenShellDto {
  @ApiPropertyOptional({ minimum: 20, maximum: 400, default: 120 })
  @IsOptional()
  @IsInt()
  @Min(20)
  @Max(400)
  cols?: number;

  @ApiPropertyOptional({ minimum: 5, maximum: 200, default: 32 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(200)
  rows?: number;
}

class ShellDto {
  @ApiProperty({ format: 'uuid' }) sessionId: string;
}

// 64 KB of input, base64 encoded.
const MAX_INPUT_BASE64 = Math.ceil((64 * 1024) / 3) * 4;

class ShellInputDto {
  @ApiProperty({
    description: 'Keystrokes, base64 encoded, at most 64 KB before encoding',
  })
  @IsString()
  @MaxLength(MAX_INPUT_BASE64)
  @IsBase64()
  data: string;
}

/** The session store's errors in HTTP: unknown or someone else's is 404, ended is 409. */
function shellCall<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (!(error instanceof ShellSessionError)) throw error;
    if (error.message === 'This shell has ended')
      throw new ConflictException(error.message);
    throw new NotFoundException(error.message);
  }
}

/**
 * A session belongs to one user, on one instance, in one team: the URL must name all three,
 * and the guard has checked the user is still in the team.
 */
export const ownerKey = (me: Membership, instanceId: string, user: User) =>
  `${me.teamId}/${instanceId}/${user.id}`;

@ApiTags('devtools')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team, or no such instance' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/instances/:instanceId')
@UseGuards(TeamGuard)
export class DevtoolsController {
  constructor(
    private readonly devtools: DevtoolsService,
    private readonly shells: ShellSessions,
  ) {}

  @Get('log')
  @ApiOkResponse({
    type: LogDto,
    description:
      'The newest lines, or with before the ones before them. Every role',
  })
  @ApiBadRequestResponse({
    description:
      "A parameter out of its limits; grep not a valid regular expression; before not a cursor of this instance's log",
  })
  @ApiServiceUnavailableResponse({
    description: 'The server, or Kubernetes, could not be reached',
  })
  log(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: LogQuery,
  ): Promise<LogDto> {
    return this.devtools.log(me.teamId, instanceId, query);
  }

  @Get('log/download')
  @ApiProduces('text/plain')
  @ApiOkResponse({
    description:
      'The log of the last hour, day or week as a file (Content-Disposition: attachment; filename="<name>-<range>.log"), oldest line first. At most 50 MB: a longer one ends with a line saying it stopped there. Every role',
  })
  @ApiBadRequestResponse({ description: 'range is not 1h, 24h or 7d' })
  async downloadLog(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: LogDownloadQuery,
    @Res() res: Response,
  ): Promise<void> {
    await this.devtools.download(me.teamId, instanceId, query.range, res);
  }

  @Get('mail')
  @ApiOkResponse({
    type: [MailSummaryDto],
    description: 'Newest first, at most 100. 404 on production',
  })
  @ApiServiceUnavailableResponse({
    description:
      'The mail catcher of the server or the cluster could not be reached',
  })
  mails(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<MailSummaryDto[]> {
    return this.devtools.mails(me.teamId, instanceId);
  }

  @Get('mail/:messageId')
  @ApiOkResponse({ type: MailDto })
  @ApiServiceUnavailableResponse({
    description:
      'The mail catcher of the server or the cluster could not be reached',
  })
  mail(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('messageId') messageId: string,
  ): Promise<MailDto> {
    return this.devtools.mail(me.teamId, instanceId, messageId);
  }

  @Post('shell')
  @ApiCreatedResponse({ type: ShellDto })
  @ApiForbiddenResponse({
    description: 'Developers cannot open a shell on production',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many shells are open' })
  @ApiConflictResponse({
    description:
      'code stopped: the instance is stopped, start it first. Without a code: its server has no trusted host key yet, or in the cluster none of its pods is running',
  })
  @ApiServiceUnavailableResponse({
    description: 'Kubernetes could not be reached, or refused the shell',
  })
  openShell(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
    @Body() body: OpenShellDto,
  ): Promise<ShellDto> {
    return this.devtools.openShell(
      me.teamId,
      instanceId,
      ownerKey(me, instanceId, user),
      me.role,
      body,
    );
  }

  @Get('shell/:sessionId/output')
  @ApiProduces('text/event-stream')
  @ApiQuery({
    name: 'offset',
    type: Number,
    required: false,
    description: 'Resume from this byte',
  })
  @ApiOkResponse({
    description: 'Server-sent events: see docs/api/web-shell.md',
  })
  output(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Query('offset') offset: string | undefined,
    @Res() res: Response,
  ): void {
    const owner = ownerKey(me, instanceId, user);
    // Throws 404 before any byte is written, so the error is a normal JSON answer.
    shellCall(() =>
      this.shells.read(sessionId, owner, Number.MAX_SAFE_INTEGER),
    );
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const send = (event: string, data: object) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    let next = Math.max(Math.trunc(Number(offset ?? 0)) || 0, 0);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    let unsubscribe = () => {};
    res.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
    unsubscribe = this.shells.subscribe(sessionId, owner, next, {
      onData: (chunk, end) => {
        next = end;
        send('output', { data: chunk.toString('base64'), offset: end });
      },
      onClose: () => {
        send('end', { offset: next });
        res.end();
      },
    });
  }

  @Post('shell/:sessionId/input')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The shell has ended' })
  input(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() body: ShellInputDto,
  ): void {
    shellCall(() =>
      this.shells.write(
        sessionId,
        ownerKey(me, instanceId, user),
        Buffer.from(body.data, 'base64'),
      ),
    );
  }

  @Delete('shell/:sessionId')
  @HttpCode(204)
  @ApiNoContentResponse()
  close(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ): void {
    shellCall(() =>
      this.shells.close(sessionId, ownerKey(me, instanceId, user)),
    );
  }
}
