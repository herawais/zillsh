import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/guards.js';
import { InstanceConflictDto } from '../instances/dto.js';
import { rolesFor } from '../instances/permissions.js';
import type { Membership } from '../teams/entities.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import type { User } from '../users/user.entity.js';
import { LoginLinkDto, NewLoginLinkDto, OdooUsersDto } from './dto.js';
import { LoginLinksService } from './login-links.service.js';

const UNAVAILABLE =
  "The users couldn't be read: the server or the cluster didn't answer within 15 seconds, couldn't be reached, or psql failed";

@ApiTags('instances')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team, or no such instance' })
@ApiForbiddenResponse({ description: 'Developers' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/instances/:instanceId')
@UseGuards(TeamGuard)
@TeamRoles(...rolesFor('login'))
export class LoginLinksController {
  constructor(private readonly links: LoginLinksService) {}

  @Get('odoo-users')
  @ApiOkResponse({
    type: OdooUsersDto,
    description:
      "The database's active users, read now as the instance's own user, on a server also while it is stopped. Owners and admins, production included",
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code removing: it is being removed. no_database: no update has created its database yet. In the cluster also stopped: start it first, and busy: Odoo has no pod right now. Without a code: its server has no trusted host key yet, or login links are off in the cluster, and the message says why',
  })
  @ApiServiceUnavailableResponse({ description: UNAVAILABLE })
  users(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<OdooUsersDto> {
    return this.links.users(me.teamId, instanceId);
  }

  @Post('login-links')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: LoginLinkDto,
    description:
      'A signed one-time link that logs you in to Odoo as that user, valid 60 seconds. The login is checked against the active users now. Activity records instance.logged_in: "<your name> logged in to <instance> as <login>". Owners and admins, production included',
  })
  @ApiBadRequestResponse({
    description:
      'No active user of the instance has that login (the public and system users included), or it is too long for a link',
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description:
      'code removing, no_database, stopped (start it first), busy (Odoo is down or restarting for a running update, restore, settings change, restart, Stop or Start), not_ready ("Available after the instance\'s next deploy or restart"). In that order, as the instance\'s loginLinks says. Without a code: its server has no trusted host key yet, or login links are off in the cluster, and the message says why',
  })
  @ApiServiceUnavailableResponse({ description: UNAVAILABLE })
  link(
    @CurrentMembership() me: Membership,
    @CurrentUser() user: User,
    @Param('instanceId') instanceId: string,
    @Body() body: NewLoginLinkDto,
  ): Promise<LoginLinkDto> {
    return this.links.link(me.teamId, instanceId, body.login, user);
  }
}
