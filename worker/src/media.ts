import type { Hono } from 'hono';
import type { Env } from './env.ts';

/**
 * Video files under /media. Static files bypass the Worker and are always sent whole, but a browser asks for a
 * video in parts (a Range request), and Safari on an iPhone plays nothing without them. So this one folder comes
 * through the Worker, which cuts the part that was asked for out of the file.
 */

/** A day: the file keeps its name when its contents change. */
const CACHE_CONTROL = 'public, max-age=86400';

export type Range = { start: number; end: number } | 'whole' | 'unsatisfiable';

/** The bytes one Range header asks for, both ends included. A header this does not understand gets the whole file. */
export function parseRange(header: string | null | undefined, size: number): Range {
  if (!header) return 'whole';
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return 'whole';
  // "-500" is the last 500 bytes.
  if (match[1] === '') {
    const length = Number(match[2]);
    return length > 0 && size > 0 ? { start: Math.max(0, size - length), end: size - 1 } : 'unsatisfiable';
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start >= size) return 'unsatisfiable';
  return start > end ? 'whole' : { start, end };
}

export function mountMedia(app: Hono<{ Bindings: Env }>): void {
  // Hono answers HEAD from this handler too.
  app.get('/media/*', async (c) => {
    const asked = c.req.raw.headers;
    const forwarded = new Headers();
    for (const name of ['if-none-match', 'if-modified-since']) {
      const value = asked.get(name);
      if (value) forwarded.set(name, value);
    }
    const file = await c.env.ASSETS.fetch(new Request(c.req.url, { headers: forwarded }));
    // A 404 page, a 304, or a part the assets cut themselves: passed on as it is.
    if (file.status !== 200 || !file.body) return file;

    const headers = new Headers(file.headers);
    headers.set('accept-ranges', 'bytes');
    headers.set('cache-control', CACHE_CONTROL);
    headers.set('x-content-type-options', 'nosniff');

    // If-Range: a part only if the file is still the one the browser has the rest of.
    const ifRange = asked.get('if-range');
    const stale = ifRange !== null && ifRange !== file.headers.get('etag');
    const header = stale ? null : asked.get('range');
    if (!header) return new Response(file.body, { status: 200, headers });

    // "bytes=0-" is how a player starts. That is the whole file, so it is sent on as it arrives, not held in memory first.
    const length = file.headers.get('content-length');
    if (length !== null) {
      const size = Number(length);
      const range = parseRange(header, size);
      if (range === 'whole') return new Response(file.body, { status: 200, headers });
      if (range !== 'unsatisfiable' && range.start === 0 && range.end === size - 1) {
        headers.set('content-range', `bytes 0-${size - 1}/${size}`);
        return new Response(file.body, { status: 206, headers });
      }
    }

    const bytes = await file.arrayBuffer();
    const range = parseRange(header, bytes.byteLength);
    if (range === 'whole') {
      headers.set('content-length', String(bytes.byteLength));
      return new Response(bytes, { status: 200, headers });
    }
    if (range === 'unsatisfiable') {
      headers.set('content-range', `bytes */${bytes.byteLength}`);
      headers.delete('content-length');
      headers.set('cache-control', 'no-store');
      return new Response(null, { status: 416, headers });
    }
    const part = bytes.slice(range.start, range.end + 1);
    headers.set('content-range', `bytes ${range.start}-${range.end}/${bytes.byteLength}`);
    headers.set('content-length', String(part.byteLength));
    return new Response(part, { status: 206, headers });
  });
}
