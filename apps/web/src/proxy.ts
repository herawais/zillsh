import { NextResponse, type NextRequest } from "next/server";
import { serverApi } from "@/lib/api/client";

// Redirects before a page renders, so they are real HTTP redirects. These are
// optimistic checks: the API still checks the session on every call, and the
// (app) layout sends a visitor with an expired session to /login.
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname === "/login" || pathname === "/setup") {
    const needed = await setupNeeded(request);
    if (needed === true && pathname === "/login") return redirect(request, "/setup");
    if (needed === false && pathname === "/setup") return redirect(request, "/login");
    return NextResponse.next();
  }

  // Invite links are for visitors without an account too; the page offers both ways.
  if (pathname.startsWith("/invite/")) return NextResponse.next();

  // The session cookie the API sets (securitySchemes in docs/api/openapi.json).
  if (!request.cookies.has("zill_session")) {
    return redirect(request, `/login?next=${encodeURIComponent(pathname + search)}`);
  }
  return NextResponse.next();
}

async function setupNeeded(request: NextRequest) {
  try {
    const { data } = await serverApi(request.headers.get("cookie") ?? "").GET("/setup");
    return data?.needed;
  } catch {
    return undefined; // the API is down: show the page, its form reports the error
  }
}

function redirect(request: NextRequest, to: string) {
  return NextResponse.redirect(new URL(to, request.url));
}

export const config = {
  // Pages only: not the forwarded API, Next.js internals or the icons
  // (app/icon.tsx and app/apple-icon.tsx), which the login page shows too.
  matcher: ["/((?!api/|_next/|favicon\\.ico|icon|apple-icon).*)"],
};
