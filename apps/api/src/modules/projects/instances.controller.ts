import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import {
  InstanceDetailDto,
  InstanceSettingsDto,
  InstanceSettingsInput,
  SettingsErrorsDto,
} from './dto.js';
import { InstanceSettingsService } from './instance-settings.service.js';
import { ProjectsService } from './projects.service.js';

@ApiTags('projects')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/instances')
@UseGuards(TeamGuard)
export class InstancesController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly settings: InstanceSettingsService,
  ) {}

  @Get(':instanceId')
  @ApiOkResponse({ type: InstanceDetailDto })
  get(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<InstanceDetailDto> {
    return this.projects.getInstance(me.teamId, instanceId);
  }

  @Get(':instanceId/settings')
  @ApiOkResponse({ type: InstanceSettingsDto })
  getSettings(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<InstanceSettingsDto> {
    return this.settings.get(me.teamId, instanceId);
  }

  @Put(':instanceId/settings')
  @TeamRoles(...MANAGERS)
  @ApiAcceptedResponse({
    type: InstanceSettingsDto,
    description:
      'Stored as pending; `pending.runId` is the run applying them, which restarts the instance',
  })
  @ApiOkResponse({
    type: InstanceSettingsDto,
    description: 'Nothing changed, so no run',
  })
  @ApiBadRequestResponse({
    type: SettingsErrorsDto,
    description: 'Settings that break a rule, each named by field and line',
  })
  @ApiForbiddenResponse({
    description: 'Developers; and admins, on a production instance',
  })
  @ApiConflictResponse({
    description:
      'A change is being applied, the instance is being removed, or it was never deployed',
  })
  async putSettings(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: InstanceSettingsInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InstanceSettingsDto> {
    const { queued, settings } = await this.settings.update(
      me.teamId,
      instanceId,
      body,
      { userId: me.userId, role: me.role },
    );
    if (queued) res.status(202);
    return settings;
  }
}
