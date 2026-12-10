import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '../teams/entities.js';
import { CurrentMembership, TeamGuard } from '../teams/team.guard.js';
import { OverviewDto } from './dto.js';
import { OverviewService } from './overview.service.js';

@ApiTags('overview')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/overview')
@UseGuards(TeamGuard)
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @ApiOkResponse({
    type: OverviewDto,
    description:
      "The team's Overview dashboard, in one call: the stat tiles, the server and update charts, what needs attention, recent activity and the production instances",
  })
  get(@CurrentMembership() me: Membership): Promise<OverviewDto> {
    return this.overview.get(me.teamId);
  }
}
