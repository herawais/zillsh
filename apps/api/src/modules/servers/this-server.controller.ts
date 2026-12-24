import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import { NewThisServerDto, ServerDto, ThisServerDto } from './dto.js';
import { ThisServerService } from './this-server.service.js';

/** "This server": the machine Zillsh runs on, which one team at a time can add. */
@ApiTags('servers')
@ApiCookieAuth()
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/this-server')
@UseGuards(TeamGuard)
export class ThisServerController {
  constructor(private readonly thisServer: ThisServerService) {}

  @Get()
  @ApiOkResponse({ type: ThisServerDto })
  @ApiNotFoundResponse({ description: 'Not in your team' })
  status(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
  ): Promise<ThisServerDto> {
    return this.thisServer.status(me.teamId, user.id);
  }

  @Post()
  @TeamRoles(...MANAGERS)
  @ApiCreatedResponse({
    type: ServerDto,
    description: 'The new server, with its bootstrap queued',
  })
  @ApiNotFoundResponse({
    description:
      "Not in your team, or the installer didn't prepare this server",
  })
  @ApiConflictResponse({
    description:
      'A team manages this server already, or Zillsh runs on Kubernetes, where there is none',
  })
  @ApiForbiddenResponse()
  add(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Body() body: NewThisServerDto,
  ): Promise<ServerDto> {
    return this.thisServer.add(me.teamId, user.id, body.name);
  }
}
