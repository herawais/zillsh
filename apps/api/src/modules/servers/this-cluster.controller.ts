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
import { NewThisServerDto, ServerDto, ThisClusterDto } from './dto.js';
import { ThisClusterService } from './this-cluster.service.js';

/** "This cluster": the Kubernetes cluster Zillsh runs in, which one team at a time can add. */
@ApiTags('servers')
@ApiCookieAuth()
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/this-cluster')
@UseGuards(TeamGuard)
export class ThisClusterController {
  constructor(private readonly thisCluster: ThisClusterService) {}

  @Get()
  @ApiOkResponse({ type: ThisClusterDto })
  @ApiNotFoundResponse({ description: 'Not in your team' })
  status(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
  ): Promise<ThisClusterDto> {
    return this.thisCluster.status(me.teamId, user.id);
  }

  @Post()
  @TeamRoles(...MANAGERS)
  @ApiCreatedResponse({
    type: ServerDto,
    description:
      'The new server, of kind `cluster`, with its check (a cluster_check run) queued as latestRun',
  })
  @ApiNotFoundResponse({
    description:
      "Not in your team, or Zillsh isn't set up to run Odoo in a cluster",
  })
  @ApiConflictResponse({
    description: 'A team uses this cluster already',
  })
  @ApiForbiddenResponse()
  add(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Body() body: NewThisServerDto,
  ): Promise<ServerDto> {
    return this.thisCluster.add(me.teamId, user.id, body.name);
  }
}
