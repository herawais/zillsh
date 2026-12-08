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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiParam,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiPage, PageQuery, sendPage } from '../../common/pagination.js';
import { loadConfig } from '../../config/config.js';
import { AuthService } from '../auth/auth.service.js';
import { CurrentUser, Public } from '../auth/guards.js';
import { readSessionCookie, setSessionCookie } from '../auth/session-cookie.js';
import type { User } from '../users/user.entity.js';
import {
  AcceptInviteDto,
  CreatedInviteDto,
  InviteDto,
  InvitePreviewDto,
  MemberDto,
  RoleDto,
  TeamDto,
  TeamNameDto,
  UpdateTeamDto,
} from './dto.js';
import type { Membership } from './entities.js';
import { MANAGERS } from './roles.js';
import { CurrentMembership, TeamGuard, TeamRoles } from './team.guard.js';
import { TeamsService } from './teams.service.js';

@ApiTags('teams')
@ApiCookieAuth()
@Controller('teams')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get()
  @ApiPage(
    TeamDto,
    'Your teams, with your role in each, by name. `q` searches the name',
  )
  async list(
    @CurrentUser() user: User,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TeamDto[]> {
    const { rows, total } = await this.teams.teamsOf(user.id, query);
    return sendPage(res, rows, total);
  }

  @Post()
  @ApiCreatedResponse({
    type: TeamDto,
    description: 'The new team; you are its owner',
  })
  create(
    @CurrentUser() user: User,
    @Body() body: TeamNameDto,
  ): Promise<TeamDto> {
    return this.teams.create(user.id, body.name);
  }

  @Patch(':teamId')
  @ApiParam({ name: 'teamId', type: String, format: 'uuid' })
  @UseGuards(TeamGuard)
  @TeamRoles('owner')
  @ApiOkResponse({ type: TeamDto })
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  rename(
    @CurrentMembership() me: Membership,
    @Body() body: UpdateTeamDto,
  ): Promise<TeamDto> {
    return this.teams.update(me, body);
  }

  @Delete(':teamId')
  @ApiParam({ name: 'teamId', type: String, format: 'uuid' })
  @HttpCode(204)
  @UseGuards(TeamGuard)
  @TeamRoles('owner')
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  remove(@CurrentMembership() me: Membership): Promise<void> {
    return this.teams.remove(me.teamId);
  }
}

@ApiTags('teams')
@ApiCookieAuth()
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/members')
@UseGuards(TeamGuard)
export class MembersController {
  constructor(private readonly teams: TeamsService) {}

  @Get()
  @ApiPage(MemberDto, 'By name. `q` searches the name and the email')
  @ApiNotFoundResponse()
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MemberDto[]> {
    const { rows, total } = await this.teams.members(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Patch(':userId')
  @HttpCode(204)
  @TeamRoles(...MANAGERS)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({
    description: 'Admins cannot grant or remove the owner role',
  })
  @ApiConflictResponse({ description: 'A team needs at least one owner' })
  changeRole(
    @CurrentMembership() me: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: RoleDto,
  ): Promise<void> {
    return this.teams.changeRole(me, userId, body.role);
  }

  @Delete(':userId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Removed, or left when it is yourself' })
  @ApiForbiddenResponse()
  @ApiConflictResponse({ description: 'A team needs at least one owner' })
  remove(
    @CurrentMembership() me: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.teams.removeMember(me, userId);
  }
}

@ApiTags('teams')
@ApiCookieAuth()
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/invites')
@UseGuards(TeamGuard)
@TeamRoles(...MANAGERS)
export class InvitesController {
  constructor(private readonly teams: TeamsService) {}

  @Post()
  @ApiCreatedResponse({ type: CreatedInviteDto })
  @ApiForbiddenResponse()
  create(
    @CurrentMembership() me: Membership,
    @Body() body: RoleDto,
  ): Promise<CreatedInviteDto> {
    return this.teams.createInvite(me, body.role);
  }

  @Get()
  @ApiPage(
    InviteDto,
    'Pending invites, without their tokens, newest first. `q` searches the role',
  )
  async list(
    @CurrentMembership() me: Membership,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InviteDto[]> {
    const { rows, total } = await this.teams.pendingInvites(me.teamId, query);
    return sendPage(res, rows, total);
  }

  @Delete(':inviteId')
  @HttpCode(204)
  @ApiNoContentResponse()
  revoke(
    @CurrentMembership() me: Membership,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ): Promise<void> {
    return this.teams.revokeInvite(me.teamId, inviteId);
  }
}

@ApiTags('teams')
@Controller('invites/:token')
export class InviteLinksController {
  private readonly secure = loadConfig().secureCookies;

  constructor(
    private readonly teams: TeamsService,
    private readonly auth: AuthService,
  ) {}

  @Public()
  @Get()
  @ApiOkResponse({ type: InvitePreviewDto })
  @ApiNotFoundResponse({ description: 'Unknown, used or expired' })
  preview(@Param('token') token: string): Promise<InvitePreviewDto> {
    return this.teams.previewInvite(token);
  }

  @Public()
  @Post('accept')
  @HttpCode(200)
  @ApiOkResponse({ type: TeamDto, description: 'The team you joined' })
  @ApiNotFoundResponse({ description: 'Unknown, used or expired' })
  @ApiConflictResponse({
    description: 'Already a member, or the email already has an account',
  })
  async accept(
    @Param('token') token: string,
    @Body() body: AcceptInviteDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TeamDto> {
    const session = readSessionCookie(req.headers.cookie);
    const user = session ? await this.auth.userForToken(session) : null;
    const { team, newSession } = await this.teams.acceptInvite(
      token,
      user,
      body,
    );
    if (newSession) setSessionCookie(res, newSession, this.secure);
    return team;
  }
}
