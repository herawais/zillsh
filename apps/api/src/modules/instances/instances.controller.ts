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
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiUnprocessableEntityResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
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
  AttachedRepositoryDto,
  AttachRepositoryDto,
  BranchesDto,
  BranchesQuery,
  ChangeRepositoryDto,
  CopyDto,
  CreatedInstanceDto,
  DatabaseDto,
  DetachedDto,
  HistoryItemDto,
  HistoryQuery,
  InstanceChangeDto,
  InstanceConflictDto,
  InstanceDetailDto,
  InstanceDto,
  InstancesQuery,
  NewInstanceDto,
  QueuedUpdateDto,
  RemovalDto,
  RemoveInstanceDto,
  RepositoryChangeDto,
  RepositoryDto,
  RepositoryOrderDto,
  RepositoryOrderResultDto,
  RestartDto,
  StopStartDto,
  UpdateDto,
  UpdateInstanceDto,
  UpdateLogDto,
  UpdateNowDto,
  UpdatesQuery,
} from './dto.js';
import { HistoryService } from './history.service.js';
import { InstancesService } from './instances.service.js';
import { rolesFor } from './permissions.js';
import { RepositoriesService } from './repositories.service.js';
import { SettingsService } from './settings.service.js';
import { UpdatesService } from './updates.service.js';

const offset = (value?: string) =>
  Math.max(0, Number.parseInt(value ?? '0', 10) || 0);
const actor = (me: Membership) => ({ userId: me.userId, role: me.role });

@ApiTags('instances')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/instances')
@UseGuards(TeamGuard)
export class InstancesController {
  constructor(
    private readonly instances: InstancesService,
    private readonly repositories: RepositoriesService,
    private readonly updates: UpdatesService,
    private readonly settings: SettingsService,
    private readonly history: HistoryService,
  ) {}

  @Get()
  @ApiPage(InstanceDto, 'By name. `q` searches the name and the host name')
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: InstancesQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InstanceDto[]> {
    const { rows, total } = await this.instances.list(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Post()
  @TeamRoles(...rolesFor('create'))
  @ApiCreatedResponse({
    type: CreatedInstanceDto,
    description:
      'Stored as creating, with the queued update that creates its database. adminPassword is shown only here',
  })
  @ApiBadRequestResponse({ description: 'A field breaks a rule' })
  @ApiConflictResponse({
    description:
      'The name or host name is taken, the server is not ready, or the team has no base domain for an instance without a domain',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  create(
    @CurrentMembership() me: Membership,
    @Body() body: NewInstanceDto,
  ): Promise<CreatedInstanceDto> {
    return this.instances.create(me.teamId, body, me.userId);
  }

  @Get(':instanceId')
  @ApiOkResponse({ type: InstanceDetailDto })
  get(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<InstanceDetailDto> {
    return this.instances.get(me.teamId, instanceId);
  }

  @Patch(':instanceId')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({
    type: InstanceChangeDto,
    description:
      'The instance, and the update a change queued. Before an update created the database, a change waits for the one that will. A backup storage change queues nothing. Domains are changed under /domains',
  })
  @ApiBadRequestResponse({
    description: 'An unknown field, domain included since T-084',
  })
  @ApiNotFoundResponse({
    description: 'The instance, or the backup storage, is not in your team',
  })
  @ApiForbiddenResponse({
    description: 'Developers; and admins, for Production',
  })
  @ApiConflictResponse({
    description:
      'The instance, or the backup storage it picks, is being removed. code stopped: a change that queues an update, on a stopped instance',
  })
  change(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: UpdateInstanceDto,
  ): Promise<InstanceChangeDto> {
    return this.instances.change(me.teamId, instanceId, body, actor(me));
  }

  @Delete(':instanceId')
  @HttpCode(202)
  @TeamRoles(...rolesFor('remove'))
  @ApiBody({ type: RemoveInstanceDto, required: false })
  @ApiAcceptedResponse({
    type: RemovalDto,
    description:
      'Being removed from its server, after its final backup when asked; then it is deleted with its repositories and updates. Activity names where the kept database and filestore went',
  })
  @ApiBadRequestResponse({
    description:
      "A production instance without confirmName equal to the instance's name; finalBackup with deleteBackups, or with no storage to go to (none picked, and the team has no default)",
  })
  @ApiForbiddenResponse({
    description: 'Developers; and admins, for a production instance',
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      "Already being removed (no code), or finalBackup while the instance's backup storage isn't ready. code no_database: finalBackup on an instance without a database. server_not_ready: its server is new",
  })
  remove(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: RemoveInstanceDto,
  ): Promise<RemovalDto> {
    return this.instances.remove(me.teamId, instanceId, body, actor(me));
  }

  @Get(':instanceId/database')
  @ApiOkResponse({
    type: DatabaseDto,
    description:
      'How to reach its database, and its daily sizes of the last 30 days. Every role',
  })
  database(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<DatabaseDto> {
    return this.instances.database(me.teamId, instanceId);
  }

  @Get(':instanceId/repositories')
  @ApiOkResponse({
    type: [RepositoryDto],
    description:
      'In addons path order: Addons by position, the Enterprise one last',
  })
  repositoriesOf(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<RepositoryDto[]> {
    return this.repositories.list(me.teamId, instanceId, me.role);
  }

  @Post(':instanceId/repositories')
  @TeamRoles(...rolesFor('change'))
  @ApiNotFoundResponse({
    description: 'The instance, or a submodule key, is not in your team',
  })
  @ApiCreatedResponse({
    type: AttachedRepositoryDto,
    description:
      'Attached, with its deploy key, webhook URL and secret. Nothing is queued: deploy it with an Update now',
  })
  @ApiBadRequestResponse({
    description:
      "A bad URL or branch, or an Enterprise branch other than the instance's Odoo version",
  })
  @ApiConflictResponse({
    description:
      'A second Enterprise repository, or the instance is being removed',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  attach(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: AttachRepositoryDto,
  ): Promise<AttachedRepositoryDto> {
    return this.repositories.attach(me.teamId, instanceId, body, me.userId);
  }

  @Get(':instanceId/repositories/branches')
  @ApiOkResponse({
    type: BranchesDto,
    description:
      "A public HTTPS repository's branches, before it is attached, read from git's smart HTTP ref advertisement",
  })
  @ApiBadRequestResponse({ description: 'url is not an HTTPS repository URL' })
  @ApiUnprocessableEntityResponse({
    description:
      "The branches couldn't be read: the message says what to do (not found, private, no answer in 10 seconds, unreachable)",
  })
  branchesOf(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: BranchesQuery,
  ): Promise<BranchesDto> {
    return this.repositories.branchesOf(me.teamId, instanceId, query.url);
  }

  @Get(':instanceId/repositories/:repositoryId/branches')
  @ApiOkResponse({
    type: BranchesDto,
    description:
      "An attached repository's branches: over SSH with its deploy key, or over HTTPS",
  })
  @ApiBadRequestResponse({
    description:
      "The Enterprise repository: its branch is the instance's Odoo version",
  })
  @ApiUnprocessableEntityResponse({
    description:
      "The branches couldn't be read: the message says what to do (add the deploy key, not found, no answer in 10 seconds, unreachable)",
  })
  branches(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('repositoryId') repositoryId: string,
  ): Promise<BranchesDto> {
    return this.repositories.branches(me.teamId, instanceId, repositoryId);
  }

  @Put(':instanceId/repositories/order')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({ type: RepositoryOrderResultDto })
  @ApiBadRequestResponse({
    description:
      'ids does not name every Addons repository of the instance exactly once',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  reorder(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: RepositoryOrderDto,
  ): Promise<RepositoryOrderResultDto> {
    return this.repositories.reorder(
      me.teamId,
      instanceId,
      body.ids,
      actor(me),
    );
  }

  @Patch(':instanceId/repositories/:repositoryId')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({ type: RepositoryChangeDto })
  @ApiNotFoundResponse({
    description:
      'The instance, the repository, or a submodule key, is not in your team',
  })
  @ApiBadRequestResponse({
    description:
      'A bad branch, or any branch change of the Enterprise repository',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  changeRepository(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('repositoryId') repositoryId: string,
    @Body() body: ChangeRepositoryDto,
  ): Promise<RepositoryChangeDto> {
    return this.repositories.change(
      me.teamId,
      instanceId,
      repositoryId,
      body,
      actor(me),
    );
  }

  @Delete(':instanceId/repositories/:repositoryId')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({ type: DetachedDto })
  @ApiForbiddenResponse({ description: 'Developers' })
  detach(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('repositoryId') repositoryId: string,
  ): Promise<DetachedDto> {
    return this.repositories.detach(
      me.teamId,
      instanceId,
      repositoryId,
      me.userId,
    );
  }

  @Get(':instanceId/updates')
  @ApiPage(
    UpdateDto,
    'Newest first. `q` searches the repositories, their commits and messages',
  )
  async updatesOf(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: UpdatesQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UpdateDto[]> {
    const { rows, total } = await this.updates.list(
      me.teamId,
      instanceId,
      query,
    );
    return sendPage(res, rows, total);
  }

  @Get(':instanceId/history')
  @ApiPage(
    HistoryItemDto,
    "The instance's updates, backups and restores, newest first (T-121). `q` searches an update's repositories, their commits and messages, a backup's storage name, and a restore's backup: its storage's and its instance's names",
  )
  async historyOf(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Query() query: HistoryQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<HistoryItemDto[]> {
    const { rows, total } = await this.history.list(
      me.teamId,
      instanceId,
      query,
    );
    return sendPage(res, rows, total);
  }

  @Get(':instanceId/updates/:updateId')
  @ApiQuery({
    name: 'logOffset',
    type: Number,
    required: false,
    description: 'Return the log from this character on',
  })
  @ApiOkResponse({ type: UpdateLogDto })
  update(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('updateId', ParseUUIDPipe) updateId: string,
    @Query('logOffset') logOffset?: string,
  ): Promise<UpdateLogDto> {
    return this.updates.get(me.teamId, instanceId, updateId, offset(logOffset));
  }

  @Post(':instanceId/updates')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: QueuedUpdateDto,
    description:
      "Update now: every repository to its branch's head. Deploying a newly attached repository is one, with trigger repository. adminPassword only when this update creates the database",
  })
  @ApiConflictResponse({
    description:
      'Being removed, or its database is being created by an update not finished yet. code stopped: it is stopped, start it first',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  updateNow(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: UpdateNowDto,
  ): Promise<QueuedUpdateDto> {
    return this.updates.updateNow(
      me.teamId,
      instanceId,
      body.upgrade,
      me.userId,
    );
  }

  @Post(':instanceId/restart')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: RestartDto,
    description:
      'Restarts Odoo with its current settings: instance_configure with both files as applied. Its outcome is recorded as instance.restarted or instance.restart_failed',
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code busy: something runs on the instance (an update, a settings change, a restart, a stop or start, a domains run, a backup, a restore). no_database: no update has created its database yet. removing: it is being removed. stopped: it is stopped, start it first',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  restart(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<RestartDto> {
    return this.settings.restart(me.teamId, instanceId, me.userId);
  }

  @Post(':instanceId/stop')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: StopStartDto,
    description:
      "Stop, for the roles of Restart: the instance_stop run, which shuts Odoo down and disables its unit, so a reboot doesn't start it, and makes its site answer every domain with Zillsh's 503 page. The instance is stopped once the run succeeds: instance.stopped, or instance.stop_failed",
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code stopped: it is stopped already. busy, no_database, removing and server_not_ready: as for a restart',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  stop(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<StopStartDto> {
    return this.settings.stop(me.teamId, instanceId, me.userId);
  }

  @Post(':instanceId/start')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: StopStartDto,
    description:
      "Start, for the roles of Restart: the instance_start run, which serves Odoo again, enables and starts its unit and waits for Odoo. The instance is running once the run succeeds (instance.started); a stopped one is running after a failed run too (instance.start_failed), unless the server couldn't be reached. On an instance that isn't stopped, it makes sure Odoo runs, without restarting it; a failed run leaves its status",
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code busy, no_database, removing and server_not_ready: as for a restart',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  start(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<StopStartDto> {
    return this.settings.start(me.teamId, instanceId, me.userId);
  }

  @Post(':instanceId/copy')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: QueuedUpdateDto,
    description:
      "The update that makes this instance's database a neutralized copy of the source's",
  })
  @ApiConflictResponse({
    description:
      'This instance is production, or the source is on another server, runs another version or has no database. code stopped: this instance is stopped, start it first',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  copy(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: CopyDto,
  ): Promise<QueuedUpdateDto> {
    return this.updates.copy(
      me.teamId,
      instanceId,
      body.fromInstanceId,
      body.upgrade,
      me.userId,
    );
  }
}
