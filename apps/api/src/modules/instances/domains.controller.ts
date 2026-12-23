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
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
  ChangeDomainDto,
  DomainChangeDto,
  DomainDto,
  DomainRunDto,
  DomainsDto,
  InstanceConflictDto,
  NewDomainDto,
} from './dto.js';
import { DomainsService } from './domains.service.js';
import { rolesFor } from './permissions.js';

const BUSY =
  'code busy: something runs on the instance (an update, a settings change, a restart, a domains run, a backup, a restore). removing: it is being removed. server_not_ready: its server is new, waiting for a bootstrap';

/** An instance's domains (T-084): each serves Odoo or redirects to the main one, with its own certificate. */
@ApiTags('instances')
@ApiCookieAuth()
@ApiNotFoundResponse({
  description: "Not in your team, or not one of this instance's domains",
})
@ApiParam({ name: 'teamId', type: String, format: 'uuid' })
@ApiParam({ name: 'instanceId', type: String, example: 'k3x9m2pa' })
@Controller('teams/:teamId/instances/:instanceId/domains')
@UseGuards(TeamGuard)
export class DomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  @ApiOkResponse({
    type: DomainsDto,
    description:
      "The domains, main first, and the instance's latest domains run. Every role",
  })
  list(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<DomainsDto> {
    return this.domains.list(me.teamId, instanceId);
  }

  @Post()
  @TeamRoles(...rolesFor('change'))
  @ApiCreatedResponse({
    type: DomainChangeDto,
    description:
      'Added, serving or redirecting, and the domains run that applies it: the site, then its certificate with Let’s Encrypt',
  })
  @ApiBadRequestResponse({ description: 'name is not a host name' })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description: `The name is a domain of an instance already, or the instance has 20 domains: a plain message, without code. ${BUSY}`,
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  add(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Body() body: NewDomainDto,
  ): Promise<DomainChangeDto> {
    return this.domains.add(me.teamId, instanceId, body, me.userId);
  }

  @Post('apply')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: DomainRunDto,
    description:
      'A domains run that applies the domains again as they are, with no renewals: Retry after a failed run',
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description: `${BUSY}. no_database: no update has created its database yet`,
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  apply(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
  ): Promise<DomainRunDto> {
    return this.domains.applyAgain(me.teamId, instanceId, me.userId);
  }

  @Patch(':domainId')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({
    type: DomainChangeDto,
    description:
      "Changed, and the domains run that applies it. Making a domain main changes the instance's host name at once",
  })
  @ApiBadRequestResponse({
    description:
      'redirect true for the main domain, or main false for it: make another domain main instead',
  })
  @ApiConflictResponse({ type: InstanceConflictDto, description: BUSY })
  @ApiForbiddenResponse({ description: 'Developers' })
  change(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() body: ChangeDomainDto,
  ): Promise<DomainChangeDto> {
    return this.domains.change(
      me.teamId,
      instanceId,
      domainId,
      body,
      me.userId,
    );
  }

  @Delete(':domainId')
  @TeamRoles(...rolesFor('change'))
  @ApiOkResponse({
    type: DomainRunDto,
    description:
      'Removed, and the domains run that takes it off the site and deletes its certificate',
  })
  @ApiBadRequestResponse({
    description: 'The main domain: make another domain main first',
  })
  @ApiConflictResponse({ type: InstanceConflictDto, description: BUSY })
  @ApiForbiddenResponse({ description: 'Developers' })
  remove(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
  ): Promise<DomainRunDto> {
    return this.domains.remove(me.teamId, instanceId, domainId, me.userId);
  }

  @Post(':domainId/renew')
  @HttpCode(202)
  @TeamRoles(...rolesFor('change'))
  @ApiAcceptedResponse({
    type: DomainRunDto,
    description:
      "The domains run that renews its certificate now, or gets a first one. Let's Encrypt allows about 5 a week for one name; its refusal becomes certificateError. In the cluster only a first one: 409 for a domain that has one, which cert-manager renews",
  })
  @ApiBadRequestResponse({
    description: 'The domains get no certificates (https of the list is false)',
  })
  @ApiConflictResponse({
    type: InstanceConflictDto,
    description: `${BUSY}. no_database: no update has created its database yet`,
  })
  @ApiForbiddenResponse({ description: 'Developers' })
  renew(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
  ): Promise<DomainRunDto> {
    return this.domains.renew(me.teamId, instanceId, domainId, me.userId);
  }

  @Post(':domainId/check')
  @HttpCode(200)
  @ApiOkResponse({
    type: DomainDto,
    description:
      'Check DNS, for every role: Zillsh fetches http://<domain>/.well-known/zillsh-check and compares the answer with the instance’s id. Answers in at most 10 s, with the check stored on the domain; queues nothing',
  })
  check(
    @CurrentMembership() me: Membership,
    @Param('instanceId') instanceId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
  ): Promise<DomainDto> {
    return this.domains.check(me.teamId, instanceId, domainId);
  }
}
