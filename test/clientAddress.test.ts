import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientAddress, trustedProxies } from '../server/clientAddress.ts';

const headers = (h: Record<string, string>) => (name: string) => h[name];

test('whom a request came from: what a trusted proxy passes on, and otherwise who is connected', () => {
  const warned: string[] = [];
  const trusted = trustedProxies('10.0.0.5, 10.1.0.0/16 fd00::/8 nonsense 10.2.0.0/40', (m) => warned.push(m));
  assert.deepEqual(warned.map((m) => m.split(': ').at(-1)), ['nonsense', '10.2.0.0/40']);
  for (const a of ['127.0.0.1', '127.8.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '::ffff:10.0.0.5', '10.1.200.3', 'fd12::1', undefined]) assert.ok(trusted(a), String(a));
  for (const a of ['10.0.0.6', '192.168.0.20', '203.0.113.5', '2001:db8::1', 'garbage']) assert.ok(!trusted(a), a);

  // Straight from the network: the headers are anyone's.
  assert.equal(clientAddress('192.168.0.20', headers({ 'x-forwarded-for': '198.51.100.1', 'cf-connecting-ip': '198.51.100.2' }), trusted), '192.168.0.20');
  assert.equal(clientAddress('::ffff:192.168.0.20', headers({}), trusted), '192.168.0.20');
  // Cloudflare's tunnel on this computer.
  assert.equal(clientAddress('127.0.0.1', headers({ 'cf-connecting-ip': '198.51.100.2', 'x-forwarded-for': '1.1.1.1' }), trusted), '198.51.100.2');
  // Caddy or nginx on this computer, or a proxy that is named.
  assert.equal(clientAddress('127.0.0.1', headers({ 'x-forwarded-for': '192.168.0.31' }), trusted), '192.168.0.31');
  assert.equal(clientAddress('10.0.0.5', headers({ 'x-forwarded-for': '192.168.0.31' }), trusted), '192.168.0.31');
  // What the sender wrote before the proxies added theirs does not count.
  assert.equal(clientAddress('127.0.0.1', headers({ 'x-forwarded-for': '6.6.6.6, 192.168.0.31, 10.0.0.5' }), trusted), '192.168.0.31');
  assert.equal(clientAddress('127.0.0.1', headers({ 'x-forwarded-for': 'not-an-ip, 192.168.0.31' }), trusted), '192.168.0.31');
  // Only proxies all the way, or nothing said.
  assert.equal(clientAddress('127.0.0.1', headers({ 'x-forwarded-for': '10.0.0.5' }), trusted), '10.0.0.5');
  assert.equal(clientAddress('127.0.0.1', headers({ 'x-forwarded-for': 'garbage', 'cf-connecting-ip': 'also garbage' }), trusted), '127.0.0.1');
  assert.equal(clientAddress(undefined, headers({}), trusted), null);
  // Nothing named: this computer only.
  assert.equal(clientAddress('10.0.0.5', headers({ 'x-forwarded-for': '192.168.0.31' }), trustedProxies('')), '10.0.0.5');
});
