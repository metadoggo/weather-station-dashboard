import type { RequestHandler } from './$types';

const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8787';

async function proxyRequest(
  request: Request,
  url: URL,
  platform: App.Platform | undefined,
  getClientAddress: () => string
): Promise<Response> {
  const backendService = platform?.env?.BACKEND;
  const backendBase = platform?.env?.BACKEND_URL || DEFAULT_BACKEND_URL;
  const targetUrl = new URL(url.pathname + url.search, backendBase);

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  // CSRF: browsers always send Origin on cross-origin and on same-origin
  // POST/PUT/DELETE fetches. Reject a mutating request whose Origin is present
  // and is not this dashboard. The backend repeats this check; doing it here
  // too keeps local dev (where BACKEND_URL points at another host) safe.
  const origin = request.headers.get('origin');
  if (hasBody && method !== 'OPTIONS' && origin && origin !== url.origin) {
    return new Response(JSON.stringify({ error: 'Cross-origin request rejected' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  }

  const headers = new Headers();
  for (const name of ['cookie', 'content-type', 'authorization', 'accept', 'last-event-id', 'origin']) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
  // The backend's CSRF check compares Origin with its own request URL. Over
  // the service binding that URL is the dashboard's URL, so the browser's
  // Origin is forwarded unchanged. With the BACKEND_URL fallback the backend
  // sees its own host (e.g. 127.0.0.1:8787), so an Origin that equals this
  // dashboard's origin is rewritten to the target origin; otherwise every
  // mutating call would be rejected unless ALLOWED_ORIGINS were set. Any other
  // Origin is left as-is for the backend to reject.
  if (!backendService && origin === url.origin) {
    headers.set('origin', targetUrl.origin);
  }

  // Forward the real client IP so the backend can rate-limit per client.
  // Never trust a client-supplied X-Client-IP; always overwrite it.
  headers.delete('x-client-ip');
  let clientIp = request.headers.get('cf-connecting-ip');
  if (!clientIp) {
    try {
      clientIp = getClientAddress();
    } catch {
      clientIp = null;
    }
  }
  if (clientIp) headers.set('x-client-ip', clientIp);

  const init: RequestInit = {
    method,
    headers,
    body: hasBody ? request.body : undefined,
    signal: request.signal,
    // @ts-expect-error duplex required by fetch streams in some runtimes
    duplex: hasBody ? 'half' : undefined,
  };

  let upstream: Response;
  if (backendService) {
    upstream = await backendService.fetch(new Request(url.toString(), init));
  } else {
    upstream = await fetch(targetUrl.toString(), init);
  }

  const responseHeaders = new Headers();
  for (const name of ['content-type', 'cache-control', 'connection', 'x-accel-buffering']) {
    const val = upstream.headers.get(name);
    if (val) responseHeaders.set(name, val);
  }

  // Preserve all Set-Cookie headers cleanly
  const setCookies =
    typeof upstream.headers.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    responseHeaders.append('Set-Cookie', cookie);
  }
  if (setCookies.length === 0) {
    const single = upstream.headers.get('set-cookie');
    if (single) responseHeaders.set('Set-Cookie', single);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET: RequestHandler = ({ request, url, platform, getClientAddress }) =>
  proxyRequest(request, url, platform, getClientAddress);
export const POST: RequestHandler = ({ request, url, platform, getClientAddress }) =>
  proxyRequest(request, url, platform, getClientAddress);
export const PUT: RequestHandler = ({ request, url, platform, getClientAddress }) =>
  proxyRequest(request, url, platform, getClientAddress);
export const DELETE: RequestHandler = ({ request, url, platform, getClientAddress }) =>
  proxyRequest(request, url, platform, getClientAddress);
export const OPTIONS: RequestHandler = ({ request, url, platform, getClientAddress }) =>
  proxyRequest(request, url, platform, getClientAddress);
