import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { pageCache } from '../server/pageCache.ts';

test('the page is asked of the server each time, its parts are kept for a year, and answers of the API are left alone', async () => {
  const app = new Hono();
  app.use('*', pageCache);
  app.get('/assets/index-abc.js', (c) => c.body('x', 200, { 'content-type': 'text/javascript' }));
  app.get('/assets/gone.js', (c) => c.text('Not found', 404));
  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('*', (c) => c.html('<!DOCTYPE html>'));
  const cache = async (path: string) => (await app.request(path)).headers.get('cache-control');
  assert.equal(await cache('/'), 'no-cache');
  assert.equal(await cache('/boards/3'), 'no-cache', 'the page of a route of the app too');
  assert.equal(await cache('/assets/index-abc.js'), 'public, max-age=31536000, immutable');
  assert.equal(await cache('/assets/gone.js'), null, 'not a part that is not there');
  assert.equal(await cache('/api/health'), null);
});
