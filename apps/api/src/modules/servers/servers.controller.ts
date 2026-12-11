import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnprocessableEntityResponse,
  ApiParam,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiPage, PageQuery, sendPage } from '../../common/pagination.js';
import { CurrentUser } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import {
  BootstrapDto,
  EditServerDto,
  NewServerDto,
  RunDto,
  RunSummaryDto,
  ScannedHostKeyDto,
  ServerDto,
  ServersQuery,
  ServerSummaryDto,
} from './dto.js';
import { ServersService } from './servers.service.js';

@ApiTags('servers')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/servers')
@UseGuards(TeamGuard)
export class ServersController {
  constructor(private readonly servers: ServersService) {}

  @Get()
  @ApiPage(ServerSummaryDto, 'By name. `q` searches the name and the host')
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: ServersQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ServerSummaryDto[]> {
    const { rows, total } = await this.servers.list(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Post()
  @TeamRoles(...MANAGERS)
  @ApiCreatedResponse({
    type: ServerDto,
    description: 'The new server, with the public key to install on it',
  })
  @ApiForbiddenResponse()
  create(
    @CurrentMembership() me: Membership,
    @Body() body: NewServerDto,
  ): Promise<ServerDto> {
    return this.servers.create(me.teamId, body);
  }

  @Get(':serverId')
  @ApiOkResponse({ type: ServerDto })
  get(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
  ): Promise<ServerDto> {
    return this.servers.get(me.teamId, serverId);
  }

  @Patch(':serverId')
  @TeamRoles(...MANAGERS)
  @ApiOkResponse({
    type: ServerDto,
    description:
      'The server. A new host, port or user clears its trusted host key and makes it `new`: scan, confirm the fingerprint and bootstrap it again. Until then nothing runs on it',
  })
  @ApiBadRequestResponse({
    description:
      'A field breaks the rules of adding a server, or "This server" was given anything but a name',
  })
  @ApiConflictResponse({
    description:
      'A run is queued or running, or another server of the team has that name',
  })
  @ApiForbiddenResponse()
  edit(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Body() body: EditServerDto,
  ): Promise<ServerDto> {
    return this.servers.edit(me.teamId, serverId, body, me.userId);
  }

  @Post(':serverId/host-key/scan')
  @HttpCode(200)
  @TeamRoles(...MANAGERS)
  @ApiOkResponse({
    type: ScannedHostKeyDto,
    description: 'The fingerprint of the host key the server offers',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The server could not be reached; the message says why',
  })
  @ApiForbiddenResponse()
  scanHostKey(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
  ): Promise<ScannedHostKeyDto> {
    return this.servers.scanHostKey(me.teamId, serverId);
  }

  @Post(':serverId/bootstrap')
  @HttpCode(202)
  @TeamRoles(...MANAGERS)
  @ApiAcceptedResponse({ type: RunDto, description: 'The queued run' })
  @ApiConflictResponse({
    description: 'A run is active, or the fingerprint does not match',
  })
  @ApiForbiddenResponse()
  bootstrap(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Body() body: BootstrapDto,
  ): Promise<RunDto> {
    return this.servers.bootstrap(
      me.teamId,
      serverId,
      user.id,
      body.fingerprint,
    );
  }

  @Get(':serverId/runs')
  @ApiPage(RunSummaryDto, 'Newest first. `q` searches the playbook')
  async listRuns(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RunSummaryDto[]> {
    const { rows, total } = await this.servers.listRuns(
      me.teamId,
      serverId,
      query,
    );
    return sendPage(res, rows, total);
  }

  @Get(':serverId/runs/:runId')
  @ApiQuery({
    name: 'logOffset',
    type: Number,
    required: false,
  })
  @ApiOkResponse({ type: RunDto })
  getRun(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Query('logOffset') logOffset?: string,
  ): Promise<RunDto> {
    return this.servers.getRun(
      me.teamId,
      serverId,
      runId,
      Math.max(0, Number.parseInt(logOffset ?? '0', 10) || 0),
    );
  }

  @Delete(':serverId')
  @HttpCode(204)
  @TeamRoles(...MANAGERS)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'A run is queued or running' })
  @ApiForbiddenResponse()
  remove(
    @CurrentMembership() me: Membership,
    @Param('serverId', ParseUUIDPipe) serverId: string,
  ): Promise<void> {
    return this.servers.remove(me.teamId, serverId);
  }
}
