import { describe, expect, it } from 'vitest';
import { parseRange } from '../src/media.ts';
import { fakeNetwork, makeApp, testEnv } from './helpers.ts';

const FILE = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const ETAG = '"abc123"';

/** Stands in for the built site's files: one video, always sent whole, as the real ones are. */
function assets(options: { withLength?: boolean } = {}) {
  const asked: Request[] = [];
  const fetcher = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      asked.push(request);
      if (new URL(request.url).pathname !== '/media/trailer.mp4') return new Response('Not found', { status: 404 });
      if (request.headers.get('if-none-match') === ETAG) return new Response(null, { status: 304, headers: { etag: ETAG } });
      const headers = new Headers({ 'content-type': 'video/mp4', etag: ETAG });
      if (options.withLength !== false) headers.set('content-length', String(FILE.byteLength));
      return new Response(FILE, { headers });
    },
  } as unknown as Fetcher;
  return { fetcher, asked };
}

async function get(path: string, headers: Record<string, string> = {}, options: { withLength?: boolean } = {}) {
  const { fetcher, asked } = assets(options);
  const { app } = makeApp(fakeNetwork(() => new Response(null, { status: 500 })).fetch);
  const res = await app.request(path, { headers }, testEnv({ ASSETS: fetcher }));
  return { res, asked, bytes: new Uint8Array(await res.arrayBuffer()) };
}

describe('parseRange', () => {
  it('reads a start and an end, both included', () => {
    expect(parseRange('bytes=0-1', 1000)).toEqual({ start: 0, end: 1 });
    expect(parseRange('bytes=100-199', 1000)).toEqual({ start: 100, end: 199 });
  });

  it('runs to the end of the file when no end is given, or one past it', () => {
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
  });

  it('reads "-n" as the last n bytes', () => {
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
  });

  it('cannot satisfy a start past the end, or the last zero bytes', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable');
  });

  it('gives the whole file for no header, another unit, several parts or nonsense', () => {
    for (const header of [null, undefined, '', 'items=0-1', 'bytes=0-1,5-9', 'bytes=-', 'bytes=abc', 'bytes=9-2']) {
      expect(parseRange(header, 1000), String(header)).toBe('whole');
    }
  });
});

describe('/media', () => {
  it('sends the whole file when no part is asked for, and says it can send parts', async () => {
    const { res, bytes } = await get('/media/trailer.mp4');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(bytes).toEqual(FILE);
  });

  it("answers Safari's first question, the first two bytes, with those two bytes", async () => {
    const { res, bytes } = await get('/media/trailer.mp4', { range: 'bytes=0-1' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-1/1000');
    expect(res.headers.get('content-length')).toBe('2');
    expect(bytes).toEqual(FILE.slice(0, 2));
  });

  it('cuts a part out of the middle and off the end', async () => {
    const middle = await get('/media/trailer.mp4', { range: 'bytes=300-449' });
    expect(middle.res.status).toBe(206);
    expect(middle.res.headers.get('content-range')).toBe('bytes 300-449/1000');
    expect(middle.bytes).toEqual(FILE.slice(300, 450));

    const tail = await get('/media/trailer.mp4', { range: 'bytes=-10' });
    expect(tail.res.headers.get('content-range')).toBe('bytes 990-999/1000');
    expect(tail.bytes).toEqual(FILE.slice(990));
  });

  it('sends everything from the first byte as a part too, which is how a player starts', async () => {
    for (const withLength of [true, false]) {
      const { res, bytes } = await get('/media/trailer.mp4', { range: 'bytes=0-' }, { withLength });
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe('bytes 0-999/1000');
      expect(bytes).toEqual(FILE);
    }
  });

  it('refuses a part that starts past the end of the file', async () => {
    const { res, bytes } = await get('/media/trailer.mp4', { range: 'bytes=1000-1100' });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */1000');
    expect(bytes.byteLength).toBe(0);
  });

  it('sends the whole file when the browser holds parts of an older one', async () => {
    const same = await get('/media/trailer.mp4', { range: 'bytes=0-9', 'if-range': ETAG });
    expect(same.res.status).toBe(206);
    const older = await get('/media/trailer.mp4', { range: 'bytes=0-9', 'if-range': '"older"' });
    expect(older.res.status).toBe(200);
    expect(older.bytes).toEqual(FILE);
  });

  it('passes on "not changed" and "not found" as they are', async () => {
    const unchanged = await get('/media/trailer.mp4', { 'if-none-match': ETAG, range: 'bytes=0-9' });
    expect(unchanged.res.status).toBe(304);
    const missing = await get('/media/nothing.mp4', { range: 'bytes=0-9' });
    expect(missing.res.status).toBe(404);
  });

  it("asks the files for the whole video, without the visitor's own headers", async () => {
    const { asked } = await get('/media/trailer.mp4', { range: 'bytes=0-9', cookie: 'a=b', 'cf-connecting-ip': '203.0.113.7' });
    expect(asked).toHaveLength(1);
    expect([...(asked[0]?.headers.keys() ?? [])]).toEqual([]);
  });

  it('answers a HEAD without a body', async () => {
    const { fetcher } = assets();
    const { app } = makeApp(fakeNetwork(() => new Response(null, { status: 500 })).fetch);
    const res = await app.request('/media/trailer.mp4', { method: 'HEAD' }, testEnv({ ASSETS: fetcher }));
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });
});
