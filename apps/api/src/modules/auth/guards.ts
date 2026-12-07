import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { User } from '../users/user.entity.js';
import { AuthService } from './auth.service.js';
import { readSessionCookie } from './session-cookie.js';

type AuthedRequest = Request & { user?: User };

const IS_PUBLIC = 'zill:public';
/** Marks a route that needs no session. Every other route does. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The logged-in user, set by AuthGuard. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    )
      return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = readSessionCookie(req.headers.cookie);
    const user = token ? await this.auth.userForToken(token) : null;
    if (!user) throw new UnauthorizedException('Log in first');
    req.user = user;
    return true;
  }
}

/**
 * Requests with a body must be JSON. With SameSite=Lax cookies, this stops
 * other sites from posting forms on a logged-in user's behalf.
 */
@Injectable()
export class JsonOnlyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const hasBody =
      Number(req.headers['content-length'] ?? 0) > 0 ||
      req.headers['transfer-encoding'] !== undefined;
    if (hasBody && !req.is('application/json'))
      throw new UnsupportedMediaTypeException(
        'Send JSON: Content-Type must be application/json',
      );
    return true;
  }
}
