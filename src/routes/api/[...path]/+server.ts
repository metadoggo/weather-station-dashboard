import type { RequestHandler } from './$types';

const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8787';

async function proxyRequest(
  request: Request,
  url: URL,
  platform: App.Platform | undefined
): Promise<Response> {
  const backendService = platform?.env?.BACKEND;
  const backendBase = platform?.env?.BACKEND_URL || DEFAULT_BACKEND_URL;
  const targetUrl = new URL(url.pathname + url.search, backendBase);

  const headers = new Headers();
  for (const name of ['cookie', 'content-type', 'authorization', 'accept', 'last-event-id']) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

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
    upstream = await backendService.fetch(new Request(targetUrl.toString(), init));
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

export const GET: RequestHandler = ({ request, url, platform }) =>
  proxyRequest(request, url, platform);
export const POST: RequestHandler = ({ request, url, platform }) =>
  proxyRequest(request, url, platform);
export const PUT: RequestHandler = ({ request, url, platform }) =>
  proxyRequest(request, url, platform);
export const DELETE: RequestHandler = ({ request, url, platform }) =>
  proxyRequest(request, url, platform);
export const OPTIONS: RequestHandler = ({ request, url, platform }) =>
  proxyRequest(request, url, platform);
