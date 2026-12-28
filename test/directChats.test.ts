import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

test('temporary direct chat requires online consent, isolates messages and deletes both sides', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'mira-direct-'));
  const app = createApp(openDb(':memory:'), join(directory, 'files'), { url: 'http://127.0.0.1:9/v1' });
  const actor = () => {
    let cookie = '';
    return {
      async call(method: string, path: string, data?: unknown) {
        const response = await app.request('/api' + path, {
          method, headers: { cookie, 'x-mira': '1', 'content-type': 'application/json' },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (response.headers.getSetCookie().length) cookie = response.headers.getSetCookie().map((item) => item.split(';')[0]).join('; ');
        return { status: response.status, data: await response.json() as any };
      },
      async connect() {
        const stream = await app.request('/api/events', { headers: { cookie } });
        const reader = stream.body!.getReader();
        await reader.read();
        return reader;
      },
    };
  };
  const a = actor(), b = actor(), c = actor();
  const one = { name: '관리자', email: 'a@example.com', password: 'password-1' };
  await a.call('POST', '/setup', one);
  for (const [person, email] of [[b, 'b@example.com'], [c, 'c@example.com']] as const) {
    const invite = await a.call('POST', '/invites');
    await person.call('POST', '/invites/' + invite.data.token, { name: email, email, password: 'password-2' });
  }
  const aid = (await a.call('GET', '/me')).data.user.id;
  const bid = (await b.call('GET', '/me')).data.user.id;
  assert.equal((await a.call('POST', '/direct-chats', { userId: bid })).status, 409);
  assert.equal((await a.call('POST', '/direct-chats', { userId: aid })).status, 403);
  const sa = await a.connect(), sb = await b.connect();
  try {
    const created = await a.call('POST', '/direct-chats', { userId: bid });
    assert.equal(created.status, 201);
    const path = '/direct-chats/' + created.data.id;
    assert.equal((await b.call('POST', '/direct-chats', { userId: aid })).data.id, created.data.id);
    assert.deepEqual((await c.call('GET', '/direct-chats')).data, []);
    assert.equal((await c.call('DELETE', path)).status, 404);
    assert.equal((await c.call('POST', path + '/read', { messageId: null })).status, 404);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].requestSeen, false);
    assert.equal((await b.call('POST', path + '/read', { messageId: null })).status, 200);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].requestSeen, true);
    assert.equal((await a.call('GET', '/direct-chats')).data[0].requestSeen, false, 'read progress is per participant');
    assert.equal((await a.call('POST', path + '/accept')).status, 403);
    assert.equal((await a.call('POST', path + '/messages', { text: '먼저 보냄' })).status, 409);
    assert.equal((await b.call('POST', path + '/accept')).status, 200);
    const message = { text: '안녕하세요', clientId: '28ce6743-0730-4ee1-b8c4-b94c3ecadf65' };
    assert.equal((await a.call('POST', path + '/messages', message)).status, 201);
    assert.equal((await a.call('POST', path + '/messages', message)).status, 200);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].messages[0].text, '안녕하세요');
    assert.equal((await b.call('GET', '/direct-chats')).data[0].readCount, 0);
    assert.equal((await b.call('POST', path + '/read', { messageId: '28ce6743-0730-4ee1-b8c4-b94c3ecadf66' })).status, 400);
    assert.equal((await b.call('POST', path + '/read', { messageId: message.clientId })).status, 200);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].readCount, 1);
    assert.equal((await a.call('GET', '/direct-chats')).data[0].readCount, 0);
    assert.equal((await a.call('POST', path + '/messages', { text: '페이지 공유', page: 'javascript:alert(1)' })).status, 400);
    assert.equal((await a.call('POST', path + '/messages', { text: '페이지 공유', page: '//example.com' })).status, 400);
    assert.equal((await a.call('POST', path + '/messages', { text: '페이지 공유', page: '/invite/private-token' })).status, 400);
    assert.equal((await a.call('POST', path + '/messages', { text: '페이지 공유', page: '/b/1/2' })).status, 201);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].messages[1].page, '/b/1/2');
    assert.equal((await b.call('POST', path + '/read', { messageId: message.clientId })).status, 200);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].readCount, 1, 'late receipt does not mark a newer message read');
    const last = (await b.call('GET', '/direct-chats')).data[0].messages[1].id;
    await b.call('POST', path + '/read', { messageId: last });
    await b.call('POST', path + '/read', { messageId: null });
    await b.call('POST', path + '/read', { messageId: message.clientId });
    assert.equal((await b.call('GET', '/direct-chats')).data[0].readCount, 2, 'late receipts never move progress backwards');
    const secondTab = actor();
    await secondTab.call('POST', '/login', { email: 'b@example.com', password: 'password-2' });
    assert.equal((await secondTab.call('GET', '/direct-chats')).data[0].readCount, 2, 'another session retains read progress');
    await sb.cancel();
    assert.equal((await a.call('POST', path + '/messages', { text: '오프라인 전송' })).status, 409);
    assert.equal((await b.call('GET', '/direct-chats')).data[0].messages.length, 2);
    assert.equal((await b.call('DELETE', path)).status, 200);
    assert.deepEqual((await a.call('GET', '/direct-chats')).data, []);
    assert.deepEqual((await b.call('GET', '/direct-chats')).data, []);
    const sb2 = await b.connect();
    try {
      const next = await a.call('POST', '/direct-chats', { userId: bid });
      assert.notEqual(next.data.id, created.data.id);
      assert.deepEqual(next.data.messages, []);
      assert.equal(next.data.readCount, 0);
      assert.equal(next.data.requestSeen, false, 'new conversations have fresh receipts');
      const now = Date.now();
      t.mock.method(Date, 'now', () => now + 121_000);
      assert.deepEqual((await a.call('GET', '/direct-chats')).data, []);
    } finally { await sb2.cancel(); }
  } finally {
    await sa.cancel();
    await sb.cancel();
    rmSync(directory, { recursive: true, force: true });
  }
});
