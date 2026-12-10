import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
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
import { ApiPage, sendPage } from '../../common/pagination.js';
import type { Membership } from '../teams/entities.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import {
  InstanceConflictDto,
  SavedSettingsDto,
  SaveSettingsDto,
  SettingsFileDto,
  SettingsRefusedDto,
  SettingsVersionDto,
  SettingsVersionsQuery,
} from './dto.js';
import { rolesFor } from './permissions.js';
import { FILE_PATHS } from './settings-files.js';
import { SettingsService } from './settings.service.js';

/** An instance's odoo.conf lines and requirements.txt, each a file with versions (T-068). */
@ApiTags('instances')
@ApiCookieAuth()
@ApiNotFoundResponse({
  description:
    'Not in your team, or a kind other than odoo-conf and requirements',
})
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@ApiParam({ name: 'instanceId', type: String, example: 'k3x9m2pa' })
@ApiParam({ name: 'kind', enum: Object.keys(FILE_PATHS) })
@Controller('teams/:teamId/instances/:instanceId/settings/:kind')
@UseGuards(TeamGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOkResponse({
    type: SettingsFileDto,
    description:
      "The current file, with Zillsh's managed lines (odoo-conf), a version being applied, the latest failure and the repositories' requirements (requirements). Developers read secret-looking odoo-conf values as ********",
  })
  get(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('kind') kind: string,
  ): Promise<SettingsFileDto> {
    return this.settings.get(me.teamId, instanceId, kind, me.role);
  }

  @Put()
  @TeamRoles(...rolesFor('settings'))
  @ApiAcceptedResponse({
    type: SavedSettingsDto,
    description:
      'Stored as a pending version; instance_configure applies it and restarts Odoo. Restoring an older version is saving its text',
  })
  @ApiOkResponse({
    type: SavedSettingsDto,
    description: 'The text is the current file: nothing stored, nothing runs',
  })
  @ApiBadRequestResponse({
    type: SettingsRefusedDto,
    description: 'The text breaks a rule: each problem with its line',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code conflict: basedOn is not the applied version. busy: something runs on the instance. no_database: no update has created its database yet. removing: it is being removed',
  })
  async save(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('kind') kind: string,
    @Body() body: SaveSettingsDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SavedSettingsDto> {
    const { queued, body: saved } = await this.settings.save(
      me.teamId,
      instanceId,
      kind,
      body,
      me.userId,
    );
    res.status(queued ? 202 : 200);
    return saved;
  }

  @Get('versions')
  @ApiPage(
    SettingsVersionDto,
    'Every version kept (at most 50), newest first. Developers read secret-looking odoo-conf values as ********',
  )
  async versions(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('kind') kind: string,
    @Query() query: SettingsVersionsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SettingsVersionDto[]> {
    const { rows, total } = await this.settings.versions(
      me.teamId,
      instanceId,
      kind,
      query,
      me.role,
    );
    return sendPage(res, rows, total);
  }
}
