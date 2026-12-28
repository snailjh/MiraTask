import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

process.env.TUTORIAL = 'off';
process.env.AI_SETUP_CHECK = 'off';
const temp = mkdtempSync(join(tmpdir(), 'mira-notice-'));
after(() => removeTemp(temp));

function server() {
  const app = createApp(openDb(':memory:'), mkdtempSync(join(temp, 'files-')), undefined, undefined, null, null);
  return () => {
    const cookies = new Map<string, string>();
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { 'x-mira': '1', 'content-type': 'application/json', cookie: [...cookies].map((x) => x.join('=')).join('; ') },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const set of res.headers.getSetCookie()) {
        const [name, value] = set.split(';')[0].split('=');
        if (value) cookies.set(name, value);
      }
      return { status: res.status, data: (await res.json()) as any };
    };
  };
}

test('the 슈퍼관리자 puts up one notice for everyone, each closes it, a change shows again, and it ends by itself', async () => {
  const client = server();
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const { token } = (await boss('POST', '/invites', {})).data;
  const mate = client();
  await mate('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
  const outside = client();

  const notice = { text: '오늘 18시 서버 점검\nhttps://example.com/info', level: 'warning', until: null, onLogin: false };
  assert.equal((await mate('PUT', '/announcement', notice)).status, 403, 'only the 슈퍼관리자');
  assert.equal((await boss('PUT', '/announcement', { ...notice, text: '  ' })).status, 400);
  assert.equal((await boss('PUT', '/announcement', { ...notice, level: 'loud' })).status, 400);
  assert.equal((await boss('PUT', '/announcement', { ...notice, until: new Date(Date.now() - 1000).toISOString() })).data.error, '끝나는 시각이 이미 지났습니다.');
  assert.equal((await mate('GET', '/me')).data.announcement, undefined);

  const first = (await boss('PUT', '/announcement', notice)).data;
  assert.equal(first.marquee, false, 'it stands still unless asked to flow');
  assert.equal((await boss('PUT', '/announcement', { ...notice, marquee: 'yes' })).status, 400);
  let seen = (await mate('GET', '/me')).data.announcement;
  assert.deepEqual([seen.text, seen.level, seen.isClosed], [notice.text, 'warning', false]);
  assert.equal((await outside('GET', '/me')).data.announcement, undefined, 'not on the login page unless asked');

  assert.equal((await mate('POST', '/announcement/close', { version: first.version })).status, 200);
  assert.equal((await mate('GET', '/me')).data.announcement.isClosed, true);
  assert.equal((await boss('GET', '/me')).data.announcement.isClosed, false, 'closed for that one only');
  assert.equal((await outside('POST', '/announcement/close', { version: first.version })).status, 401);

  const changed = (await boss('PUT', '/announcement', { ...notice, text: '점검이 19시로 바뀌었습니다', onLogin: true, marquee: true })).data;
  assert.equal((await mate('GET', '/me')).data.announcement.marquee, true);
  assert.ok(changed.version > first.version);
  seen = (await mate('GET', '/me')).data.announcement;
  assert.deepEqual([seen.text, seen.isClosed], ['점검이 19시로 바뀌었습니다', false], 'a change shows again');
  assert.equal((await outside('GET', '/me')).data.announcement.text, '점검이 19시로 바뀌었습니다', 'and on the login page');
  assert.equal((await outside('GET', '/me')).data.announcement.isClosed, undefined);

  await boss('PUT', '/announcement', { ...notice, until: new Date(Date.now() + 300).toISOString() });
  assert.ok((await mate('GET', '/me')).data.announcement);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal((await mate('GET', '/me')).data.announcement, undefined, 'its time is over');

  await boss('PUT', '/announcement', notice);
  assert.equal((await mate('DELETE', '/announcement')).status, 403);
  await boss('DELETE', '/announcement');
  assert.equal((await mate('GET', '/me')).data.announcement, undefined);
  const said = (await boss('GET', '/audit')).data.filter((e: { action: string }) => e.action === 'announcement').map((e: { detail: string }) => e.detail.split(' ')[0]);
  assert.deepEqual(said.sort(), ['edit', 'edit', 'post', 'post', 'remove']);
});
