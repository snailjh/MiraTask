import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { type Db, openDb, SCHEMA } from '../server/db.ts';
import { putReleaseNotice } from '../server/routes/announcement.ts';
import { announceRelease } from '../server/releaseNotice.ts';
import { itemsOf, releaseNoticeText } from '../shared/changelog.ts';

process.env.HELP_GREETING = 'off';
process.env.AI_SETUP_CHECK = 'off';
const temp = mkdtempSync(join(tmpdir(), 'mira-notice-'));
after(() => removeTemp(temp));

/** What the notes of a new version need of the server: its database, and events that go nowhere here. */
const ctxOf = (db: Db) => ({
  db,
  all: (sql: string, ...args: any[]) => db.prepare(sql).all(...args).map((r) => ({ ...r })),
  get: (sql: string, ...args: any[]) => db.prepare(sql).get(...args),
  run: (sql: string, ...args: any[]) => db.prepare(sql).run(...args),
  emit: () => {},
}) as never;

function server(db = openDb(':memory:')) {
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), undefined, undefined, null, null);
  return Object.assign(() => {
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
  }, { db, app });
}

test('the 슈퍼관리자 puts up to three notices for everyone, each closes each, a change shows again, and they end by themselves', async () => {
  const client = server();
  const x = () => ctxOf(client.db);
  const boss = client();
  await boss('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const { token } = (await boss('POST', '/invites', {})).data;
  const mate = client();
  await mate('POST', `/invites/${token}`, { name: '팀원', email: 'member@example.com', password: 'password-2' });
  const outside = client();

  const notice = { text: '오늘 18시 서버 점검\nhttps://example.com/info', level: 'warning', until: null, onLogin: false };
  const up = async (who = mate) => ((await who('GET', '/me')).data.announcements ?? []) as any[];
  assert.equal((await mate('POST', '/announcements', notice)).status, 403, 'only the 슈퍼관리자');
  assert.equal((await boss('POST', '/announcements', { ...notice, text: '  ' })).status, 400);
  assert.equal((await boss('POST', '/announcements', { ...notice, level: 'loud' })).status, 400);
  assert.equal((await boss('POST', '/announcements', { ...notice, until: new Date(Date.now() - 1000).toISOString() })).data.error, '끝나는 시각이 이미 지났습니다.');
  assert.deepEqual(await up(), []);

  const first = (await boss('POST', '/announcements', notice)).data;
  assert.equal(first.marquee, false, 'it stands still unless asked to flow');
  assert.equal((await boss('POST', '/announcements', { ...notice, marquee: 'yes' })).status, 400);
  let [seen] = await up();
  assert.deepEqual([seen.text, seen.level, seen.isClosed], [notice.text, 'warning', false]);
  assert.equal((await outside('GET', '/me')).data.announcements, undefined, 'not on the login page unless asked');

  assert.equal((await mate('POST', `/announcements/${first.id}/close`, { version: first.version })).status, 200);
  assert.equal((await up())[0].isClosed, true);
  assert.equal((await up(boss))[0].isClosed, false, 'closed for that one only');
  assert.equal((await outside('POST', `/announcements/${first.id}/close`, { version: first.version })).status, 401);

  const changed = (await boss('PUT', `/announcements/${first.id}`, { ...notice, text: '점검이 19시로 바뀌었습니다', onLogin: true, marquee: true })).data;
  assert.equal((await up())[0].marquee, true);
  assert.ok(changed.version > first.version);
  [seen] = await up();
  assert.deepEqual([seen.text, seen.isClosed], ['점검이 19시로 바뀌었습니다', false], 'a change shows again');
  const login = (await outside('GET', '/me')).data.announcements;
  assert.deepEqual([login.length, login[0].text, login[0].isClosed], [1, '점검이 19시로 바뀌었습니다', undefined], 'and on the login page');

  // Up to three at once, the most pressing first and of one kind the newest, each closed by itself.
  const info = (await boss('POST', '/announcements', { ...notice, text: '회의실 바뀜', level: 'info' })).data;
  const urgent = (await boss('POST', '/announcements', { ...notice, text: '지금 점검', level: 'urgent' })).data;
  assert.deepEqual((await up()).map((a) => a.text), ['지금 점검', '점검이 19시로 바뀌었습니다', '회의실 바뀜']);
  assert.equal((await boss('POST', '/announcements', notice)).status, 409, 'no fourth');
  await mate('POST', `/announcements/${urgent.id}/close`, { version: urgent.version });
  assert.deepEqual((await up()).map((a) => a.isClosed), [true, false, false]);
  assert.equal((await outside('GET', '/me')).data.announcements.length, 1, 'only the one for the login page there');

  // The notes of a new version go up where there is room, and give way to a notice of a person.
  assert.equal(putReleaseNotice(x(), 'Mira Task 0.3.0(으)로 업데이트했습니다.', new Date(Date.now() + 60_000).toISOString()), false, 'three of people: none');
  await boss('DELETE', `/announcements/${info.id}`);
  assert.equal(putReleaseNotice(x(), '0.3.0', new Date(Date.now() + 60_000).toISOString()), true);
  assert.equal(putReleaseNotice(x(), '0.3.1', new Date(Date.now() + 60_000).toISOString()), true, 'in place of the one before');
  assert.deepEqual((await up()).map((a) => [a.text, !!a.isRelease]), [['지금 점검', false], ['점검이 19시로 바뀌었습니다', false], ['0.3.1', true]]);
  const third = (await boss('POST', '/announcements', { ...notice, text: '새 공지', level: 'info' })).data;
  assert.deepEqual((await up()).map((a) => a.text), ['지금 점검', '점검이 19시로 바뀌었습니다', '새 공지'], 'a person comes first');
  await boss('DELETE', `/announcements/${third.id}`);
  await boss('DELETE', `/announcements/${urgent.id}`);

  await boss('PUT', `/announcements/${first.id}`, { ...notice, until: new Date(Date.now() + 300).toISOString() });
  assert.equal((await up()).length, 1);
  await new Promise((done) => setTimeout(done, 400));
  assert.deepEqual(await up(), [], 'its time is over');
  assert.equal((await boss('DELETE', `/announcements/${first.id}`)).status, 404, 'and it is gone');

  const last = (await boss('POST', '/announcements', notice)).data;
  assert.equal((await mate('DELETE', `/announcements/${last.id}`)).status, 403);
  await boss('DELETE', `/announcements/${last.id}`);
  assert.deepEqual(await up(), []);
  const said = (await boss('GET', '/audit')).data.filter((e: { action: string }) => e.action === 'announcement').map((e: { detail: string }) => e.detail.split(' ')[0]);
  assert.deepEqual(said.sort(), ['edit', 'edit', 'post', 'post', 'post', 'post', 'post', 'remove', 'remove', 'remove', 'remove']);
});

test('the notice there was before there could be three moves in, and who closed it keeps it closed', () => {
  const file = join(temp, 'before.db');
  openDb(file).close();
  // As another program, without 오메가, which the server puts on its own connection only.
  const db = new DatabaseSync(file);
  db.exec("INSERT INTO users (name, email, password_hash, created_at) VALUES ('관리자', 'a@example.com', 'x', '2026-01-01'), ('팀원', 'b@example.com', 'x', '2026-01-01')");
  // As the version before left it: the notice in the settings, and who closed which version of it.
  db.exec(`DROP TABLE announcement_closed; DROP TABLE announcements;
    CREATE TABLE announcement_seen (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, version INTEGER NOT NULL);
    INSERT INTO settings VALUES ('announcement', '{"version":5,"text":"점검","level":"warning","until":null,"onLogin":true,"marquee":true,"at":"2026-12-01T00:00:00.000Z"}');
    INSERT INTO announcement_seen VALUES (1, 5), (2, 4);
    ALTER TABLE users DROP COLUMN help_seen;
    ALTER TABLE users ADD COLUMN tutorial TEXT;
    CREATE TABLE missions (user_id INTEGER, key TEXT, card_id INTEGER, done_at TEXT);
    ALTER TABLE users DROP COLUMN email_verified;
    DROP INDEX boards_move_id;
    ALTER TABLE boards DROP COLUMN move_id;
    DROP TABLE manual_pages;
    DROP INDEX boards_manual;
    ALTER TABLE boards DROP COLUMN manual;
    DROP TABLE world_events;
    DELETE FROM settings WHERE key = 'worldSince';
    DROP TABLE mira_talks;
    DROP TABLE oracle_words;
    PRAGMA user_version = ${SCHEMA - 9};`);
  db.close();
  const again = openDb(file);
  const x = ctxOf(again) as any;
  assert.deepEqual(x.all('SELECT version, text, level, on_login, marquee, source FROM announcements'), [{ version: 5, text: '점검', level: 'warning', on_login: 1, marquee: 1, source: 'person' }]);
  assert.deepEqual(x.all('SELECT user_id, version FROM announcement_closed'), [{ user_id: 1, version: 5 }], 'one who closed an older version sees it');
  assert.equal(x.get("SELECT 1 AS found FROM settings WHERE key = 'announcement'"), undefined);
  again.close();
});

test('the notice of a new version: what it brings, as much as fits, and where the rest is', () => {
  const notes = '- **Administration → Update** shows `a bar`\n  over two lines.\n- A [link](https://example.com) and more.';
  assert.deepEqual(itemsOf(notes), ['Administration → Update shows a bar over two lines.', 'A link and more.']);
  const url = 'https://github.com/snailjh/MiraTask/releases/tag/v0.3.0';
  assert.equal(releaseNoticeText('0.3.0', notes, 'en', url), `Mira Task was updated to 0.3.0.\n· Administration → Update shows a bar over two lines.\n· A link and more.\n${url}`);
  assert.match(releaseNoticeText('0.3.0', null, 'ko', url), /^Mira Task 0\.3\.0\(으\)로 업데이트했습니다\.\nhttps:/);
  const long = releaseNoticeText('0.3.0', Array.from({ length: 30 }, (_, i) => `- Item ${i} ${'x'.repeat(40)}`).join('\n'), 'en', url);
  assert.ok(long.length <= 500, String(long.length));
  assert.match(long, /\n…\nhttps:/, 'the rest is said to be there');
});

test('a new version is told once, after it holds, where the 슈퍼관리자 wants it, in the language of the team', async () => {
  const app = mkdtempSync(join(temp, 'app-'));
  const data = mkdtempSync(join(temp, 'data-'));
  mkdirSync(join(app, 'docs', 'changelog'), { recursive: true });
  writeFileSync(join(app, 'CHANGELOG.md'), '## [0.3.0] - 2026-12-30\n\n- Tables size their rows.\n');
  writeFileSync(join(app, 'docs', 'changelog', 'ko.md'), '## [0.3.0] - 2026-12-30\n\n- 표의 행 높이를 바꿀 수 있습니다.\n');
  const db = openDb(':memory:');
  const x = ctxOf(db) as any;
  const tell = (version: string) => announceRelease(x, { version, appDir: app, dataDir: data, every: 20 });
  const notices = () => x.all("SELECT text FROM announcements WHERE source = 'release'").map((r: { text: string }) => r.text);

  assert.equal(await tell('0.2.0'), false, 'a server with nobody yet has nothing to tell');
  db.exec("INSERT INTO users (name, email, password_hash, created_at) VALUES ('관리자', 'a@example.com', 'x', '2026-01-01')");
  db.exec("INSERT INTO settings VALUES ('lastVersion', '0.2.0') ON CONFLICT DO UPDATE SET value = excluded.value");
  assert.equal(await tell('0.2.1'), false, 'not wanted');
  assert.deepEqual(notices(), []);
  db.exec("INSERT INTO settings VALUES ('releaseNotice', '1')");
  assert.equal(await tell('0.2.1'), false, 'and said once: it was the version told last');

  // Put in place by the button, it waits for the watch to end.
  writeFileSync(join(data, 'update-pending.json'), '{}');
  let told: boolean | null = null;
  void tell('0.3.0').then((t) => { told = t; });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(told, null, 'not while it is watched');
  rmSync(join(data, 'update-pending.json'));
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(told, true);
  assert.deepEqual(notices(), ['Mira Task 0.3.0(으)로 업데이트했습니다.\n· 표의 행 높이를 바꿀 수 있습니다.\nhttps://github.com/snailjh/MiraTask/releases/tag/v0.3.0']);
  const until = Date.parse(x.get("SELECT until FROM announcements WHERE source = 'release'").until);
  assert.ok(Math.abs(until - (Date.now() + 3 * 86_400_000)) < 60_000, 'for three days');

  db.exec("INSERT INTO settings VALUES ('aiLanguage', 'en')");
  assert.equal(await tell('0.2.9'), false, 'a version put back is no news');
  assert.equal(await tell('0.3.0'), true, 'then the one after it is, in English, in place of the one before');
  assert.deepEqual(notices(), ['Mira Task was updated to 0.3.0.\n· Tables size their rows.\nhttps://github.com/snailjh/MiraTask/releases/tag/v0.3.0']);
});
