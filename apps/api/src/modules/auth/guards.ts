import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { loadConfig } from '../../config/config.js';
import type { User } from '../users/user.entity.js';
import { AuthService } from './auth.service.js';
import { ownOrigin } from './own-origin.js';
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

/** Methods that change nothing: a page of another site may send them. */
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Keeps other sites from acting on a logged-in user's behalf.
 *
 * Only the dashboard's own pages may change anything. A browser says where a
 * request comes from (Sec-Fetch-Site), and no page can change that. It adds
 * to the cookie's SameSite, which speaks of sites where this speaks of
 * origins. Clients that are no browser, such as a git host's webhook, send no
 * such header and pass.
 *
 * A browser sends Sec-Fetch-Site only to an address it trusts, but Origin
 * with every change: its host must be the one the browser asked for. That is
 * X-Forwarded-Host, which the dashboard's forwarder sets itself; the API's
 * own Host when it is called directly; or ZILL_PUBLIC_URL's, for a proxy in
 * front that changes Host.
 *
 * Requests with a body must also be JSON, which no form can send: for
 * browsers too old to say where a request comes from.
 */
@Injectable()
export class JsonOnlyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const site = req.headers['sec-fetch-site'];
    if (
      !READS.has(req.method) &&
      site !== undefined &&
      site !== 'same-origin' &&
      site !== 'none'
    )
      throw new ForbiddenException('This request came from another site');
    const origin = req.get('origin');
    const host =
      req.get('x-forwarded-host')?.split(',')[0].trim() || req.get('host');
    if (
      !READS.has(req.method) &&
      origin !== undefined &&
      !ownOrigin(origin, host) &&
      !ownOrigin(origin, new URL(loadConfig().publicUrl).host)
    )
      throw new ForbiddenException(
        `This request came from another site: its page is at ${origin}, and the dashboard was asked at ${host}`,
      );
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
