import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { Repository } from 'typeorm';
import type { User } from '../users/user.entity.js';
import { Membership } from './entities.js';
import type { Role } from './roles.js';

type TeamRequest = Request & { user?: User; membership?: Membership };

const TEAM_ROLES = 'zill:team-roles';
/** The roles a team route allows. Without it, every member may use the route. */
export const TeamRoles = (...roles: Role[]) => SetMetadata(TEAM_ROLES, roles);

/** The current user's membership in the route's team, set by TeamGuard. */
export const CurrentMembership = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<TeamRequest>().membership,
);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Guards every route under /teams/:teamId. Someone outside the team gets 404,
 * never 403, so team ids reveal nothing. A member without an allowed role gets 403.
 */
@Injectable()
export class TeamGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(Membership)
    private readonly memberships: Repository<Membership>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<TeamRequest>();
    const teamId = req.params.teamId as string | undefined;
    const membership =
      req.user && teamId && UUID.test(teamId)
        ? await this.memberships.findOneBy({ teamId, userId: req.user.id })
        : null;
    if (!membership) throw new NotFoundException('Team not found');

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      TEAM_ROLES,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (roles && !roles.includes(membership.role))
      throw new ForbiddenException(
        'Your role in this team does not allow this',
      );
    req.membership = membership;
    return true;
  }
}
