import type { Response } from 'express';

export const SESSION_COOKIE = 'zill_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

export function readSessionCookie(
  header: string | undefined,
): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [name, ...value] = part.trim().split('=');
    if (name === SESSION_COOKIE) return value.join('=') || undefined;
  }
  return undefined;
}

export function setSessionCookie(
  res: Response,
  token: string,
  secure: boolean,
) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(res: Response, secure: boolean) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
  });
}
