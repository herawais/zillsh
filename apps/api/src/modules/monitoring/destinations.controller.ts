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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import {
  CurrentMembership,
  TeamGuard,
  TeamRoles,
} from '../teams/team.guard.js';
import {
  CreatedDestinationDto,
  CreateDestinationDto,
  DestinationDto,
  DestinationTestDto,
  UpdateDestinationDto,
} from './destinations.dto.js';
import { DestinationsService } from './destinations.service.js';

const BAD_URL =
  'Invalid fields, or a URL the target rules refuse: in production it must use HTTPS and not point at a private address';

/** Where the team's notifications are sent (M14). Owners manage them; admins see them. */
@ApiTags('destinations')
@ApiCookieAuth()
@ApiNotFoundResponse({ description: 'Not in your team' })
@ApiForbiddenResponse({ description: 'Not allowed for your role' })
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@Controller('teams/:teamId/destinations')
@UseGuards(TeamGuard)
export class DestinationsController {
  constructor(private readonly destinations: DestinationsService) {}

  @Get()
  @TeamRoles('owner', 'admin')
  @ApiOkResponse({
    type: [DestinationDto],
    description: 'At most 10, by name. Never a URL or a secret',
  })
  list(@CurrentMembership() me: Membership): Promise<DestinationDto[]> {
    return this.destinations.list(me.teamId);
  }

  @Post()
  @TeamRoles('owner')
  @ApiCreatedResponse({
    type: CreatedDestinationDto,
    description: 'The new destination, with its secret for `webhook`, once',
  })
  @ApiBadRequestResponse({ description: BAD_URL })
  @ApiConflictResponse({
    description: 'The team has 10 already, or one with this name',
  })
  create(
    @CurrentMembership() me: Membership,
    @Body() body: CreateDestinationDto,
  ): Promise<CreatedDestinationDto> {
    return this.destinations.create(me.teamId, body);
  }

  @Patch(':destinationId')
  @TeamRoles('owner')
  @ApiParam({ name: 'destinationId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: DestinationDto })
  @ApiBadRequestResponse({ description: BAD_URL })
  @ApiConflictResponse({ description: 'Another one has this name' })
  update(
    @CurrentMembership() me: Membership,
    @Param('destinationId', ParseUUIDPipe) id: string,
    @Body() body: UpdateDestinationDto,
  ): Promise<DestinationDto> {
    return this.destinations.update(me.teamId, id, body);
  }

  @Delete(':destinationId')
  @HttpCode(204)
  @TeamRoles('owner')
  @ApiParam({ name: 'destinationId', type: String, format: 'uuid' })
  @ApiNoContentResponse()
  remove(
    @CurrentMembership() me: Membership,
    @Param('destinationId', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.destinations.remove(me.teamId, id);
  }

  @Post(':destinationId/test')
  @HttpCode(200)
  @TeamRoles('owner')
  @ApiParam({ name: 'destinationId', type: String, format: 'uuid' })
  @ApiOkResponse({
    type: DestinationTestDto,
    description:
      'Sent now, once, not queued. The result is recorded as the last success or failure',
  })
  test(
    @CurrentMembership() me: Membership,
    @Param('destinationId', ParseUUIDPipe) id: string,
  ): Promise<DestinationTestDto> {
    return this.destinations.test(me.teamId, id);
  }
}
