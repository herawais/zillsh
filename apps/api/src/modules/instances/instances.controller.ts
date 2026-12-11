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
  DetachedDto,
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
  UpdateDto,
  UpdateInstanceDto,
  UpdateLogDto,
  UpdateNowDto,
  UpdatesQuery,
} from './dto.js';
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
      'The instance, and the update a change queued. Before an update created the database, a change waits for the one that will',
  })
  @ApiForbiddenResponse({
    description: 'Developers; and admins, for Production',
  })
  @ApiConflictResponse({
    description:
      'The host name is taken, there is no base domain for the default one, or the instance is being removed',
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
      'Being removed from its server; then it is deleted with its repositories and updates',
  })
  @ApiBadRequestResponse({
    description:
      "A production instance without confirmName equal to the instance's name",
  })
  @ApiForbiddenResponse({
    description: 'Developers; and admins, for a production instance',
  })
  @ApiConflictResponse({ description: 'Already being removed' })
  remove(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: RemoveInstanceDto,
  ): Promise<RemovalDto> {
    return this.instances.remove(
      me.teamId,
      instanceId,
      body.confirmName,
      actor(me),
    );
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
      'Being removed, or its database is being created by an update not finished yet',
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
      'code busy: something runs on the instance (an update, a settings change, a restart, a backup, a restore). no_database: no update has created its database yet. removing: it is being removed',
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  restart(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<RestartDto> {
    return this.settings.restart(me.teamId, instanceId, me.userId);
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
      'This instance is production, or the source is on another server, runs another version or has no database',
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
