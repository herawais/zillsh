import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
  ApiParam,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiPage, sendPage } from '../../common/pagination.js';
import { CurrentUser } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import { BackupsService } from './backups.service.js';
import {
  BackupDto,
  BackupsQuery,
  DownloadDto,
  QueuedRunDto,
  RestoreDto,
  StorageDto,
  StorageInputDto,
} from './dto.js';

@ApiTags('backups')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId')
@UseGuards(TeamGuard)
export class BackupsController {
  constructor(private readonly backups: BackupsService) {}

  @Get('backup-storage')
  @ApiOkResponse({
    type: StorageDto,
    description: 'Never includes the secret key',
  })
  getStorage(@CurrentMembership() me: Membership): Promise<StorageDto> {
    return this.backups.getStorage(me.teamId);
  }

  @Put('backup-storage')
  @TeamRoles('owner')
  @ApiOkResponse({ type: StorageDto })
  @ApiUnprocessableEntityResponse({
    description: 'The storage refused a test write; the message says why',
  })
  @ApiForbiddenResponse()
  setStorage(
    @CurrentMembership() me: Membership,
    @Body() body: StorageInputDto,
  ): Promise<StorageDto> {
    return this.backups.setStorage(me.teamId, body);
  }

  @Get('backups')
  @ApiPage(BackupDto, 'Newest first. `q` searches the source host name')
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: BackupsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BackupDto[]> {
    const { rows, total } = await this.backups.list(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Get('instances/:instanceId/backups')
  @ApiPage(BackupDto, "The instance's backups, newest first")
  async listOfInstance(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: BackupsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BackupDto[]> {
    const { rows, total } = await this.backups.listOfInstance(
      me.teamId,
      instanceId,
      query,
    );
    return sendPage(res, rows, total);
  }

  @Post('instances/:instanceId/backups')
  @HttpCode(202)
  @TeamRoles(...MANAGERS)
  @ApiAcceptedResponse({ type: BackupDto, description: 'The queued backup' })
  @ApiConflictResponse({
    description: 'No storage yet, or the instance is not running',
  })
  @ApiForbiddenResponse()
  backUp(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
  ): Promise<BackupDto> {
    return this.backups.backUp(me.teamId, instanceId, user.id);
  }

  @Post('backups/:backupId/restore')
  @HttpCode(202)
  @TeamRoles('owner')
  @ApiAcceptedResponse({ type: QueuedRunDto })
  @ApiConflictResponse({
    description:
      "Not finished, another instance's backup into a production instance, an instance without a database, or an update or settings change on its way",
  })
  @ApiForbiddenResponse()
  restore(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('backupId', ParseUUIDPipe) backupId: string,
    @Body() body: RestoreDto,
  ): Promise<QueuedRunDto> {
    return this.backups.restore(
      me.teamId,
      backupId,
      body.instanceId,
      body.confirm,
      user.id,
    );
  }

  @Get('backups/:backupId/download')
  @TeamRoles(...MANAGERS)
  @ApiOkResponse({
    type: DownloadDto,
    description: 'Pre-signed links, valid 15 minutes',
  })
  @ApiForbiddenResponse()
  download(
    @CurrentMembership() me: Membership,
    @Param('backupId', ParseUUIDPipe) backupId: string,
  ): Promise<DownloadDto> {
    return this.backups.download(me.teamId, backupId);
  }
}
