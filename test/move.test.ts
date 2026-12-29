import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb, SCHEMA } from '../server/db.ts';
import { moveOut, MoveOuts, movingIn, noteMoveIn, receive, settleMoveIn } from '../server/move.ts';
import { Backups, listBackups } from '../server/backup.ts';
import { noteRestore, restoringIn, settleRestore } from '../server/restore.ts';

process.env.HELP_GREETING = 'off';
process.env.AI_SETUP_CHECK = 'off';
const admin = { name: '관리자', email: 'admin@example.com', password: 'password-1' };
const member = { name: '팀원', email: 'member@example.com', password: 'password-2' };
const PASSPHRASE = '이사 암호 2026!';

const temp = mkdtempSync(join(tmpdir(), 'mira-move-'));
after(() => removeTemp(temp));

/** A server with its data in a folder of its own, as on a real disk. */
function server(dataDir = mkdtempSync(join(temp, 'data-')), backups?: Backups) {
  const db = openDb(join(dataDir, 'mira.db'));
  let restarts = 0;
  const app = createApp(db, join(dataDir, 'files'), undefined, backups, null, null, () => restarts++);
  const client = () => {
    const cookies = new Map<string, string>();
    return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const isRaw = body instanceof Uint8Array;
      const res = await app.request(`/api${path}`, {
        method,
        headers: { 'x-mira': '1', cookie: [...cookies].map((x) => x.join('=')).join('; '), ...(!isRaw && { 'content-type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : isRaw ? (body as unknown as BodyInit) : JSON.stringify(body),
      });
      for (const set of res.headers.getSetCookie()) {
        const [name, value] = set.split(';')[0].split('=');
        if (value) cookies.set(name, value);
      }
      const isJson = res.headers.get('content-type')?.includes('json');
      return { status: res.status, headers: res.headers, data: (isJson ? await res.json() : new Uint8Array(await res.arrayBuffer())) as any };
    };
  };
  return { db, app, client, dataDir, restarts: () => restarts };
}

const moveIn = (call: ReturnType<ReturnType<typeof server>['client']>, file: Uint8Array, passphrase = PASSPHRASE) =>
  call('POST', '/move/in', file, { 'x-mira-passphrase': encodeURIComponent(passphrase), 'content-type': 'application/octet-stream' });

test('a whole server moves to a new one in one locked file, history, files and logins and all', async () => {
  const old = server();
  const boss = old.client();
  await boss('POST', '/setup', admin);
  const boardId = (await boss('POST', '/boards', { name: '이사할 보드', isPublic: true })).data.id;
  const [todo] = (await boss('GET', `/boards/${boardId}`)).data.columns;
  const card = (await boss('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: '옮겨질 카드' })).data;
  await boss('PATCH', `/cards/${card.id}`, { title: '옮겨질 카드 (고침)' });
  const content = new TextEncoder().encode('첨부파일 내용 '.repeat(200_000)); // more than one sealed piece
  const file = (await boss('POST', `/cards/${card.id}/files?name=${encodeURIComponent('보고서.txt')}`, content, { 'content-type': 'text/plain' })).data;
  const { token } = (await boss('POST', '/invites', {})).data;
  const mate = old.client();
  assert.equal((await mate('POST', `/invites/${token}`, member)).status, 200);

  // Only the 슈퍼관리자 makes it, with their own password, and a passphrase long enough.
  assert.equal((await mate('POST', '/move/out', { password: member.password, passphrase: PASSPHRASE })).status, 403);
  assert.equal((await boss('POST', '/move/out', { password: 'wrong', passphrase: PASSPHRASE })).status, 400);
  assert.equal((await boss('POST', '/move/out', { password: admin.password, passphrase: 'short' })).status, 400);
  const started = await boss('POST', '/move/out', { password: admin.password, passphrase: PASSPHRASE });
  // Made in the background: a proxy in front does not wait long for an answer.
  assert.equal(started.status, 202);
  assert.equal(started.data.making, true);
  assert.equal((await boss('POST', '/move/out', { password: admin.password, passphrase: PASSPHRASE })).status, 409, 'one at a time');
  assert.equal((await mate('GET', '/move/out')).status, 403);
  let state = started;
  while (state.data.making) {
    await new Promise((r) => setTimeout(r, 50));
    state = await boss('GET', '/move/out');
  }
  assert.equal(state.data.failed, null);
  const made = { data: state.data.made };
  assert.deepEqual([made.data.users, made.data.boards >= 1, made.data.files, made.data.bytes], [2, true, 1, content.length]);
  assert.match(made.data.name, /^mira-move-\d{4}-\d\d-\d\d\.mira$/);
  assert.equal((await mate('GET', `/move/out/${made.data.token}`)).status, 403, 'nor does anyone else download it');
  assert.equal((await boss('GET', '/move/out/nothing')).status, 404);
  const download = await boss('GET', `/move/out/${made.data.token}`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition') ?? '', /attachment; filename="mira-move-/);
  const sealed: Uint8Array = download.data;
  assert.equal(sealed.length, made.data.size);
  assert.equal(Buffer.from(sealed).indexOf(Buffer.from('옮겨질 카드')), -1, 'nothing of it can be read without the passphrase');
  assert.ok((await boss('GET', '/audit')).data.some((e: { action: string }) => e.action === 'move-out'));

  // A server in use takes nothing in from the web.
  assert.equal((await moveIn(old.client(), sealed)).status, 409);

  const fresh = server();
  const guest = fresh.client();
  assert.equal((await moveIn(guest, sealed, '틀린 암호입니다')).data.error, '암호가 맞지 않거나 파일이 손상되었습니다.');
  const changed = new Uint8Array(sealed);
  changed[changed.length - 100] ^= 1;
  assert.equal((await moveIn(guest, changed)).status, 400, 'a byte changed');
  assert.match((await moveIn(guest, sealed.subarray(0, sealed.length - 2000))).data.error, /끝까지 오지 않았습니다/, 'cut short');
  assert.match((await moveIn(guest, new TextEncoder().encode('hello'))).data.error, /이사용 파일이 아닙니다/);
  assert.equal((await moveIn(guest, sealed, '')).status, 400);
  assert.ok(!existsSync(movingIn(fresh.dataDir)) && !existsSync(`${movingIn(fresh.dataDir)}.part`), 'nothing is left of what failed');
  assert.equal(fresh.restarts(), 0);

  const taken = await moveIn(guest, sealed);
  assert.equal(taken.status, 200, JSON.stringify(taken.data));
  assert.deepEqual([taken.data.users, taken.data.files, taken.data.restarts], [2, 1, true]);
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(fresh.restarts(), 1, 'the server starts again to put it in place');
  assert.equal((await guest('POST', '/setup', { ...admin, email: 'other@example.com' })).status, 409, 'nobody sets it up meanwhile');
  assert.equal((await moveIn(guest, sealed)).status, 409);

  // As the server starts again.
  fresh.db.close();
  const moved = settleMoveIn(fresh.dataDir)!;
  assert.equal(moved.before, null, 'an empty server is not backed up first');
  assert.ok(!existsSync(movingIn(fresh.dataDir)));
  const db = openDb(join(fresh.dataDir, 'mira.db'));
  noteMoveIn(db, moved.manifest);
  db.close();
  const again = server(fresh.dataDir);
  const back = again.client();
  assert.equal((await back('POST', '/login', { email: admin.email, password: admin.password })).status, 200, 'the old login works');
  const board = (await back('GET', `/boards/${boardId}`)).data;
  assert.equal(board.cards.find((c: { id: number }) => c.id === card.id).title, '옮겨질 카드 (고침)');
  const got = await back('GET', `/files/${file.id}`);
  assert.equal(Buffer.compare(Buffer.from(got.data), Buffer.from(content)), 0, 'the attached file came over whole');
  assert.ok((await back('GET', `/cards/${card.id}/activity`)).status !== 500);
  assert.ok((await back('GET', '/audit')).data.some((e: { action: string }) => e.action === 'join'), 'and its history');
  const notice = (await back('GET', '/move')).data.movedIn;
  assert.deepEqual([notice.users, notice.files, notice.bytes], [2, 1, content.length]);
  const other = again.client();
  assert.equal((await other('POST', '/login', { email: member.email, password: member.password })).status, 200);
  assert.equal((await other('GET', '/move')).status, 403);
  await back('DELETE', '/move');
  assert.equal((await back('GET', '/move')).data.movedIn, null);
  again.db.close();
  old.db.close();
});

test('a file of a newer version is refused, and nothing of it stays', async () => {
  const old = server();
  await old.client()('POST', '/setup', admin);
  old.db.close();
  const db = new DatabaseSync(join(old.dataDir, 'mira.db'));
  db.exec(`PRAGMA user_version = ${SCHEMA + 1}`);
  db.close();
  const path = join(temp, 'newer.mira');
  await moveOut(old.dataDir, path, PASSPHRASE, '9.9.9', { N: 2 ** 10, r: 8, p: 1 });
  const { createReadStream } = await import('node:fs');
  const to = mkdtempSync(join(temp, 'data-'));
  await assert.rejects(receive(to, createReadStream(path), PASSPHRASE), /더 새 버전\(9\.9\.9\)/);
  assert.deepEqual(readdirSync(to), []);
});

test('moving in over a server that has data keeps what was there in a backup', async () => {
  const old = server();
  await old.client()('POST', '/setup', admin);
  old.db.close();
  const path = join(temp, 'over.mira');
  await moveOut(old.dataDir, path, PASSPHRASE, '0.1.0', { N: 2 ** 10, r: 8, p: 1 });
  const other = server();
  await other.client()('POST', '/setup', { ...admin, email: 'own@example.com' });
  other.db.close();
  const { createReadStream } = await import('node:fs');
  await receive(other.dataDir, createReadStream(path), PASSPHRASE);
  const { before } = settleMoveIn(other.dataDir)!;
  assert.ok(before && existsSync(join(other.dataDir, 'backups', `${before}.db`)));
  const db = new DatabaseSync(join(other.dataDir, 'mira.db'), { readOnly: true });
  assert.deepEqual(db.prepare('SELECT email FROM users').all().map((u) => u.email), [admin.email]);
  db.close();
});

test('the 슈퍼관리자 of a server in use takes in another one from 관리, by their password, and it is backed up first', async () => {
  const old = server();
  await old.client()('POST', '/setup', admin);
  old.db.close();
  const path = join(temp, 'replace.mira');
  await moveOut(old.dataDir, path, PASSPHRASE, '0.1.0', { N: 2 ** 10, r: 8, p: 1 });
  const { readFileSync } = await import('node:fs');
  const file = new Uint8Array(readFileSync(path));

  const here = server();
  const own = here.client();
  await own('POST', '/setup', { ...admin, email: 'own@example.com' });
  const replace = (call: typeof own, password: string) =>
    call('POST', '/move/in/replace', file, { 'x-mira-passphrase': encodeURIComponent(PASSPHRASE), 'x-mira-password': encodeURIComponent(password), 'content-type': 'application/octet-stream' });
  // Not on the first page any more, nor by anyone but the 슈퍼관리자, nor without their password.
  assert.equal((await moveIn(here.client(), file)).status, 409);
  assert.equal((await replace(here.client(), admin.password)).status, 401);
  const { token } = (await own('POST', '/invites', {})).data;
  const them = here.client();
  assert.equal((await them('POST', `/invites/${token}`, member)).status, 200);
  assert.equal((await replace(them, member.password)).status, 403);
  assert.equal((await replace(own, 'wrong-password')).status, 400);
  assert.equal(here.restarts(), 0);

  const moved = await replace(own, admin.password);
  assert.equal(moved.status, 200);
  assert.equal(moved.data.restarts, true);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(here.restarts(), 1);
  assert.ok(existsSync(movingIn(here.dataDir)));
  assert.ok(here.db.prepare("SELECT 1 FROM audit_log WHERE action = 'move-in'").get());
  here.db.close();

  const { before } = settleMoveIn(here.dataDir)!;
  assert.ok(before && existsSync(join(here.dataDir, 'backups', `${before}.db`)));
  const db = new DatabaseSync(join(here.dataDir, 'mira.db'), { readOnly: true });
  assert.deepEqual(db.prepare('SELECT email FROM users').all().map((u) => u.email), [admin.email]);
  db.close();
});

test('a move-out file that cannot be made says so to the one who asked, and the next one can be made', async () => {
  const dataDir = mkdtempSync(join(temp, 'broken-'));
  const outs = new MoveOuts(dataDir);
  let made = 0;
  const error = console.error;
  console.error = () => {};
  try {
    await outs.start(join(dataDir, 'nothing-here'), 1, PASSPHRASE, '0.1.0', () => made++, { N: 2 ** 10, r: 8, p: 1 });
  } finally {
    console.error = error;
  }
  assert.equal(made, 0);
  assert.match(outs.state(1).failed ?? '', /만들지 못했습니다/);
  assert.equal(outs.state(2).failed, null, 'nor is it told to anyone else');
  const old = server();
  await old.client()('POST', '/setup', admin);
  old.db.close();
  await outs.start(old.dataDir, 1, PASSPHRASE, '0.1.0', () => made++, { N: 2 ** 10, r: 8, p: 1 });
  assert.equal(made, 1);
  assert.deepEqual([outs.state(1).failed, !!outs.state(1).made], [null, true]);
});

test('the 슈퍼관리자 restores a backup from 관리 → 백업 by their password; what there was is backed up first, and the log says who', async () => {
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const backups = new Backups(dataDir);
  const here = server(dataDir, backups);
  const own = here.client();
  await own('POST', '/setup', admin);
  const { token } = (await own('POST', '/invites', {})).data;
  const them = here.client();
  await them('POST', `/invites/${token}`, member);
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  writeFileSync(join(dataDir, 'files', 'pic'), '사진');
  here.db.prepare("UPDATE users SET image = 'pic' WHERE email = ?").run(admin.email);
  backups.runNow();
  const place = (await own('GET', '/backups')).data[0];
  const [made] = place.backups;
  assert.equal(place.backups.length, 1);
  // What came after the backup, and a file that went.
  here.db.prepare("UPDATE users SET name = '바뀐 이름' WHERE email = ?").run(admin.email);
  rmSync(join(dataDir, 'files', 'pic'));

  const ask = { dir: place.dir, name: made.name, password: admin.password };
  const restore = (call: typeof own, body: unknown) => call('POST', '/backups/restore', body);
  assert.equal((await restore(them, { ...ask, password: member.password })).status, 403);
  assert.equal((await restore(own, { ...ask, password: 'wrong-password' })).status, 400);
  assert.equal((await restore(own, { ...ask, dir: temp })).status, 400, 'only from where the server backs up');
  for (const name of ['mira-2020-01-01T00-00-00-000Z', '../mira', `../backups/${made.name}`]) assert.equal((await restore(own, { ...ask, name })).status, 409, name);
  assert.equal(here.restarts(), 0);
  assert.ok(!existsSync(restoringIn(dataDir)) && !existsSync(`${restoringIn(dataDir)}.part`));

  const done = await restore(own, ask);
  assert.equal(done.status, 200);
  assert.deepEqual([done.data.at, done.data.restarts], [made.at, true]);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(here.restarts(), 1, 'the server starts again to put it in place');
  assert.equal((await restore(own, ask)).status, 409, 'one at a time');
  here.db.close();

  const settled = settleRestore(dataDir)!;
  assert.ok(!existsSync(restoringIn(dataDir)));
  const db = openDb(join(dataDir, 'mira.db'));
  noteRestore(db, settled);
  assert.equal((db.prepare('SELECT name FROM users WHERE email = ?').get(admin.email) as { name: string }).name, admin.name);
  assert.ok(existsSync(join(dataDir, 'files', 'pic')), 'the files of the backup come back');
  const log = db.prepare("SELECT a.detail, u.email FROM audit_log a JOIN users u ON u.id = a.actor_id WHERE a.action = 'backup-restore'").get() as { detail: string; email: string };
  assert.deepEqual([log.email, log.detail], [admin.email, `${made.at} ${settled.before}`]);
  db.close();
  const before = listBackups(join(dataDir, 'backups')).find((b) => b.at === settled.before)!;
  const old = new DatabaseSync(join(dataDir, 'backups', `${before.name}.db`), { readOnly: true });
  assert.equal((old.prepare('SELECT name FROM users WHERE email = ?').get(admin.email) as { name: string }).name, '바뀐 이름', 'how it was is kept');
  old.close();
  assert.equal(settleRestore(dataDir), null);
});

test('a chosen backup that cannot be put in place is dropped, so that the server starts with what it has', () => {
  const dataDir = mkdtempSync(join(temp, 'data-'));
  openDb(join(dataDir, 'mira.db')).close();
  mkdirSync(restoringIn(dataDir));
  writeFileSync(join(restoringIn(dataDir), 'mira.db'), 'x'.repeat(5000));
  writeFileSync(join(restoringIn(dataDir), 'about.json'), JSON.stringify({ name: 'mira-x', at: '2026-01-01T00:00:00.000Z', by: admin.email }));
  assert.throws(() => settleRestore(dataDir));
  assert.ok(!existsSync(restoringIn(dataDir)));
  assert.equal(settleRestore(dataDir), null);
});
