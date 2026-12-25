import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '../teams/entities.js';
import { MANAGERS } from '../teams/roles.js';
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import {
  DeleteSubmoduleKeyDto,
  NewSubmoduleKeyDto,
  SubmoduleKeyConflictDto,
  SubmoduleKeyDto,
} from './dto.js';
import { SubmoduleKeysService } from './submodule-keys.service.js';

/** The team's submodule keys (decision 0018): owners and admins only, the list included. No answer holds a private key. */
@ApiTags('submodule keys')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiForbiddenResponse({ description: 'Developers' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/submodule-keys')
@UseGuards(TeamGuard)
@TeamRoles(...MANAGERS)
export class SubmoduleKeysController {
  constructor(private readonly keys: SubmoduleKeysService) {}

  @Get()
  @ApiOkResponse({ type: [SubmoduleKeyDto], description: 'By address' })
  list(@CurrentMembership() me: Membership): Promise<SubmoduleKeyDto[]> {
    return this.keys.list(me.teamId);
  }

  @Post()
  @ApiCreatedResponse({
    type: SubmoduleKeyDto,
    description:
      'A new key for that repository. No repository uses it until it chooses it',
  })
  @ApiBadRequestResponse({ description: 'url is not an SSH repository URL' })
  @ApiConflictResponse({
    description:
      'The team has a key for that repository, however its URL is written',
  })
  add(
    @CurrentMembership() me: Membership,
    @Body() body: NewSubmoduleKeyDto,
  ): Promise<SubmoduleKeyDto> {
    return this.keys.add(me.teamId, body.url, me.userId);
  }

  @Delete(':keyId')
  @HttpCode(204)
  @ApiBody({ type: DeleteSubmoduleKeyDto, required: false })
  @ApiNoContentResponse({ description: 'Deleted. Nothing is queued' })
  @ApiConflictResponse({
    type: SubmoduleKeyConflictDto,
    description:
      'code in_use: repositories chose it, and confirm is not true. instances names theirs',
  })
  delete(
    @CurrentMembership() me: Membership,
    @Param('keyId', ParseUUIDPipe) id: string,
    // A DELETE may come without a body.
    @Body() body: DeleteSubmoduleKeyDto = {},
  ): Promise<void> {
    return this.keys.delete(me.teamId, id, body.confirm === true, me.userId);
  }
}
