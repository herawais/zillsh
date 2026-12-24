// Forwards /api/<path> to the API at ZILL_API_URL/<path>, so the browser only ever
// talks to the dashboard's origin (open decision 14). ZILL_API_URL is read on each
// request, never at build time, so one production image works anywhere.
//
// The API learns which host the browser asked for from X-Forwarded-Host, set here from
// Host whatever a client sent under that name: it compares a change's Origin with it.

// Headers that describe one connection, not the message (RFC 9110, section 7.6.1).
const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

function copyHeaders(from: Headers, drop: string[]) {
  const named = from.get("connection")?.split(",") ?? [];
  const skip = new Set([...HOP_BY_HOP, ...drop, ...named.map((h) => h.trim().toLowerCase())]);
  const to = new Headers();
  // Iterating Headers yields each Set-Cookie on its own, so none are merged or lost.
  for (const [name, value] of from) if (!skip.has(name)) to.append(name, value);
  return to;
}

async function forward(request: Request) {
  const { pathname, search } = new URL(request.url);
  // Concatenated, not resolved with new URL(): a path like //other-host stays on the API.
  const target = process.env.ZILL_API_URL + pathname.slice("/api".length) + search;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  // fetch sets Host and Content-Length itself, for the API and the body it sends.
  const headers = copyHeaders(request.headers, ["host", "content-length"]);
  headers.set("x-forwarded-host", request.headers.get("host") ?? "");

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
      // When the browser goes away, so does the API's answer: closing an EventSource
      // closes the API's event stream (docs/api/web-shell.md) instead of leaving it open.
      signal: request.signal,
    });
  } catch {
    return Response.json(
      { statusCode: 502, message: "The API cannot be reached", error: "Bad Gateway" },
      { status: 502 },
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    // fetch has already decoded a compressed body, so these no longer describe it.
    headers: copyHeaders(upstream.headers, ["content-encoding", "content-length"]),
  });
}

export const GET = forward;
export const HEAD = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
export const OPTIONS = forward;
