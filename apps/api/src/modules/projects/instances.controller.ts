import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '../teams/entities.js';
import { CurrentMembership, TeamGuard } from '../teams/team.guard.js';
import { InstanceDetailDto } from './dto.js';
import { ProjectsService } from './projects.service.js';

@ApiTags('projects')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/instances')
@UseGuards(TeamGuard)
export class InstancesController {
  constructor(private readonly projects: ProjectsService) {}

  @Get(':instanceId')
  @ApiOkResponse({ type: InstanceDetailDto })
  get(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<InstanceDetailDto> {
    return this.projects.getInstance(me.teamId, instanceId);
  }
}
