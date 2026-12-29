import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { randomId, uuidOf } from '../web/src/randomId.ts';

test('an id is made of random bytes where the browser has no crypto.randomUUID, as without HTTPS', () => {
  const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(uuidOf(new Uint8Array(16)), v4);
  assert.match(uuidOf(new Uint8Array(16).fill(255)), v4);
  assert.equal(uuidOf(Uint8Array.from({ length: 16 }, (_, i) => i)), '00010203-0405-4607-8809-0a0b0c0d0e0f');
  const ids = new Set(Array.from({ length: 1000 }, () => uuidOf(crypto.getRandomValues(new Uint8Array(16)))));
  assert.equal(ids.size, 1000);
  assert.match(randomId(), v4);
});

test('the page uses what the browser has only over HTTPS through what stands in for it without', () => {
  // A server in the office is opened by its address in the network, without HTTPS: there the browser has neither.
  const found: string[] = [];
  for (const file of readdirSync('web/src', { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(file) || file.startsWith('locales/') || ['randomId.ts', 'clipboard.ts'].includes(file)) continue;
    const text = readFileSync(`web/src/${file}`, 'utf8').replace(/\/\/.*$/gm, '');
    for (const use of ['crypto.randomUUID', 'navigator.clipboard', 'navigator.share']) if (text.includes(use)) found.push(`${file}: ${use}`);
  }
  assert.deepEqual(found, [], 'randomId() and copyText() instead');
});
