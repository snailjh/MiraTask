import type { MiddlewareHandler } from 'hono';

/**
 * How long the browser keeps what the server sends of the page. Its parts, whose names change with each version, for a
 * year. The page itself is asked of the server each time it is opened: without that a browser may keep it for hours,
 * by when it was built, and open the version before an update, which then asks to be reloaded as if one had come.
 */
export const pageCache: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.ok) return;
  if (c.req.path.startsWith('/assets/')) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  else if (c.res.headers.get('content-type')?.startsWith('text/html')) c.header('Cache-Control', 'no-cache');
};
