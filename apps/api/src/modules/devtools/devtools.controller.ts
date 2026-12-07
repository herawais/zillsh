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
import {
  IsBase64,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import {
  ShellSessionError,
  ShellSessions,
} from '../../engine/ssh/shell-sessions.js';
import { CurrentUser } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { CurrentMembership, TeamGuard } from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import { DevtoolsService } from './devtools.service.js';

class LogDto {
  @ApiProperty({
    type: [String],
    description: 'Oldest first, as journalctl prints them',
  })
  lines: string[];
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
  @ApiQuery({
    name: 'lines',
    type: Number,
    required: false,
    description: '1 to 2000, 200 when left out',
  })
  @ApiOkResponse({ type: LogDto })
  @ApiServiceUnavailableResponse({
    description: 'The server could not be reached',
  })
  log(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query('lines') lines?: string,
  ): Promise<LogDto> {
    return this.devtools.log(me.teamId, instanceId, Number(lines ?? 200));
  }

  @Get('mail')
  @ApiOkResponse({
    type: [MailSummaryDto],
    description: 'Newest first, at most 100. 404 on production',
  })
  @ApiServiceUnavailableResponse({
    description: "The server's mail catcher could not be reached",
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
    description: "The server's mail catcher could not be reached",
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
