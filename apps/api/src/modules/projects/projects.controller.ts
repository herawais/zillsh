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
  type RawBodyRequest,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiParam,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiPage, sendPage } from '../../common/pagination.js';
import { CurrentUser, Public } from '../auth/guards.js';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import {
  BranchDto,
  BuildDto,
  BuildLogDto,
  BuildsQuery,
  CreatedProjectDto,
  NewProjectDto,
  ProjectDto,
  ProjectsQuery,
  ProjectSummaryDto,
  RemovalDto,
  StageDto,
  UpdateProjectDto,
} from './dto.js';
import { ProjectsService } from './projects.service.js';

const offset = (value?: string) =>
  Math.max(0, Number.parseInt(value ?? '0', 10) || 0);

@ApiTags('projects')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/projects')
@UseGuards(TeamGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiPage(
    ProjectSummaryDto,
    'By name. `q` searches the name and the repository',
  )
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: ProjectsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProjectSummaryDto[]> {
    const { rows, total } = await this.projects.list(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Post()
  @TeamRoles(...MANAGERS)
  @ApiCreatedResponse({
    type: CreatedProjectDto,
    description: 'Includes the webhook secret, shown only here',
  })
  @ApiConflictResponse({ description: 'A project with that name exists' })
  @ApiForbiddenResponse()
  create(
    @CurrentMembership() me: Membership,
    @Body() body: NewProjectDto,
  ): Promise<CreatedProjectDto> {
    return this.projects.create(me.teamId, body);
  }

  @Get(':projectId')
  @ApiOkResponse({ type: ProjectDto })
  get(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
  ): Promise<ProjectDto> {
    return this.projects.get(me.teamId, projectId);
  }

  @Patch(':projectId')
  @TeamRoles(...MANAGERS)
  @ApiOkResponse({
    type: ProjectDto,
    description: 'The project; its slug and host names never change',
  })
  @ApiConflictResponse({ description: 'A project with that name exists' })
  @ApiForbiddenResponse()
  update(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
    @Body() body: UpdateProjectDto,
  ): Promise<ProjectDto> {
    return this.projects.update(me.teamId, projectId, body);
  }

  @Delete(':projectId')
  @HttpCode(204)
  @TeamRoles(...MANAGERS)
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'The project still has instances' })
  @ApiForbiddenResponse()
  remove(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
  ): Promise<void> {
    return this.projects.remove(me.teamId, projectId, me.role);
  }

  @Post(':projectId/branches/:branch/builds')
  @HttpCode(202)
  @TeamRoles(...MANAGERS)
  @ApiAcceptedResponse({
    type: BuildDto,
    description: "The queued build of the branch's head",
  })
  @ApiConflictResponse({
    description: 'No base domain yet, or the instance is being removed',
  })
  @ApiForbiddenResponse()
  build(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('branch') branch: string,
  ): Promise<BuildDto> {
    return this.projects.queueBuild(
      me.teamId,
      projectId,
      branch,
      'manual',
      user.id,
    );
  }

  @Patch(':projectId/branches/:branch')
  @TeamRoles(...MANAGERS)
  @ApiOkResponse({
    type: BranchDto,
    description: 'The branch; its new stage applies from its next build',
  })
  @ApiForbiddenResponse({
    description: 'Only owners choose the production branch',
  })
  @ApiConflictResponse({
    description: 'The project already has a production branch',
  })
  setStage(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
    @Param('branch') branch: string,
    @Body() body: StageDto,
  ): Promise<BranchDto> {
    return this.projects.setStage(
      me.teamId,
      projectId,
      branch,
      body.stage,
      me.role,
      me.userId,
    );
  }

  @Delete(':projectId/branches/:branch')
  @HttpCode(202)
  @TeamRoles(...MANAGERS)
  @ApiAcceptedResponse({
    type: RemovalDto,
    description: 'Removed, or its instance is being removed',
  })
  @ApiForbiddenResponse()
  removeBranch(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('projectId') projectId: string,
    @Param('branch') branch: string,
  ): Promise<RemovalDto> {
    return this.projects.removeBranch(me.teamId, projectId, branch, {
      userId: user.id,
      role: me.role,
    });
  }

  @Get(':projectId/builds')
  @ApiPage(
    BuildDto,
    'Newest first. `q` searches the branch, the commit and its message',
  )
  async builds(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
    @Query() query: BuildsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BuildDto[]> {
    const { rows, total } = await this.projects.listBuilds(
      me.teamId,
      projectId,
      query,
    );
    return sendPage(res, rows, total);
  }

  @Get(':projectId/builds/:buildId')
  @ApiQuery({
    name: 'logOffset',
    type: Number,
    required: false,
    description: 'Return the log from this character on',
  })
  @ApiOkResponse({ type: BuildLogDto })
  getBuild(
    @CurrentMembership() me: Membership,
    @Param('projectId') projectId: string,
    @Param('buildId', ParseUUIDPipe) buildId: string,
    @Query('logOffset') logOffset?: string,
  ): Promise<BuildLogDto> {
    return this.projects.getBuild(
      me.teamId,
      projectId,
      buildId,
      offset(logOffset),
    );
  }
}

@ApiTags('projects')
@Controller('webhooks/git')
export class WebhooksController {
  constructor(private readonly projects: ProjectsService) {}

  @Public()
  @Post(':projectId')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Verified; a build was queued or the event ignored',
  })
  @ApiUnauthorizedResponse({
    description: 'The signature is missing or not valid',
  })
  receive(
    @Param('projectId') projectId: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<void> {
    return this.projects.handleWebhook(
      projectId,
      req.headers,
      req.rawBody,
      req.body,
    );
  }
}
