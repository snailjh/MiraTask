import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { removeTemp } from './temp.ts';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { Backups, listBackups, makeBackup, outdated, type Backup } from '../server/backup.ts';
import { isBehind, migrate, openDb } from '../server/db.ts';
import { localDay } from '../shared/dates.ts';
import { restore } from '../server/restore.ts';
import { readLabels } from '../server/labels.ts';
import { withoutOwn } from '../server/guides.ts';
import { type LlmConfig, serverUrl } from '../server/llm.ts';
import type { MakeMailer, Mailer, SmtpConfig } from '../server/mail.ts';
import type { Oidc } from '../server/oidc.ts';
import { bodyWithSymbols, withSymbols } from '../shared/symbols.ts';
import { findMentions, splitNames } from '../shared/mentions.ts';
import { placeNextTo } from '../shared/order.ts';
import { holidayOn, holidaysOf, isFreeDay } from '../shared/holidays.ts';
import { daysApart, forecast, inOrder, moveStep, plan, shiftDate, shiftsAfter, withoutDetours, withoutSlack, withoutStep, withSlack, workday, workdays, type Dated, type Step } from '../shared/process.ts';
import { plainText, toRichText } from '../shared/richText.ts';
import { stageOf, type Assignment, type BackupPlace, type BoardItem, type BatchRun, type BoardDetail, type Card, type Group, type CardDetail, type CardNote, type Column, type Guide, type Notice, type Process, type SearchHit, type StoredSummary, type SummaryRun, type User, type Version, type AuditEntry, type LoginPlace, type PendingInvite, type Storage , type SystemLink, type Me, type SsoLogin, type ApiToken, type Webhook, type TrashItem } from '../shared/types.ts';
import { unfinishedBefore } from '../shared/format.ts';
import { hashOf } from '../shared/summary.ts';
import { assignable, readAnswer, toTable } from '../web/src/processAi.ts';
import { delaysOf } from '../web/src/delay.ts';
import { shownOf, withoutNoOne, withTitle } from '../web/src/summaryText.ts';
import { withoutAddress } from '../server/agent.ts';
import { codeAt, fromBase32, stepAt } from '../server/otp.ts';
import { dayAfter, lastRun, nextRun, runName } from '../shared/repeat.ts';
import { CONTEXT, momentText, people, PROMPT_LIMIT } from '../shared/aiText.ts';
import { teamFacts } from '../server/teamWorld.ts';
import { activityFacts } from '../server/activityWorld.ts';
import { acting, worldNow, worldSince } from '../server/omega.ts';
import { changesSeen } from '../server/omegaRead.ts';

// Nothing in these tests may reach an AI that happens to run on this computer.
process.env.LLM_URL = 'http://127.0.0.1:9/v1';

const admin = { name: '관리자', email: 'Admin@Example.com', password: 'password-1' };
// 도움말 opens by itself for who joins, of which only its own test is.
process.env.HELP_GREETING = 'off';
// The AI stays on without an AI server, for the tests of what it says then; one of its own checks it is turned off.
process.env.AI_SETUP_CHECK = 'off';
const member = { name: '팀원', email: 'member@example.com', password: 'password-2' };

const temp = mkdtempSync(join(tmpdir(), 'mira-test-'));
after(() => removeTemp(temp));

/** With `backups` the data is in a folder of its own, as backups copy the file of the DB. `mail` stands in for sending mail. */
function setup(llm?: LlmConfig, backups?: (dataDir: string) => Backups, mail: Mailer | null = null, oidc: Oidc | null = null) {
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const filesDir = backups ? join(dataDir, 'files') : mkdtempSync(join(temp, 'files-'));
  const db = openDb(backups ? join(dataDir, 'mira.db') : ':memory:');
  const app = createApp(db, filesDir, llm, backups?.(dataDir), mail, oidc);
  /** A browser stand-in that remembers its cookies. */
  const client = () => {
    const cookies = new Map<string, string>();
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { 'x-mira': '1', cookie: [...cookies].map((x) => x.join('=')).join('; '), 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const set of res.headers.getSetCookie()) {
        const [name, value] = set.split(';')[0].split('=');
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
      // A file comes as it is.
      const answer: { status: number; data: any; location?: string | null } = { status: res.status, location: res.headers.get('location'), data: (res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text()) as any };
      return answer;
    };
  };
  return { db, app, client, filesDir, dataDir };
}

test('personal calendar summary facts stay with their owner and exclude task events', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const other = await joiner(client, call)(member);
  const board = (await call('GET', '/boards')).data.find((item: BoardItem) => item.isPersonal);
  const shared = await call('POST', '/boards', { name: '공유 보드', isPublic: true });
  assert.equal((await call('GET', '/boards/' + board.id + '/calendar-summary')).data.facts, '');
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const end = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
  await call('POST', '/calendar/events', { title: '나만의 예약', start: date, end });
  await other.call('POST', '/calendar/events', { title: '다른 사람의 비밀', start: date, end });
  const response = await call('GET', '/boards/' + board.id + '/calendar-summary');
  assert.equal(response.status, 200);
  assert.match(response.data.facts, /나만의 예약/);
  assert.doesNotMatch(response.data.facts, /다른 사람의 비밀/);
  assert.equal((await call('GET', '/boards/' + shared.data.id + '/calendar-summary')).status, 403);
  assert.equal((await call('GET', '/boards/' + shared.data.id + '/summaries/calendar')).status, 403);
  assert.equal((await call('GET', '/boards/' + shared.data.id + '/summaries/personal')).status, 403);
  const theirs = (await other.call('GET', '/boards')).data.find((item: BoardItem) => item.isPersonal);
  const own = await other.call('GET', '/boards/' + theirs.id + '/calendar-summary');
  assert.match(own.data.facts, /다른 사람의 비밀/);
  assert.doesNotMatch(own.data.facts, /나만의 예약/);
});

test('an error with a number in it also sends its wording and the number, for the page to say in its language', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  // An AI server that does not answer.
  const many = await call('PATCH', '/ai/server', { url: 'http://127.0.0.1:9/v1' });
  assert.equal(many.status, 400);
  const wording = '{0}에 연결할 수 없습니다. 그 컴퓨터에서 LM Studio의 서버를 켜고, 같은 네트워크에서 쓰도록(Serve on Local Network) 해 주세요.';
  assert.deepEqual(many.data, { error: wording.replace('{0}', 'http://127.0.0.1:9/v1'), template: wording, values: { 0: 'http://127.0.0.1:9/v1' } });
  const gone = await call('GET', '/cards/999999');
  assert.deepEqual(gone.data, { error: '카드를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.' }, 'one without numbers is as before');
  const { serverText, applyLanguage } = await import('../web/src/i18n.ts');
  try {
    await applyLanguage('en');
    assert.equal(serverText(many.data, ''), 'Cannot connect to http://127.0.0.1:9/v1. On that computer, start the LM Studio server and allow it on the local network (Serve on Local Network).');
    assert.equal(serverText(gone.data, ''), 'The card could not be found. It may have been deleted.');
  } finally {
    await applyLanguage('ko');
  }
});

test('answers go compressed to a browser that takes it, but not the stream of events', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const board = (await call('POST', '/boards', { name: '큰 보드', isPublic: true })).data;
  const column = (await call('GET', '/boards/' + board.id)).data.columns[0].id;
  for (let i = 0; i < 30; i++) await call('POST', `/boards/${board.id}/cards`, { columnId: column, title: `카드 ${i} 결제 오류 랜딩 문구` });
  const login = await app.request('/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ email: admin.email, password: admin.password }),
  });
  const cookie = login.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const res = await app.request('/api/boards/' + board.id, { headers: { cookie, 'accept-encoding': 'gzip, deflate, br' } });
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.match(res.headers.get('vary') ?? '', /accept-encoding/i);
  const text = await new Response(res.body!.pipeThrough(new DecompressionStream('gzip'))).text();
  assert.equal(JSON.parse(text).cards.length, 30);
  assert.equal((await app.request('/api/boards/' + board.id, { headers: { cookie } })).headers.get('content-encoding'), null, 'not to one that does not');
  const events = await app.request('/api/events', { headers: { cookie, 'accept-encoding': 'gzip' } });
  try {
    assert.equal(events.headers.get('content-encoding'), null, 'events go out one by one');
  } finally {
    await events.body!.cancel();
  }
});

test('presence combines connections, allows reconnect grace and requires login', async (t) => {
  const { app, client } = setup();
  await client()('POST', '/setup', admin);
  assert.equal((await app.request('/api/presence')).status, 401);
  const login = await app.request('/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ email: admin.email, password: admin.password }),
  });
  const cookie = login.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const headers = { cookie };
  const status = async () => (await (await app.request('/api/presence', { headers })).json()).online;
  const id = (await (await app.request('/api/me', { headers })).json()).user.id;
  assert.deepEqual(await status(), []);
  const one = (await app.request('/api/events', { headers })).body!.getReader();
  const two = (await app.request('/api/events', { headers })).body!.getReader();
  try {
    await one.read();
    await two.read();
    assert.deepEqual(await status(), [id]);
    await one.cancel();
    assert.deepEqual(await status(), [id]);
    await two.cancel();
    assert.deepEqual(await status(), [id]);
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 31_000);
    assert.deepEqual(await status(), []);
  } finally {
    await one.cancel();
    await two.cancel();
  }
});

test('the world of the team says whom one may see, their roles and who has Mira Task open, and what it does not know', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const board = (await call('POST', '/boards', { name: '외주', isPublic: false })).data.id;
  const guest = client();
  await guest('POST', `/invites/${(await call('POST', '/invites', { boardId: board })).data.token}`, { name: '협력사', email: 'guest@example.com', password: 'password-3' });
  const ids = Object.fromEntries((db.prepare('SELECT id, name FROM users').all() as { id: number; name: string }[]).map((u) => [u.name, u.id]));
  const x = (online: number[]) => ({ all: (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as never[], online: () => new Set(online) });

  const told = teamFacts(x([ids['관리자']]), { id: ids['팀원'] } as User);
  assert.match(told, /함께 일하는 사람 2명 가운데 지금 Mira Task를 열어 둔 사람 2명/, 'who asks has it open');
  assert.match(told, /## 지금 접속해 있음 \(2명\)\n- 관리자 \(슈퍼관리자\)\n- 팀원 \(일반멤버, 묻는 사람\)/);
  assert.doesNotMatch(told, /협력사/, 'nor one outside brought into a board that the one who asks is not on');
  assert.match(told, /## 알 수 없는 것\n- 접속한 사람이 지금 어느 화면에서 무엇을 하는지/);
  assert.match(teamFacts(x([]), { id: ids['관리자'] } as User), /## 지금 접속해 있지 않음 \(2명\)\n- 팀원 \(일반멤버\)\n- 협력사 \(외부 사용자\)/, 'administrators see all');
  // Brought into one board, one sees only those there.
  const theirs = teamFacts(x([ids['팀원']]), { id: ids['협력사'] } as User);
  assert.doesNotMatch(theirs, /팀원/, 'not one of that board');
  assert.match(theirs, /- 관리자 \(슈퍼관리자\)/, 'who brought them in, its owner');
});

test('오메가 writes down every change of the world as it happens, by whom, whatever code made it, for those who may see it', async () => {
  const { client, db, app } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const ids = Object.fromEntries((db.prepare('SELECT id, name FROM users').all() as { id: number; name: string }[]).map((u) => [u.name, u.id]));
  const x = { all: (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as never[], get: (sql: string, ...args: unknown[]) => db.prepare(sql).get(...(args as never[])) as never };
  assert.ok(worldSince(x), 'since when');
  const open = (await call('POST', '/boards', { name: '웹', isPublic: true })).data.id;
  const [todo, , done] = (await call('GET', `/boards/${open}`)).data.columns;
  const card = (await call('POST', `/boards/${open}/cards`, { columnId: todo.id, title: '문', assigneeId: ids['팀원'] })).data.id;
  const before = worldNow(x);
  await mate('POST', `/cards/${card}/move`, { columnId: done.id });
  await mate('PATCH', `/cards/${card}`, { title: '방문', priority: 'urgent' });
  await mate('POST', `/cards/${card}/comments`, { body: '열었습니다' });
  const said = (from: number) => db.prepare('SELECT actor_id, by, kind, action, field, before, after FROM world_events WHERE id > ? ORDER BY id').all(from) as Record<string, unknown>[];
  assert.deepEqual(said(before).map((e) => [e.actor_id, e.by, e.kind, e.action, e.field, e.before, e.after]), [
    [ids['팀원'], 'person', 'card', 'done', 'column', '할 일', '완료'],
    [ids['팀원'], 'person', 'card', 'changed', 'title', '문', '방문'],
    [ids['팀원'], 'person', 'card', 'changed', 'priority', 'medium', 'urgent'],
    [ids['팀원'], 'person', 'comment', 'made', null, null, '열었습니다'],
  ]);
  assert.equal(worldNow(x), before + 4, 'each change a number of the world');
  // Not by a request: the server's, or the AI's, as it says.
  const now = worldNow(x);
  db.prepare('UPDATE cards SET title = ? WHERE id = ?').run('대문', card);
  acting.run({ userId: null, by: 'ai' }, () => db.prepare('UPDATE cards SET due_date = ? WHERE id = ?').run('2027-01-05', card));
  const label = db.prepare("INSERT INTO labels (board_id, name, color) VALUES (?, '보안', 'red') RETURNING id").get(open) as { id: number };
  db.prepare('INSERT INTO card_labels (card_id, label_id, by_ai, position) VALUES (?, ?, 1, 0)').run(card, label.id);
  assert.deepEqual(said(now).map((e) => [e.actor_id, e.by, e.kind, e.field ?? e.after]), [[null, 'system', 'card', 'title'], [null, 'ai', 'card', 'due'], [null, 'ai', 'label', '보안']]);
  // Not the manual's board, which the server writes anew.
  app.manual.start();
  for (let i = 0; i < 100 && !(db.prepare('SELECT COUNT(*) AS n FROM manual_pages').get() as { n: number }).n; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM world_events e JOIN boards b ON b.id = e.board_id WHERE b.manual IS NOT NULL').get() as { n: number }).n, 0);
  // Seen by the rights of now: not of a board that the member is not in.
  const shut = (await call('POST', '/boards', { name: '인사', isPublic: false })).data.id;
  const [hidden] = (await call('GET', `/boards/${shut}`)).data.columns;
  await call('POST', `/boards/${shut}/cards`, { columnId: hidden.id, title: '연봉' });
  const all = (who: number) => changesSeen(x, who, '2000-01-01', '2100-01-01').map((e) => e.card_title);
  assert.ok(all(ids['관리자']).includes('연봉'));
  assert.ok(!all(ids['팀원']).includes('연봉'), 'not of a board one does not see');
  assert.ok(all(ids['팀원']).includes('대문'));
});

test('another program opening the file writes without 오메가, and without an error', () => {
  const path = join(mkdtempSync(join(temp, 'omega-')), 'mira.db');
  const db = openDb(path);
  db.exec("INSERT INTO users (email, name, password_hash, role, created_at) VALUES ('a@example.com', '가', '', 'super', '2026-01-01')");
  db.close();
  const other = new DatabaseSync(path);
  other.exec("UPDATE users SET name = '나'");
  assert.equal((other.prepare('SELECT COUNT(*) AS n FROM world_events').get() as { n: number }).n, 0);
  other.close();
});

test('the world of what was done lately says who did what and when, on the boards one sees, of the days asked or the last week', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const ids = Object.fromEntries((db.prepare('SELECT id, name FROM users').all() as { id: number; name: string }[]).map((u) => [u.name, u.id]));
  const x = { all: (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as never[], get: (sql: string, ...args: unknown[]) => db.prepare(sql).get(...(args as never[])) as never };
  const me = { id: ids['팀원'], name: '팀원' } as User;
  const open = (await call('POST', '/boards', { name: '웹', isPublic: true })).data.id;
  const shut = (await call('POST', '/boards', { name: '인사', isPublic: false })).data.id;
  const [todo, doing, done] = (await call('GET', `/boards/${open}`)).data.columns;
  const card = async (board: number, columnId: number, title: string) => (await call('POST', `/boards/${board}/cards`, { columnId, title, assigneeId: ids['팀원'] })).data.id as number;
  const pay = await card(open, todo.id, '결제 오류');
  await mate('POST', `/cards/${pay}/comments`, { body: '재현했습니다.' });
  await call('POST', `/cards/${pay}/comments`, { body: '고마워요.' });
  await card(open, done.id, '배포');
  // Moved and changed after it was made: by whom, as 오메가 wrote it down.
  const door = await card(open, todo.id, '문 닫기');
  await new Promise((done) => setTimeout(done, 5_100));
  await mate('POST', `/cards/${door}/move`, { columnId: doing.id });
  await mate('POST', `/cards/${door}/move`, { columnId: done.id });
  await mate('PATCH', `/cards/${door}`, { dueDate: '2027-01-05' });
  await call('DELETE', `/cards/${await card(open, todo.id, '임시 메모')}`);
  const [hidden] = (await call('GET', `/boards/${shut}`)).data.columns;
  await call('POST', `/cards/${await card(shut, hidden.id, '연봉 조정')}/comments`, { body: '비밀' });
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  await card(open, todo.id, '옛 카드');
  db.prepare("UPDATE cards SET created_at = ?, updated_at = ? WHERE title = '옛 카드'").run(old, old);

  const told = activityFacts(x, me, '최근에 무슨 일 있었어?');
  assert.match(told, /^# 활동 \(서버가 확인한 기록\)\n기간: 최근 7일, /);
  assert.match(told, /· 관리자님 댓글 · #1 결제 오류 \(웹 보드\) · "고마워요\."/);
  assert.match(told, /· 팀원님\(묻는 사람\) 댓글 · #1 결제 오류/);
  assert.match(told, /· 완료됨 \(옮긴 사람 기록 없음\) · #2 배포 \(웹 보드\)/);
  assert.match(told, /· 관리자님 카드를 지움 · #4 임시 메모 \(웹 보드\)/);
  assert.match(told, /## 댓글이 달린 카드 \(1개, 댓글 많은 순\)\n- #1 결제 오류 \(웹 보드\) · 댓글 2개 · (관리자님, 팀원님\(묻는 사람\)|팀원님\(묻는 사람\), 관리자님) · /);
  assert.match(told, /## 사람별 \(2명\)\n- 관리자님: [^\n]*카드를 만듦 3/);
  assert.match(told, /- 팀원님\(묻는 사람\): 마감을 바꿈 1, 완료로 옮김 1, 다른 열로 옮김 1, 댓글 1\n/);
  assert.doesNotMatch(told, /연봉|인사 보드|비밀/, 'not of a board one does not see');
  assert.doesNotMatch(told, /옛 카드/, 'made before the last week');
  assert.match(told, /· 팀원님\(묻는 사람\) 다른 열로 옮김 · #3 문 닫기 \(웹 보드\) · '할 일'에서 '진행 중'\(으\)로/);
  assert.match(told, /· 팀원님\(묻는 사람\) 완료로 옮김 · #3 문 닫기 \(웹 보드\) · '진행 중'에서 '완료'\(으\)로/);
  assert.match(told, /· 팀원님\(묻는 사람\) 마감을 바꿈 · #3 문 닫기 \(웹 보드\) · 없음에서 2027년 1월 5일 \(화\)\(으\)로/);
  assert.doesNotMatch(told, /완료됨 \(옮긴 사람 기록 없음\) · #4/, 'not told as done without who, as it is known');
  assert.doesNotMatch(told, /관리자님 담당자를 바꿈|보드 멤버를 바꿈/, 'what came with making a card or a board');
  assert.match(told, /## 알 수 없는 것\n- [^\n]+ 전에 누가 카드를 다른 열로 옮기거나/);
  assert.match(activityFacts(x, me, '내가 오늘 한 일은?'), /기간: 질문의 '오늘', [^\n]+\n묻는 사람이[^\n]+\n## 팀원님\(묻는 사람\)이 한 일 \(4개\)\n(?:[^\n]+\n){3}[^\n]+댓글 · #1 결제 오류[^\n]+\n## 팀원님\(묻는 사람\)이 맡은 카드에 다른 사람이 한 일과 완료 \(5개\)/);
  // Nothing in the last week: the last month is looked at, and that is said.
  db.prepare('UPDATE cards SET created_at = ?, updated_at = ?, done_date = ?').run(old, old, old.slice(0, 10));
  db.prepare('UPDATE comments SET created_at = ?').run(old);
  db.prepare('UPDATE card_trash SET deleted_at = ?').run(old);
  db.prepare('UPDATE world_events SET at = ?').run(old);
  const wider = activityFacts(x, me, '최근 활동 알려줘');
  assert.match(wider, /기간: 최근 30일, [^\n]+\n최근 7일에는 기록이 없어 최근 30일을 보았습니다\./);
  assert.match(wider, /옛 카드/);
  assert.match(activityFacts(x, me, '어제 무슨 일 있었어?'), /## 일어난 일 \(최근 것부터\) \(0개\)\n- 없음/, 'a day named is kept to');
});

test('private calendar feeds refresh, retain the last good snapshot and disconnect', async (t) => {
  const { app, client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const other = await joiner(client, call)(member);
  const date = '/calendar?from=2026-12-01&to=2027-01-01';
  let title = '회의';
  let offline = false;
  const url = 'https://calendar.google.com/calendar/ical/example%40gmail.com/private-testkey/basic.ics';
  const login = { username: 'sample', password: 'app-password' };
  let displayName = '업무';
  let rejectBatch = true;
  let rejectAppleBatch = true;
  const dav = (href: string, props: string) => new Response(
    `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`,
    { status: 207 });
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    if (offline) return new Response(null, { status: 503 });
    const event = title ? `BEGIN:VEVENT\r\nUID:abc\r\nDTSTART;VALUE=DATE:20261216\r\nSUMMARY:${title}\r\nEND:VEVENT\r\n` : '';
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${event}END:VCALENDAR\r\n`;
    if (String(input) === url) return new Response(ics);
    const path = new URL(input);
    const apple = path.hostname === 'caldav.icloud.com' || path.hostname === 'p42-caldav.icloud.com';
    if (!apple) assert.equal(path.origin, 'https://caldav.calendar.naver.com');
    if (apple && path.pathname === '/me/') return dav('/me/', '<c:calendar-home-set><d:href>https://p42-caldav.icloud.com/home/</d:href></c:calendar-home-set>');
    if (apple && path.pathname.startsWith('/home/')) assert.equal(path.hostname, 'p42-caldav.icloud.com');
    if (path.pathname === '/.well-known/caldav') return new Response(null, { status: 301, headers: { location: '/' } });
    if (path.pathname === '/') return dav('/', '<d:current-user-principal><d:href>/me/</d:href></d:current-user-principal>');
    if (path.pathname === '/me/') return dav('/me/', '<c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>');
    if (path.pathname === '/home/') return dav('/home/work/', `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${displayName}</d:displayname>`);
    if (init.method === 'PROPFIND') return dav('/home/work/a.ics', '<d:getetag>v1</d:getetag>');
    assert.equal(init.method, 'REPORT');
    if (String(init.body).includes('calendar-query')) return new Response(null, { status: 405 });
    if (apple) {
      assert.match(String(init.body), /calendar-multiget/);
      assert.match(String(init.body), /work\/a\.ics/);
      if (rejectAppleBatch) return new Response(null, { status: 403 });
    }
    if (!apple) {
      assert.match(String(init.body), /calendar-multiget/);
      assert.match(String(init.body), /work\/a\.ics/);
      if (rejectBatch) return new Response(null, { status: 503 });
    }
    return dav('/home/work/a.ics', `<c:calendar-data>${ics}</c:calendar-data>`);
  });
  const list = await call('POST', '/calendar/sync/naver/list', login);
  assert.equal(list.status, 200);
  assert.equal(list.data[0].name, '업무');
  displayName = '<![CDATA[업무 & 회의]]>';
  assert.equal((await call('POST', '/calendar/sync/naver/list', login)).data[0].name, '업무 & 회의');
  displayName = '';
  assert.equal((await call('POST', '/calendar/sync/naver/list', login)).data[0].name, '네이버 캘린더 1');
  const failed = await call('PUT', '/calendar/sync', { ...login, source: 'naver', calendar: list.data[0].id });
  assert.match(failed.data.error, /선택한 캘린더에서 일정/);
  assert.equal((await call('GET', date)).data.sync.length, 0);
  rejectBatch = false;
  assert.equal((await call('PUT', '/calendar/sync', { ...login, source: 'naver', calendar: list.data[0].id })).status, 200);
  assert.equal((await call('PUT', '/calendar/sync', { source: 'google', url })).status, 200);
  const apple = { username: 'sample@icloud.com', password: 'abcd-efgh-ijkl-mnop' };
  displayName = '<![CDATA[가족]]>';
  const found = await call('POST', '/calendar/sync/icloud/list', apple);
  assert.equal(found.status, 200);
  assert.equal(found.data[0].name, '가족');
  const appleFailed = await call('PUT', '/calendar/sync', { ...apple, source: 'icloud', calendar: found.data[0].id });
  assert.match(appleFailed.data.error, /HTTP 403/);
  assert.equal((await call('GET', date)).data.sync.some((item: { source: string }) => item.source === 'icloud'), false);
  rejectAppleBatch = false;
  assert.equal((await call('PUT', '/calendar/sync', { ...apple, source: 'icloud', calendar: found.data[0].id })).status, 200);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM calendar_sync').all()), /app-password|testkey|abcd-efgh/);
  assert.equal((await other.call('GET', date)).data.sync.length, 0);
  assert.deepEqual((await call('GET', date)).data.items.map((item: { source: string }) => item.source).sort(), ['google', 'icloud', 'naver']);
  title = '새 일정';
  db.exec('UPDATE calendar_sync SET checked=0');
  assert.equal((await call('GET', '/calendar/sync-settings')).data.minutes, 15);
  assert.equal((await other.call('PATCH', '/calendar/sync-settings', { minutes: 5 })).status, 403);
  assert.equal((await call('PATCH', '/calendar/sync-settings', { minutes: 2 })).status, 400);
  assert.equal((await call('PATCH', '/calendar/sync-settings', { minutes: 0 })).status, 200);
  await app.syncCalendars();
  assert.ok((await call('GET', date)).data.items.every((item: { title: string }) => item.title === '회의'));
  assert.equal((await call('PATCH', '/calendar/sync-settings', { minutes: 60 })).status, 200);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='calendarSyncMinutes'").get()?.value, '60');
  db.exec('UPDATE calendar_sync SET checked=' + (Date.now() - 30 * 60_000));
  await app.syncCalendars();
  assert.ok((await call('GET', date)).data.items.every((item: { title: string }) => item.title === '회의'));
  assert.equal((await call('PATCH', '/calendar/sync-settings', { minutes: 15 })).status, 200);
  await app.syncCalendars();
  assert.deepEqual((await call('GET', date)).data.items.map((item: { title: string }) => item.title), [title, title, title]);
  assert.equal((await call('POST', '/calendar/sync/icloud')).status, 200);
  await call('DELETE', '/calendar/sync/icloud');
  offline = true;
  assert.equal((await call('POST', '/calendar/sync/google')).status, 502);
  assert.equal((await call('GET', date)).data.items.length, 2);
  offline = false;
  title = '';
  assert.equal((await call('POST', '/calendar/sync/google')).status, 200);
  assert.equal((await call('GET', date)).data.items.length, 1);
  await call('DELETE', '/calendar/sync/naver');
  assert.equal((await call('GET', date)).data.items.length, 0);
  // A service the 슈퍼관리자 turns off takes no new connections, and those made go on.
  assert.equal((await other.call('PUT', '/features', { googleCalendar: false })).status, 403);
  assert.deepEqual((await call('PUT', '/features', { googleCalendar: false, icloudCalendar: false })).data,
    { workReport: false, koreanHolidays: true, naverCalendar: true, googleCalendar: false, icloudCalendar: false });
  assert.equal((await call('POST', '/calendar/sync/google')).status, 200, 'the Google calendar connected before still syncs');
  await call('DELETE', '/calendar/sync/google');
  const refused = await call('PUT', '/calendar/sync', { source: 'google', url });
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /관리 › 기능/);
  assert.equal((await call('POST', '/calendar/sync/icloud/list', apple)).status, 403);
  assert.equal((await call('POST', '/calendar/sync/naver/list', login)).status, 200);
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'feature' && e.detail === 'googleCalendar off'));
  await call('PUT', '/features', { googleCalendar: true });
  assert.equal((await call('PUT', '/calendar/sync', { source: 'google', url })).status, 200);
});


/** Who joins by a link that `by` makes, and what the link showed them. */
const joiner = (client: () => (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any; location?: string | null }>, call: ReturnType<typeof client>) =>
  async (who: typeof member, body?: object, by = call) => {
    const other = client();
    const { token } = (await by('POST', '/invites', body)).data;
    const shown = (await other('GET', `/invites/${token}`)).data;
    assert.equal((await other('POST', `/invites/${token}`, who)).status, 200);
    return { call: other, id: (await other('GET', '/me')).data.user.id as number, shown };
  };

test('a public board is worked on by the whole team, a private one by whom its owners put in, and only admins make boards', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const superId = (await call('GET', '/me')).data.user.id as number;
  const boss = await join({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const mate = await join(member, undefined, boss.call);
  const other = await join({ name: '다른 팀원', email: 'o@example.com', password: 'password-4' }, undefined, boss.call);

  // 일반멤버 have their own board, and make no others.
  assert.equal((await mate.call('POST', '/boards', { name: '내 것', isPublic: true })).status, 403);
  const boardId = (await boss.call('POST', '/boards', { name: '제품', isPublic: true })).data.id as number;
  const detail = async (who = boss.call) => (await who('GET', `/boards/${boardId}`)).data as BoardDetail;
  const { columns } = await detail();
  assert.equal((await detail()).board.isPublic, true, 'public unless said');
  assert.deepEqual((await detail()).members.people, [{ userId: boss.id, role: 'owner' }]);
  assert.deepEqual((await detail()).members.userIds!.toSorted(), [superId, boss.id, mate.id, other.id].toSorted(), 'the whole team may be given its cards');
  const card = (await mate.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '버튼 모양', assigneeId: other.id })).data;
  assert.equal((await detail()).cards.find((c) => c.id === card.id)!.assigneeId, other.id);

  // Private: only its owners make it so; who has its cards is kept in, the others are out.
  assert.equal((await mate.call('PUT', `/boards/${boardId}/public`, { isPublic: false })).status, 403);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/public`, { isPublic: false })).status, 200);
  assert.deepEqual((await detail()).members.people.map((p) => p.userId).toSorted(), [boss.id, other.id].toSorted());
  const listed = async (who: typeof call) => ((await who('GET', '/boards')).data as BoardItem[]).some((b) => b.id === boardId);
  assert.deepEqual([await listed(boss.call), await listed(other.call), await listed(mate.call), await listed(call)], [true, true, false, true]);
  for (const path of [`/boards/${boardId}`, `/cards/${card.id}`, `/boards/${boardId}/guide`]) assert.equal((await mate.call('GET', path)).status, 404, path);
  assert.deepEqual([(await boss.call('GET', '/search?q=버튼')).data.length, (await mate.call('GET', '/search?q=버튼')).data.length], [1, 0], 'nor found');
  assert.equal((await other.call('PATCH', `/cards/${card.id}`, { assigneeId: mate.id })).status, 400, 'cards go only to who works on it');

  // By name: works on it, but does not run it.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' })).status, 200);
  assert.deepEqual([(await detail()).isOwner, (await detail(mate.call)).isOwner], [true, false]);
  for (const [method, path, body] of [['PATCH', `/boards/${boardId}`, { name: 'x' }], ['POST', `/boards/${boardId}/columns`, { name: 'x' }], ['PATCH', `/columns/${columns[0].id}`, { name: 'x' }], ['PATCH', `/boards/${boardId}/guide`, { text: null }], ['DELETE', `/boards/${boardId}`, undefined]] as const) {
    assert.equal((await mate.call(method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.equal((await boss.call('PATCH', `/boards/${boardId}`, { name: '제품 2' })).status, 200, 'the owner does');

  // Out again, and what was theirs is no one's; nor are they told of it any more.
  assert.equal((await other.call('PATCH', `/cards/${card.id}`, { assigneeId: mate.id })).status, 200);
  const told = async () => ((await mate.call('GET', '/notices')).data as Notice[]).filter((n) => n.cardId === card.id).length;
  assert.ok((await told()) > 0, 'given to them');
  assert.equal((await boss.call('DELETE', `/boards/${boardId}/members/users/${mate.id}`)).status, 200);
  assert.equal((await detail()).cards.find((c) => c.id === card.id)!.assigneeId, null);
  assert.equal(await told(), 0);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/public`, { isPublic: true })).status, 200);
  assert.equal((await mate.call('GET', `/boards/${boardId}`)).status, 200, 'public again: the whole team');

  // Owners, of whom there is always one.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'owner' })).status, 200);
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'member' })).status, 200);
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' })).status, 400, 'the last owner');
  assert.equal((await mate.call('DELETE', `/boards/${boardId}/members/users/${mate.id}`)).status, 400);
  assert.equal((await call('PATCH', `/boards/${boardId}`, { name: '제품' })).status, 200, 'a 슈퍼관리자 runs every team board, owner or not');
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'owner' })).status, 403, 'a 서브관리자 changes the people only of boards they own');
  assert.equal((await call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'owner' })).status, 200, 'the 슈퍼관리자 can always put an owner back');

  // Someone from outside, into this board only, by an owner who brings people in; an 일반멤버 who owns it does not.
  assert.equal((await mate.call('POST', '/invites', { boardId })).status, 403);
  assert.equal((await mate.call('POST', '/invites', {})).status, 403, 'nor into the team');
  const guest = await join({ name: '외주', email: 'g@example.com', password: 'password-5' }, { boardId }, boss.call);
  assert.deepEqual(guest.shown, { kind: 'join', to: '제품', isBoard: true });
  const sales = (await boss.call('POST', '/boards', { name: '영업', isPublic: true })).data.id as number;
  assert.deepEqual(((await guest.call('GET', '/boards')).data as BoardItem[]).filter((b) => !b.isPersonal).map((b) => b.id), [boardId], 'not the other public boards');
  assert.equal((await guest.call('GET', '/me')).data.user.isGuest, true);

  // Taken to a board where its assignee does not work, it is nobody's there.
  assert.equal((await mate.call('PATCH', `/cards/${card.id}`, { assigneeId: guest.id })).status, 200);
  assert.equal((await mate.call('POST', `/cards/${card.id}/board`, { boardId: sales })).status, 200);
  assert.equal(((await boss.call('GET', `/boards/${sales}`)).data as BoardDetail).cards[0].assigneeId, null);
  const secret = (await boss.call('POST', '/boards', { name: '비밀', isPublic: false })).data.id as number;
  assert.equal((await mate.call('POST', `/cards/${card.id}/board`, { boardId: secret })).status, 404, 'nor may it be taken where one does not work');
});

test('a group put in a private board brings in all its people, and whoever joins it later; taken out, their cards are let go', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const boss = await join({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const lead = await join({ name: '다른 팀장', email: 'lead@example.com', password: 'password-6' }, { role: 'admin' });
  const mate = await join(member, undefined, boss.call);
  const other = await join({ name: '다른 팀원', email: 'o@example.com', password: 'password-4' }, undefined, lead.call);
  const boardId = (await boss.call('POST', '/boards', { name: '퍼블리싱', isPublic: false })).data.id as number;
  const detail = async (who = boss.call) => (await who('GET', `/boards/${boardId}`)).data as BoardDetail;
  const sees = async (who: typeof call) => (await who('GET', `/boards/${boardId}`)).status === 200;

  // Only 서브관리자 and 슈퍼관리자 make groups; who made one, and the 슈퍼관리자, change it.
  assert.equal((await mate.call('POST', '/groups', { name: '퍼블리싱팀' })).status, 403);
  const groupId = (await lead.call('POST', '/groups', { name: '퍼블리싱팀' })).data.id as number;
  assert.equal((await boss.call('POST', '/groups', { name: '퍼블리싱팀' })).status, 409, 'names are not shared');
  assert.equal((await boss.call('PUT', `/groups/${groupId}/users/${mate.id}`)).status, 403, 'another 서브관리자 does not change it');
  assert.equal((await lead.call('PUT', `/groups/${groupId}/users/${mate.id}`)).status, 200, 'anyone on the team, not only whom they brought in');
  assert.equal((await call('PUT', `/groups/${groupId}/users/${other.id}`)).status, 200, 'the 슈퍼관리자 does');
  const groups = (await mate.call('GET', '/groups')).data as Group[];
  assert.deepEqual(groups.map((g) => [g.name, g.memberIds.toSorted(), g.mayEdit]), [['퍼블리싱팀', [mate.id, other.id].toSorted(), false]]);

  // In the board: all its people work on it, and may be given its cards, but none of them runs it.
  assert.deepEqual([await sees(mate.call), await sees(other.call)], [false, false]);
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/groups/${groupId}`)).status, 403, 'only its owners');
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`)).status, 200, 'a board owner puts in a group someone else made');
  assert.deepEqual([await sees(mate.call), await sees(other.call)], [true, true]);
  assert.deepEqual((await detail()).members.groups, [{ groupId, name: '퍼블리싱팀', role: 'member', memberIds: [mate.id, other.id].toSorted() }]);
  assert.deepEqual((await detail()).members.people, [{ userId: boss.id, role: 'owner' }], 'not by name');
  assert.equal((await detail(mate.call)).isOwner, false);
  assert.ok(((await mate.call('GET', '/boards')).data as BoardItem[]).find((b) => b.id === boardId)!.groups.some((g) => g.groupId === groupId));
  const { columns } = await detail();
  const card = (await boss.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '메인 화면', assigneeId: other.id })).data;
  assert.equal((await detail()).cards.find((c) => c.id === card.id)!.assigneeId, other.id);

  // Who joins the group later works on it at once; who leaves it lets go of its cards.
  const late = await join({ name: '새 팀원', email: 'late@example.com', password: 'password-7' }, undefined, lead.call);
  assert.equal(await sees(late.call), false);
  assert.equal((await lead.call('PUT', `/groups/${groupId}/users/${late.id}`)).status, 200);
  assert.equal(await sees(late.call), true);
  assert.equal((await lead.call('DELETE', `/groups/${groupId}/users/${other.id}`)).status, 200);
  assert.equal(await sees(other.call), false);
  assert.equal((await detail()).cards.find((c) => c.id === card.id)!.assigneeId, null);

  // By name and by a group: taking the group out leaves them in.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' })).status, 200);
  assert.equal((await boss.call('DELETE', `/boards/${boardId}/members/groups/${groupId}`)).status, 200);
  assert.deepEqual([await sees(mate.call), await sees(late.call)], [true, false]);

  // A guest from outside is in no group, nor brought anywhere by one.
  const guest = await join({ name: '외주', email: 'g@example.com', password: 'password-5' }, { boardId }, boss.call);
  assert.equal((await lead.call('PUT', `/groups/${groupId}/users/${guest.id}`)).status, 400);
  assert.deepEqual((await guest.call('GET', '/groups')).data, []);

  // Deleted, it takes its people out of every board it was in.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`)).status, 200);
  assert.equal(await sees(late.call), true);
  assert.equal((await boss.call('DELETE', `/groups/${groupId}`)).status, 403);
  assert.equal((await lead.call('DELETE', `/groups/${groupId}`)).status, 200);
  assert.equal(await sees(late.call), false);
  assert.deepEqual((await detail()).members.groups, []);
});

test('a group that owns a board lets all its people run it, and the board keeps one who does', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const boss = await join({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const mate = await join(member, undefined, boss.call);
  const other = await join({ name: '다른 팀원', email: 'o@example.com', password: 'password-4' }, undefined, boss.call);
  const late = await join({ name: '새 팀원', email: 'late@example.com', password: 'password-7' }, undefined, boss.call);
  const boardId = (await boss.call('POST', '/boards', { name: '기술 문서', isPublic: false, kind: 'docs' })).data.id as number;
  const detail = async (who = boss.call) => (await who('GET', `/boards/${boardId}`)).data as BoardDetail;
  const groupId = (await boss.call('POST', '/groups', { name: '퍼블리싱팀' })).data.id as number;
  await boss.call('PUT', `/groups/${groupId}/users/${mate.id}`);
  await boss.call('PUT', `/groups/${groupId}/users/${other.id}`);
  const columnId = (await detail()).columns[0].id;
  const page = (await other.call('POST', `/boards/${boardId}/cards`, { columnId, title: '설치 안내' })).status;
  assert.equal(page, 404, 'not in it yet');

  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'owner' })).status, 200);
  assert.deepEqual((await detail()).members.groups.map((g) => g.role), ['owner']);
  assert.equal((await detail(mate.call)).isOwner, true, 'its people run it');
  assert.deepEqual(((await mate.call('GET', '/boards')).data as BoardItem[]).find((b) => b.id === boardId)!.groups, [{ groupId, role: 'owner' }]);
  // They put people in, and delete pages that others wrote.
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/users/${late.id}`, { role: 'member' })).status, 200);
  const pageId = (await other.call('POST', `/boards/${boardId}/cards`, { columnId, title: '설치 안내' })).data.id as number;
  assert.equal((await late.call('DELETE', `/cards/${pageId}`)).status, 403, 'a member deletes only their own pages');
  assert.equal((await mate.call('DELETE', `/cards/${pageId}`)).status, 200);

  // The owner by name steps down, as the group runs it; the group then goes on being its owner.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'member' })).status, 200);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'member' })).status, 403, 'no longer runs it');
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'member' })).status, 400, 'the last one that runs it');
  assert.equal((await mate.call('DELETE', `/boards/${boardId}/members/groups/${groupId}`)).status, 400);
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'owner' })).status, 200);
  assert.equal((await mate.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'member' })).status, 200);
  assert.equal((await detail(mate.call)).isOwner, false);
});

test('who is put in a board as 보기 전용 sees it and comments, but makes and changes nothing there, and is given none of its cards', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const boss = await join({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const look = await join(member, undefined, boss.call);
  const mate = await join({ name: '다른 팀원', email: 'o@example.com', password: 'password-4' }, undefined, boss.call);
  const boardId = (await boss.call('POST', '/boards', { name: '퍼블리싱', isPublic: false })).data.id as number;
  const detail = async (who = boss.call) => (await who('GET', `/boards/${boardId}`)).data as BoardDetail;
  const { columns } = await detail();
  const card = (await boss.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '메인 화면', assigneeId: look.id })).status;
  assert.equal(card, 400, 'not on the board yet');
  const cardId = (await boss.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '메인 화면' })).data.id as number;

  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'viewer' })).status, 200);
  const seen = await detail(look.call);
  assert.equal(seen.canWork, false);
  assert.equal((await detail()).canWork, true);
  assert.deepEqual((await detail()).members.people.find((p) => p.userId === look.id)?.role, 'viewer');
  assert.ok(!(await detail()).members.userIds!.includes(look.id), 'not among whom cards are given to');
  assert.equal((await look.call('GET', `/cards/${cardId}`)).status, 200);
  assert.equal((await look.call('POST', `/cards/${cardId}/comments`, { body: '확인했습니다' })).status, 201, 'comments');
  assert.equal((await look.call('PATCH', `/cards/${cardId}`, { title: '바꿈' })).status, 403);
  assert.equal((await look.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '새 카드' })).status, 403);
  assert.equal((await look.call('POST', `/boards/${boardId}/labels`, { name: '버그', color: 'red' })).status, 403);
  assert.equal((await boss.call('PATCH', `/cards/${cardId}`, { assigneeId: look.id })).status, 400, 'not given its cards');
  const own = ((await look.call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!;
  const ownColumn = (await look.call('GET', `/boards/${own.id}`)).data.columns[0].id;
  const mine = (await look.call('POST', `/boards/${own.id}/cards`, { columnId: ownColumn, title: '내 일' })).data.id as number;
  assert.equal((await look.call('POST', `/cards/${mine}/board`, { boardId })).status, 403, 'nor moves a card into it');

  // Made a member, the card given to them is kept; made 보기 전용 again, it is let go.
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'member' })).status, 200);
  assert.equal((await boss.call('PATCH', `/cards/${cardId}`, { assigneeId: look.id })).status, 200);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'viewer' })).status, 200);
  assert.equal((await detail()).cards.find((c) => c.id === cardId)!.assigneeId, null);

  // A group put in as 보기 전용 lets its people look; who also works on it by name, or by another group, works on it.
  const groupId = (await boss.call('POST', '/groups', { name: '검수' })).data.id as number;
  await boss.call('PUT', `/groups/${groupId}/users/${mate.id}`);
  await boss.call('PUT', `/groups/${groupId}/users/${look.id}`);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'viewer' })).status, 200);
  assert.equal((await detail(mate.call)).canWork, false);
  assert.deepEqual((await detail()).members.groups.map((g) => g.role), ['viewer']);
  assert.equal((await mate.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '새 카드' })).status, 403);
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'member' })).status, 200);
  assert.equal((await detail(mate.call)).canWork, true, 'work wins');
  assert.equal((await boss.call('PUT', `/boards/${boardId}/members/groups/${groupId}`, { role: 'member' })).status, 200);
  assert.equal((await detail(look.call)).canWork, true, 'the group made a member');
  assert.ok((await detail()).members.userIds!.includes(look.id));
});

test('subadministrators cannot change sharing of another creator private board even as co-owner', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const creator = await join({ name: '생성 팀장', email: 'creator@example.com', password: 'password-3' }, { role: 'admin' });
  const other = await join({ name: '다른 팀장', email: 'coowner@example.com', password: 'password-4' }, { role: 'admin' });
  const mate = await join(member);
  const id = (await creator.call('POST', '/boards', { name: '정보화기본', isPublic: false })).data.id;
  const path = `/boards/${id}`;
  assert.equal((await other.call('PUT', `${path}/members/users/${other.id}`, { role: 'owner' })).status, 403, 'role alone grants no ownership');
  assert.equal((await creator.call('PUT', `${path}/members/users/${other.id}`, { role: 'owner' })).status, 200);
  assert.equal(((await other.call('GET', path)).data as BoardDetail).isOwner, true, 'co-owners still edit board content');
  assert.equal((await other.call('PATCH', path, { name: '정보화기본 수정' })).status, 200);
  assert.equal((await other.call('POST', '/invites', { boardId: id })).status, 403, 'cannot bypass through guest invitations');
  await creator.call('POST', '/invites', { boardId: id });
  const [invite] = (await creator.call('GET', `/invites?boardId=${id}`)).data as { id: string }[];
  assert.equal((await other.call('DELETE', `/invites/${invite.id}`)).status, 403, 'cannot revoke the creator invitation');
  assert.equal((await creator.call('DELETE', `/invites/${invite.id}`)).status, 200);
  const before = ((await creator.call('GET', path)).data as BoardDetail).members;
  for (const [method, route, body] of [
    ['PUT', `${path}/members/users/${mate.id}`, { role: 'owner' }],
    ['PUT', `${path}/members/users/${mate.id}`, { role: 'member' }],
    ['PUT', `${path}/members/users/${creator.id}`, { role: 'member' }],
    ['DELETE', `${path}/members/users/${creator.id}`, undefined],
    ['DELETE', `${path}/members/users/${other.id}`, undefined],
    ['PUT', `${path}/public`, { isPublic: true }],
  ] as const) assert.equal((await other.call(method, route, body)).status, 403, route);
  assert.deepEqual(((await creator.call('GET', path)).data as BoardDetail).members, before);
  assert.equal(((await creator.call('GET', path)).data as BoardDetail).board.isPublic, false);
  assert.equal((await creator.call('PUT', `${path}/members/users/${mate.id}`, { role: 'member' })).status, 200);
  assert.equal((await other.call('DELETE', `${path}/members/users/${mate.id}`)).status, 403);
  assert.equal((await call('PUT', `${path}/members/users/${mate.id}`, { role: 'owner' })).status, 200, 'super admin retains control');
  assert.equal((await call('PUT', `${path}/members/users/${mate.id}`, { role: 'member' })).status, 200);
  const own = (await other.call('POST', '/boards', { name: '내 비공개', isPublic: false })).data.id;
  assert.equal((await other.call('PUT', `/boards/${own}/members/users/${mate.id}`, { role: 'owner' })).status, 200, 'own board remains editable');
  const publicId = (await creator.call('POST', '/boards', { name: '공개', isPublic: true })).data.id;
  await creator.call('PUT', `/boards/${publicId}/members/users/${other.id}`, { role: 'owner' });
  assert.equal((await other.call('PUT', `/boards/${publicId}/members/users/${mate.id}`, { role: 'owner' })).status, 200, 'public board behavior is unchanged');
});

test('who brings someone in looks after them, as in a family tree of 슈퍼관리자, 서브관리자 and 일반멤버', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const superId = (await call('GET', '/me')).data.user.id as number;
  const boss = await join({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const boss2 = await join({ name: '다른 팀장', email: 'boss2@example.com', password: 'password-4' }, { role: 'admin' });
  assert.equal((await boss.call('POST', '/invites', { role: 'admin' })).status, 403, 'a 서브관리자 brings in 일반멤버 only');
  const mate = await join(member, undefined, boss.call);
  const mate2 = await join({ name: '다른 팀원', email: 'm2@example.com', password: 'password-5' }, undefined, boss2.call);
  const users = async () => new Map(((await call('GET', '/users')).data as User[]).map((u) => [u.id, u]));
  const tree = await users();
  assert.deepEqual([tree.get(superId)!.invitedBy, tree.get(boss.id)!.invitedBy, tree.get(mate.id)!.invitedBy, tree.get(mate2.id)!.invitedBy], [null, superId, boss.id, boss2.id]);
  assert.deepEqual([tree.get(boss.id)!.role, tree.get(mate.id)!.role], ['admin', 'member']);

  // A 서브관리자 looks after those they brought in, and no one else.
  assert.equal((await boss.call('POST', `/users/${mate.id}/reset`)).status, 200);
  assert.equal((await boss.call('POST', `/users/${mate2.id}/reset`)).status, 403);
  assert.equal((await boss.call('PATCH', `/users/${boss2.id}`, { active: false })).status, 403);
  assert.equal((await boss.call('PATCH', `/users/${superId}`, { active: false })).status, 403);
  assert.equal((await boss.call('PATCH', `/users/${mate.id}`, { role: 'admin' })).status, 403, 'roles are for 슈퍼관리자');
  assert.equal((await call('POST', `/users/${mate2.id}/reset`)).status, 200, 'a 슈퍼관리자 looks after everyone');

  // Who leaves hands those they brought in up the tree; so does who no longer brings people in.
  assert.equal((await call('PATCH', `/users/${boss.id}`, { active: false })).status, 200);
  assert.equal((await users()).get(mate.id)!.invitedBy, superId);
  assert.equal((await call('PATCH', `/users/${boss2.id}`, { role: 'member' })).status, 200);
  assert.equal((await users()).get(mate2.id)!.invitedBy, superId);

  // A guest from outside, made one of the team by who looks after them.
  assert.equal((await call('PATCH', `/users/${boss2.id}`, { role: 'admin' })).status, 200);
  const boardId = (await boss2.call('POST', '/boards', { name: '외주', isPublic: false })).data.id as number;
  const guest = await join({ name: '외주', email: 'g@example.com', password: 'password-6' }, { boardId }, boss2.call);
  assert.deepEqual([(await users()).get(guest.id)!.isGuest, (await users()).get(guest.id)!.invitedBy, (await users()).get(guest.id)!.role], [true, boss2.id, 'member']);
  const team = (await boss2.call('POST', '/boards', { name: '팀', isPublic: true })).data.id as number;
  assert.equal((await guest.call('GET', `/boards/${team}`)).status, 404);
  assert.equal((await boss2.call('PATCH', `/users/${guest.id}`, { isGuest: false })).status, 200);
  assert.equal((await guest.call('GET', `/boards/${team}`)).status, 200);
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'guest-in' && e.userId === guest.id));
});

test('only super administrators move invitation subtrees and cycles are rejected', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const boss = await join({ name: '이전 팀장', email: 'old@example.com', password: 'password-3' }, { role: 'admin' });
  const next = await join({ name: '새 팀장', email: 'next@example.com', password: 'password-4' }, { role: 'admin' });
  const branch = await join({ name: '하위 관리자', email: 'branch@example.com', password: 'password-5' }, { role: 'admin' });
  const leaf = await join(member, undefined, branch.call);
  const path = `/users/${branch.id}/inviter`;
  assert.equal((await boss.call('PATCH', path, { invitedBy: boss.id })).status, 403);
  assert.equal((await leaf.call('PATCH', path, { invitedBy: boss.id })).status, 403);
  assert.equal((await call('PATCH', path, { invitedBy: boss.id })).status, 200);
  assert.equal((await boss.call('POST', `/users/${leaf.id}/reset`)).status, 200);
  assert.equal((await next.call('POST', `/users/${leaf.id}/reset`)).status, 403);
  const boardId = (await branch.call('POST', '/boards', { name: '기존 공유', isPublic: false })).data.id;
  assert.equal((await call('PATCH', path, { invitedBy: next.id })).status, 200);
  const users = (await call('GET', '/users')).data as User[];
  assert.equal(users.find((u) => u.id === branch.id)!.invitedBy, next.id);
  assert.equal(users.find((u) => u.id === branch.id)!.role, 'admin');
  assert.equal(users.find((u) => u.id === leaf.id)!.invitedBy, branch.id);
  assert.equal((await boss.call('POST', `/users/${leaf.id}/reset`)).status, 403);
  assert.equal((await next.call('POST', `/users/${leaf.id}/reset`)).status, 200);
  assert.equal((await branch.call('GET', `/boards/${boardId}`)).status, 200);
  assert.equal((await call('PATCH', `/users/${next.id}/inviter`, { invitedBy: branch.id })).status, 400, 'cannot move under a descendant');
  assert.equal((await call('PATCH', path, { invitedBy: branch.id })).status, 400);
  assert.equal((await call('PATCH', path, { invitedBy: leaf.id })).status, 400);
  assert.equal((await call('PATCH', path, { invitedBy: 999999 })).status, 400);
  const agent = (await call('POST', '/agents', { name: '관계 제외 AI' })).data.id;
  assert.equal((await call('PATCH', path, { invitedBy: agent })).status, 400);
  assert.equal((await call('PATCH', `/users/${agent}/inviter`, { invitedBy: next.id })).status, 400);
  await call('PATCH', `/users/${boss.id}`, { active: false });
  assert.equal((await call('PATCH', path, { invitedBy: boss.id })).status, 400);
  const audit = (await call('GET', '/audit')).data as AuditEntry[];
  assert.ok(audit.some((e) => e.action === 'invite-parent' && e.userId === branch.id && e.detail === '이전 팀장 → 새 팀장'));
  assert.equal((await call('PATCH', path, { invitedBy: null })).status, 200);
  assert.equal((await next.call('POST', `/users/${leaf.id}/reset`)).status, 403);
  assert.equal((await branch.call('POST', `/users/${leaf.id}/reset`)).status, 200);
});

test('someone brought into one board knows only of the people there', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const mate = (await join(member)).call;
  const boardId = (await call('POST', '/boards', { name: '외주 작업', isPublic: false })).data.id as number;
  const guest = (await join({ name: '외주', email: 'g@example.com', password: 'password-3' }, { boardId })).call;
  const names = async (who: typeof call) => ((await who('GET', '/users')).data as User[]).map((u) => u.name).toSorted();
  assert.deepEqual(await names(guest), ['관리자', '외주'], 'who works on the board, and themselves');
  assert.deepEqual(await names(mate), ['관리자', '팀원'], 'the team, without the guests');
  assert.deepEqual(await names(call), ['관리자', '외주', '팀원'], 'admins know everyone');

  // Who writes on a card the guest sees is known to them.
  const { columns } = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  const card = (await call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '시안' })).data;
  await call('PUT', `/boards/${boardId}/members/users/${(await mate('GET', '/me')).data.user.id}`, { role: 'member' });
  await mate('POST', `/cards/${card.id}/comments`, { body: '확인했습니다' });
  await call('DELETE', `/boards/${boardId}/members/users/${(await mate('GET', '/me')).data.user.id}`);
  assert.deepEqual(await names(guest), ['관리자', '외주', '팀원'], 'their comment is still there');
  assert.deepEqual(await names(mate), ['관리자', '팀원']);
});

test('the boards there were are worked on by everyone, and run by who made them', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db, 35);
  db.exec(`INSERT INTO users (id, name, email, password_hash, created_at) VALUES (1, 'a', 'a@x', 'h', 'now'), (2, 'b', 'b@x', 'h', 'now');
    INSERT INTO boards (id, name, created_by, created_at) VALUES (1, '팀', 2, 'now');
    INSERT INTO boards (id, name, created_by, created_at, personal_of) VALUES (2, '내 작업', 1, 'now', 1);`);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT board_id, user_id, role FROM board_members ORDER BY id').all().map((r) => ({ ...r })), [{ board_id: 1, user_id: 2, role: 'owner' }]);
  assert.deepEqual(db.prepare('SELECT id, is_public FROM boards ORDER BY id').all().map((r) => ({ ...r })), [{ id: 1, is_public: 1 }, { id: 2, is_public: 0 }]);
});

test('organizations give way to the family tree and to public boards', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db, 46);
  db.exec(`INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES
      (1, '대표', 'a@x', 'h', 'super', 'now'), (2, '팀장', 'b@x', 'h', 'admin', 'now'), (3, '팀원', 'c@x', 'h', 'member', 'now'), (4, '외주', 'd@x', 'h', 'member', 'now'), (5, '옛 팀원', 'e@x', 'h', 'member', 'now');
    INSERT INTO org_members (org_id, user_id) VALUES (1, 1), (1, 2), (1, 3), (1, 5);
    INSERT INTO orgs (id, name, created_at) VALUES (2, '디자인', 'now');
    INSERT INTO org_members (org_id, user_id) VALUES (2, 3);
    INSERT INTO audit_log (at, actor_id, action, user_id) VALUES ('now', 2, 'join', 3), ('now', 3, 'join', 4);
    INSERT INTO boards (id, name, created_by, created_at) VALUES (10, '전체 보드', 1, 'now'), (11, '디자인 보드', 2, 'now'), (12, '혼자 보드', 2, 'now');
    INSERT INTO board_members (board_id, user_id, role) VALUES (10, 1, 'owner'), (11, 2, 'owner'), (12, 2, 'owner');
    INSERT INTO board_members (board_id, org_id) VALUES (10, 1), (11, 2);`);
  migrate(db);
  const users = db.prepare('SELECT id, invited_by, guest FROM users ORDER BY id').all().map((r) => [r.id, r.invited_by, r.guest]);
  // Who a 서브관리자 brought in is theirs; whom an 일반멤버 brought in, or whose joining is not written down, the 슈퍼관리자's.
  assert.deepEqual(users, [[1, null, 0], [2, 1, 0], [3, 2, 0], [4, 1, 1], [5, 1, 0]]);
  assert.deepEqual(db.prepare('SELECT id, is_public FROM boards ORDER BY id').all().map((r) => [r.id, r.is_public]), [[10, 1], [11, 0], [12, 0]]);
  assert.deepEqual(db.prepare('SELECT board_id, user_id, role FROM board_members ORDER BY board_id, user_id').all().map((r) => [r.board_id, r.user_id, r.role]), [
    [10, 1, 'owner'], [11, 2, 'owner'], [11, 3, 'member'], [12, 2, 'owner'],
  ]);
});

async function withBoard() {
  const { db, app, client, filesDir } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const board = async () => (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  const [todo, doing] = (await board()).columns;
  const add = async (title: string, columnId = todo.id) =>
    (await call('POST', `/boards/${boardId}/cards`, { columnId, title })).data as { id: number; number: number };
  const titles = async (columnId: number) =>
    (await board()).cards.filter((c) => c.columnId === columnId).map((c) => c.title);
  return { db, app, client, filesDir, call, boardId, board, todo, doing, add, titles };
}

/**
 * Makes the account that set the server up a 관리자, with someone else as the 슈퍼관리자, so that it keeps to the rules of
 * the boards as most do. The other is in the default organization, and so on every board made after.
 */
async function asAdmin(call: ReturnType<ReturnType<typeof setup>['client']>, client: ReturnType<typeof setup>['client']) {
  const other = client();
  await other('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: '슈퍼', email: 'super@example.com', password: 'password-9' });
  await call('PATCH', `/users/${(await other('GET', '/me')).data.user.id}`, { role: 'super' });
  await call('PATCH', `/users/${(await call('GET', '/me')).data.user.id}`, { role: 'admin' });
  return other;
}

/**
 * A provider of OpenID Connect that logs in whom the test says, as `as` gives: the code it sends back, and what the ID
 * token says of who that is.
 */
function provider(over: Partial<Oidc> = {}) {
  const issuer = 'https://id.example.com';
  const codes = new Map<string, { claims: Record<string, unknown>; nonce: string; challenge: string; redirect: string }>();
  const token = (claims: object) => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');
  const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fake: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) return answer({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo` });
    if (url === `${issuer}/token`) {
      assert.equal(new Headers(init?.headers).get('authorization'), `Basic ${Buffer.from('mira:secret').toString('base64')}`);
      const form = new URLSearchParams(String(init?.body));
      const c = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      if (!c || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== c.challenge || form.get('redirect_uri') !== c.redirect) return answer({ error: 'invalid_grant' }, 400);
      return answer({ access_token: 'at', id_token: token({ iss: issuer, aud: 'mira', exp: Date.now() / 1000 + 300, nonce: c.nonce, ...c.claims }) });
    }
    return answer({ error: 'not_found' }, 404);
  };
  const oidc: Oidc = { name: 'Company', issuer, clientId: 'mira', clientSecret: 'secret', redirectUrl: null, trustsEmail: false, fetch: fake, ...over };
  /** Logs in there as `claims` say, from `start`, and comes back: where the server then sends the browser. */
  const as = async (call: ReturnType<ReturnType<typeof setup>['client']>, claims: Record<string, unknown>, start = '/oidc/start') => {
    const started = await call('GET', start);
    assert.equal(started.status, 302);
    const to = new URL(started.location!, 'http://mira.test');
    if (to.origin !== issuer) return to.pathname + to.hash;
    const q = to.searchParams;
    assert.equal(q.get('client_id'), 'mira');
    assert.equal(q.get('code_challenge_method'), 'S256');
    const code = `code-${codes.size}-${Math.random()}`;
    codes.set(code, { claims, nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, redirect: q.get('redirect_uri')! });
    const back = await call('GET', `/oidc/callback?code=${code}&state=${q.get('state')}`);
    assert.equal(back.status, 302);
    return back.location!;
  };
  return { oidc, as, codes, token };
}

test('with OpenID Connect set up, people log in with the accounts of the team elsewhere, and join by a link with them', async () => {
  const { oidc, as } = provider();
  const { client, db } = setup(undefined, undefined, null, oidc);
  const call = client();
  await call('POST', '/setup', admin);
  const me = async (who: typeof call) => (await who('GET', '/me')).data as Me;

  // Without it set up there is no button, and nothing to start.
  const plain = setup();
  assert.equal((await me(plain.client())).sso, undefined);
  assert.equal((await plain.client()('GET', '/oidc/start')).status, 404);

  // Whose address the provider vouches for is them, and stays linked to it, whatever the address is later.
  const browser = client();
  assert.equal((await me(browser)).sso, 'Company');
  assert.equal(await as(browser, { sub: 'boss-1', email: 'ADMIN@example.com', email_verified: true }), '/');
  assert.equal((await me(browser)).user?.email, 'admin@example.com');
  const later = client();
  assert.equal(await as(later, { sub: 'boss-1', email: 'renamed@example.com', email_verified: true }), '/');
  assert.equal((await me(later)).user?.email, 'admin@example.com');
  assert.deepEqual(((await later('GET', '/me/logins')).data as SsoLogin[]).map((l) => l.name), ['Company']);

  // Not an address it does not vouch for, nor one nobody has, nor a login the browser did not start.
  assert.equal(await as(client(), { sub: 'x', email: 'admin@example.com', email_verified: false }), '/#sso-error=email');
  assert.equal(await as(client(), { sub: 'y', email: 'stranger@example.com', email_verified: true }), '/#sso-error=unknown');
  const other = client();
  const started = new URL((await other('GET', '/oidc/start')).location!);
  assert.equal((await client()('GET', `/oidc/callback?code=c&state=${started.searchParams.get('state')}`)).location, '/#sso-error=state');
  assert.equal((await client()('GET', '/oidc/callback?error=access_denied')).location, '/#sso-error=cancel');
  assert.equal((await me(client())).user, null);

  // By a link to join, someone new, with the name the provider says, into the board it is for; the link is used up.
  const boardId = (await call('POST', '/boards', { name: '외주', isPublic: false })).data.id as number;
  const { token } = (await call('POST', '/invites', { boardId })).data;
  const guest = client();
  assert.equal(await as(guest, { sub: 'g-1', email: 'guest@partner.com', email_verified: true, name: '외주 담당' }, `/oidc/start?invite=${token}`), '/');
  const joined = (await me(guest)).user!;
  assert.deepEqual([joined.name, joined.email, joined.isGuest], ['외주 담당', 'guest@partner.com', true]);
  assert.equal((await guest('GET', `/boards/${boardId}`)).status, 200);
  assert.equal(await as(client(), { sub: 'g-2', email: 'next@partner.com', email_verified: true }, `/oidc/start?invite=${token}`), '/#sso-error=invite');
  // Nobody knows the password it was given.
  assert.equal((await client()('POST', '/login', { email: 'guest@partner.com', password: 'password-1' })).status, 401);

  // Who uses a code from an app gives it next, as with a password.
  db.prepare("UPDATE users SET otp_secret = 'JBSWY3DPEHPK3PXP' WHERE email = 'guest@partner.com'").run();
  const twoStep = client();
  const back = await as(twoStep, { sub: 'g-1', email: 'guest@partner.com', email_verified: true });
  assert.match(back, /^\/#sso-otp=/);
  assert.equal((await me(twoStep)).user, null);
  assert.equal((await twoStep('POST', '/login/otp', { ticket: back.split('=')[1], code: '000000' })).status, 401, 'the ticket is for the code step');

  // Deactivated, they do not come in by it; taken away, it links again only by the address.
  const guestId = joined.id;
  assert.equal((await call('PATCH', `/users/${guestId}`, { active: false })).status, 200);
  assert.equal(await as(client(), { sub: 'g-1', email: 'guest@partner.com', email_verified: true }), '/#sso-error=inactive');
  const [link] = (await later('GET', '/me/logins')).data as SsoLogin[];
  assert.equal((await later('DELETE', `/me/logins/${link.id}`)).status, 200);
  assert.equal(await as(client(), { sub: 'boss-1', email: 'renamed@example.com', email_verified: true }), '/#sso-error=unknown');
  const actions = (await call('GET', '/audit')).data.map((e: AuditEntry) => e.action);
  assert.ok(['sso-link', 'sso-unlink', 'join'].every((a) => actions.includes(a)));
});

test('OpenID Connect takes the provider at its word only for what its ID token says to this server, and for addresses it vouches for', async () => {
  // A provider that leaves email_verified out, as Entra does, vouches only when the server is told to trust it.
  const loose = provider();
  const strict = setup(undefined, undefined, null, loose.oidc);
  await strict.client()('POST', '/setup', admin);
  assert.equal(await loose.as(strict.client(), { sub: 'a', email: 'admin@example.com' }), '/#sso-error=email');
  const trusting = provider({ trustsEmail: true });
  const trusted = setup(undefined, undefined, null, trusting.oidc);
  await trusted.client()('POST', '/setup', admin);
  assert.equal(await trusting.as(trusted.client(), { sub: 'a', email: 'admin@example.com' }), '/');

  // An ID token for another app, or from another issuer, or run out, is not taken.
  for (const claims of [{ aud: 'other' }, { iss: 'https://evil.example.com' }, { exp: Date.now() / 1000 - 3600 }]) {
    assert.equal(await trusting.as(trusted.client(), { sub: 'b', email: 'admin@example.com', email_verified: true, ...claims }), '/#sso-error=provider');
  }
  // A provider that cannot be reached is said so, and nothing else breaks.
  const down = provider({ fetch: async () => { throw new Error('down'); } });
  const off = setup(undefined, undefined, null, down.oidc);
  assert.equal((await off.client()('GET', '/oidc/start')).location, '/#sso-error=provider');
});

/** Another program, with no cookie and none of the page's headers: only the token. */
const program = (app: ReturnType<typeof setup>['app'], token: string) => async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
};

test('API tokens let other programs do the work of their owner, only read if so made, and never the account or the team', async () => {
  const { client, app, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '연동', isPublic: true })).data.id as number;
  const columnId = (await call('GET', `/boards/${boardId}`)).data.columns[0].id as number;

  const made = await call('POST', '/me/tokens', { name: 'CI', canWrite: false, days: 30 });
  assert.equal(made.status, 201);
  assert.match(made.data.token, /^mira_/);
  const reader = program(app, made.data.token);
  assert.equal((await reader('GET', `/boards/${boardId}`)).status, 200);
  assert.equal((await reader('GET', '/me')).data.user.email, 'admin@example.com');
  assert.equal((await reader('POST', `/boards/${boardId}/cards`, { columnId, title: '빌드' })).status, 403, 'it only reads');
  const listed = (await call('GET', '/me/tokens')).data as ApiToken[];
  assert.deepEqual(listed.map((t) => [t.name, t.canWrite, !!t.usedAt, !!t.expiresAt]), [['CI', false, true, true]]);
  assert.equal(JSON.stringify(listed).includes(made.data.token), false, 'the secret is not shown again');

  const writer = program(app, (await call('POST', '/me/tokens', { name: '봇', canWrite: true, days: null })).data.token);
  const card = await writer('POST', `/boards/${boardId}/cards`, { columnId, title: '빌드' });
  assert.equal(card.status, 201, 'no page header is needed with a token');
  assert.equal((await writer('POST', `/cards/${card.data.id}/comments`, { body: '통과' })).status, 201);
  assert.equal((await writer('GET', '/search?q=빌드')).status, 200);
  // Not the account, nor more tokens, nor the team, nor the webhooks.
  for (const [method, path, body] of [
    ['GET', '/me/tokens'], ['POST', '/me/tokens', { name: 'x', canWrite: true, days: null }], ['PATCH', '/me', { name: '해커' }],
    ['POST', '/invites', {}], ['GET', '/audit'], ['GET', '/backups'], ['GET', `/boards/${boardId}/webhooks`], ['POST', '/ai/feature'],
  ] as [string, string, unknown?][]) assert.equal((await writer(method, path, body)).status, 403, `${method} ${path}`);
  assert.equal((await writer('POST', '/users', {})).status, 403);
  // Without a token, the page's header is still needed.
  assert.equal((await app.request('/api/me/tokens', { method: 'POST' })).status, 403);

  // A wrong token, one deleted, one run out, or one of who was deactivated, lets nothing in.
  assert.equal((await program(app, 'mira_wrong')('GET', '/me')).status, 401);
  const [ci] = (await call('GET', '/me/tokens')).data as ApiToken[];
  assert.equal(ci.name, '봇');
  assert.equal((await call('DELETE', `/me/tokens/${ci.id}`)).status, 200);
  assert.equal((await writer('GET', `/boards/${boardId}`)).status, 401);
  db.prepare('UPDATE api_tokens SET expires_at = ?').run(Date.now() - 1);
  assert.equal((await reader('GET', `/boards/${boardId}`)).status, 401);
  const join = joiner(client, call);
  const mate = await join(member);
  const theirs = program(app, (await mate.call('POST', '/me/tokens', { name: '내 스크립트', canWrite: true, days: 90 })).data.token);
  assert.equal((await theirs('GET', '/me')).status, 200);
  assert.equal((await call('PATCH', `/users/${mate.id}`, { active: false })).status, 200);
  assert.equal((await theirs('GET', '/me')).status, 401);
  const actions = ((await call('GET', '/audit')).data as AuditEntry[]).map((e) => e.action);
  assert.ok(actions.includes('token-add') && actions.includes('token-delete'));
});

test('webhooks tell an address of what changes on a board, signed, and are given by the owners who are admins', async () => {
  const { client, app } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const mate = await join(member);
  const boardId = (await call('POST', '/boards', { name: '연동', isPublic: true })).data.id as number;
  const { columns } = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  await call('PUT', `/boards/${boardId}/members/users/${mate.id}`, { role: 'owner' });
  const sent: { url: string; headers: Headers; body: any; raw: string }[] = [];
  let answer = 200;
  app.webhooks.retryMs = [0, 0];
  app.webhooks.fetch = async (input, init) => {
    sent.push({ url: String(input), headers: new Headers(init?.headers), raw: String(init?.body), body: JSON.parse(String(init?.body)) });
    return new Response(answer === 204 ? null : 'ok', { status: answer });
  };

  assert.equal((await mate.call('POST', `/boards/${boardId}/webhooks`, { url: 'https://hooks.example.com/a', events: ['card.created'] })).status, 403, 'an owner who is not an admin');
  assert.equal((await call('POST', `/boards/${boardId}/webhooks`, { url: 'ftp://x', events: ['card.created'] })).status, 400);
  assert.equal((await call('POST', `/boards/${boardId}/webhooks`, { url: 'https://hooks.example.com/a', events: [] })).status, 400);
  const hook = await call('POST', `/boards/${boardId}/webhooks`, { url: 'https://hooks.example.com/a', events: ['card.created', 'card.moved', 'card.deleted', 'comment.created'] });
  assert.equal(hook.status, 201);
  const { secret } = hook.data;
  assert.ok(secret);
  assert.equal(JSON.stringify((await call('GET', `/boards/${boardId}/webhooks`)).data).includes(secret), false);

  const card = (await mate.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '배포' })).data;
  await mate.call('PATCH', `/cards/${card.id}`, { title: '배포 준비' }); // not asked for
  await mate.call('POST', `/cards/${card.id}/move`, { columnId: columns[1].id });
  await mate.call('POST', `/cards/${card.id}/move`, { columnId: columns[1].id }); // the same column: nothing
  await mate.call('POST', `/cards/${card.id}/comments`, { body: '곧 합니다' });
  await mate.call('DELETE', `/cards/${card.id}`);
  await app.webhooks.idle();
  assert.deepEqual(sent.map((s) => s.body.event), ['card.created', 'card.moved', 'comment.created', 'card.deleted']);
  const [created, moved, commented, deleted] = sent.map((s) => s.body);
  for (const s of sent) {
    assert.equal(s.headers.get('x-mira-signature'), `sha256=${createHmac('sha256', secret).update(s.raw).digest('hex')}`);
    assert.equal(s.headers.get('x-mira-event'), s.body.event);
    assert.equal(s.headers.get('x-mira-delivery'), s.body.id);
  }
  assert.deepEqual([created.board, created.card.title, created.card.number, created.card.column.stage, created.actor.id], [{ id: boardId, name: '연동' }, '배포', 1, 'todo', mate.id]);
  assert.match(created.card.url, new RegExp(`/b/${boardId}/1$`));
  assert.deepEqual([moved.from.column.id, moved.card.column.id, moved.card.title], [columns[0].id, columns[1].id, '배포 준비']);
  assert.equal(commented.comment.body, '곧 합니다');
  assert.equal(deleted.card.title, '배포 준비', 'as it was');

  // An address that fails is tried twice more; what came back is noted.
  sent.length = 0;
  answer = 503;
  await mate.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '다시' });
  await app.webhooks.idle();
  assert.equal(sent.length, 3);
  const [noted] = (await call('GET', `/boards/${boardId}/webhooks`)).data as Webhook[];
  assert.equal(noted.status, 503);
  answer = 204;
  const pinged = await call('POST', `/webhooks/${noted.id}/ping`);
  assert.deepEqual([pinged.data.status, sent.at(-1)!.body.event], [204, 'ping']);

  // Changed, and taken away; a deleted board takes its own along.
  assert.equal((await call('PATCH', `/webhooks/${noted.id}`, { events: ['card.updated'] })).status, 200);
  sent.length = 0;
  await mate.call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: '안 감' });
  await app.webhooks.idle();
  assert.equal(sent.length, 0);
  assert.equal((await mate.call('DELETE', `/webhooks/${noted.id}`)).status, 403);
  assert.equal((await call('DELETE', `/webhooks/${noted.id}`)).status, 200);
  assert.deepEqual((await call('GET', `/boards/${boardId}/webhooks`)).data, []);
});

test('the 주간업무 form, made for Korean public offices, is off on a new server and turned on by the 슈퍼관리자', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = await joiner(client, call)(member);
  const korean = { koreanHolidays: true, naverCalendar: true, googleCalendar: true, icloudCalendar: true };
  assert.deepEqual((await call('GET', '/me')).data.features, { workReport: false, ...korean });
  assert.equal((await mate.call('PUT', '/features', { workReport: true })).status, 403);
  assert.deepEqual((await call('PUT', '/features', { workReport: true })).data, { workReport: true, ...korean });
  assert.deepEqual((await mate.call('GET', '/me')).data.features, { workReport: true, ...korean });
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'feature' && e.detail === 'workReport on'));
  // A server that had people before keeps it as they had it.
  const db = new DatabaseSync(':memory:');
  migrate(db, 62);
  db.prepare("INSERT INTO users (name, email, password_hash, role, created_at) VALUES ('a', 'a@example.com', 'x', 'super', '2026-01-01')").run();
  migrate(db);
  assert.equal((db.prepare("SELECT value FROM settings WHERE key = 'workReport'").get() as { value: string }).value, '1');
});

test("Korea's public holidays and 네이버 calendars are there where the server was set up in Korean, and turned off or on by the 슈퍼관리자", async () => {
  const ko = setup();
  const call = ko.client();
  await call('POST', '/setup', { ...admin, language: 'ko' });
  assert.deepEqual((await call('GET', '/me')).data.features, { workReport: false, koreanHolidays: true, naverCalendar: true, googleCalendar: true, icloudCalendar: true });
  assert.equal(holidayOn('2027-02-07'), '설날');
  assert.equal(isFreeDay('2027-02-08'), true);
  assert.deepEqual((await call('PUT', '/features', { koreanHolidays: false })).data, { workReport: false, koreanHolidays: false, naverCalendar: true, googleCalendar: true, icloudCalendar: true });
  assert.equal(holidayOn('2027-02-07'), undefined, 'the days off of the plans go with it');
  assert.equal(isFreeDay('2027-02-08'), false);
  // The days off of the company stay.
  await call('PUT', '/holidays/2027-02-08', { name: '창립기념일' });
  assert.equal(holidayOn('2027-02-08'), '창립기념일');
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'feature' && e.detail === 'koreanHolidays off'));

  const en = setup();
  const other = en.client();
  await other('POST', '/setup', { ...admin, language: 'en' });
  assert.deepEqual((await other('GET', '/me')).data.features, { workReport: false, koreanHolidays: false, naverCalendar: false, googleCalendar: true, icloudCalendar: true });
  assert.equal(holidayOn('2027-02-07'), undefined);
  await other('PUT', '/features', { koreanHolidays: true, naverCalendar: true });
  assert.equal(holidayOn('2027-02-07'), '설날');
});

test('setup works once, and the API needs a login', async () => {
  const { app, client } = setup();
  const call = client();
  assert.equal((await call('GET', '/boards')).status, 401);
  assert.deepEqual((await call('GET', '/me')).data, { user: null, needsSetup: true, aiEnabled: true });
  assert.equal((await call('POST', '/setup', { ...admin, password: 'short' })).status, 400);
  assert.equal((await call('POST', '/setup', admin)).status, 200);
  assert.equal((await call('GET', '/me')).data.user.role, 'super', 'who sets the server up runs it');
  assert.equal((await client()('POST', '/setup', member)).status, 409);
  const noHeader = await app.request('/api/logout', { method: 'POST' });
  assert.equal(noHeader.status, 403);
});

test('login ignores email case and throttles repeated failures', async () => {
  const { client } = setup();
  await client()('POST', '/setup', admin);
  const call = client();
  assert.equal((await call('POST', '/login', { email: 'ADMIN@example.com', password: admin.password })).status, 200);
  for (let i = 0; i < 10; i++) {
    assert.equal((await call('POST', '/login', { email: admin.email, password: 'wrong' })).status, 401);
  }
  assert.equal((await call('POST', '/login', admin)).status, 429);
});

test('who chooses colors and views for themselves has them in every browser, and only they read them', async () => {
  const { db, client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, member);
  assert.deepEqual((await mate('GET', '/me')).data.settings, {}, 'nothing chosen yet');
  assert.deepEqual((await mate('PATCH', '/me/settings', { theme: 'dark', palette: 'brand' })).data, { theme: 'dark', palette: 'brand' });
  assert.deepEqual((await mate('PATCH', '/me/settings', { reportScope: 'mine' })).data, { theme: 'dark', palette: 'brand', reportScope: 'mine' }, 'the others are kept');
  const elsewhere = client();
  await elsewhere('POST', '/login', { email: member.email, password: member.password });
  assert.deepEqual((await elsewhere('GET', '/me')).data.settings, { theme: 'dark', palette: 'brand', reportScope: 'mine' }, 'in another browser');
  assert.deepEqual((await boss('GET', '/me')).data.settings, {}, 'each their own');
  assert.equal(JSON.stringify((await boss('GET', '/users')).data).includes('settings'), false, 'nobody else reads them');
  for (const wrong of [{ theme: 'pink' }, { fontSize: 20 }, { processView: null }]) assert.equal((await mate('PATCH', '/me/settings', wrong)).status, 400, JSON.stringify(wrong));
  db.prepare("UPDATE users SET settings = ? WHERE email = ?").run('{"theme":"pink","processView":"time","old":1', member.email);
  assert.deepEqual((await mate('GET', '/me')).data.settings, {}, 'broken, it is as if nothing was chosen');
  db.prepare("UPDATE users SET settings = ? WHERE email = ?").run('{"theme":"light","old":1}', member.email);
  assert.deepEqual((await mate('GET', '/me')).data.settings, { theme: 'light' }, 'what is no more is left out');
  assert.equal((await client()('PATCH', '/me/settings', { theme: 'dark' })).status, 401);
});

test('with mail, an address is taken once the code sent to it comes back: on joining and on changing it', async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  let isDown = false;
  const mail: Mailer = {
    from: 'team@example.com',
    async send(to, subject, text) {
      if (isDown) throw new Error('down');
      sent.push({ to, subject, text });
    },
  };
  const { client } = setup(undefined, undefined, mail);
  const call = client();
  await call('POST', '/setup', admin); // the first account, before there is anyone to tell
  assert.equal(sent.length, 0);
  assert.deepEqual((await call('GET', '/admin/mail')).data, { from: 'team@example.com', source: 'env', smtp: null });
  const codeOf = (i = -1) => /인증번호: (\d{6})/.exec(sent.at(i)!.text)![1];
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  // Joining: nothing is made, and the link still works, till the code comes back.
  const token = (await call('POST', '/invites')).data.token;
  const other = client();
  const asked = await other('POST', `/invites/${token}`, member);
  assert.equal(asked.status, 200);
  assert.equal(asked.data.verify, true);
  assert.equal(asked.data.email, member.email);
  assert.equal(sent.at(-1)!.to, member.email);
  assert.match(sent.at(-1)!.subject, /가입 인증번호 \d{6}/);
  assert.equal((await other('GET', '/me')).data.user, null);
  assert.equal((await other('GET', `/invites/${token}`)).status, 200, 'the link is not used up');
  assert.equal(((await call('GET', '/users')).data as User[]).some((u) => u.email === member.email), false);
  const ticket = asked.data.ticket as string;
  const bad = await other('POST', `/invites/${token}/verify`, { ticket, code: wrong(codeOf()) });
  assert.equal(bad.status, 401);
  assert.match(bad.data.error, /4번 더/);
  assert.equal((await other('POST', '/email-codes/resend', { ticket })).status, 429, 'not again within a minute');
  assert.equal((await other('POST', `/invites/${token}/verify`, { ticket, code: codeOf() })).status, 200);
  assert.equal((await other('GET', '/me')).data.user.email, member.email, 'joined and logged in');
  assert.equal((await other('GET', `/invites/${token}`)).status, 404, 'now the link is used');
  assert.equal((await other('POST', `/invites/${token}/verify`, { ticket, code: codeOf() })).status, 400, 'a code works once');

  // Five wrong ones end it; an address in use is refused before any mail.
  const token2 = (await call('POST', '/invites')).data.token;
  const third = client();
  const before = sent.length;
  assert.equal((await third('POST', `/invites/${token2}`, { ...member, name: '다른 사람' })).status, 409);
  assert.equal(sent.length, before);
  const t2 = (await third('POST', `/invites/${token2}`, { name: '셋째', email: 'third@example.com', password: 'password-3' })).data.ticket;
  for (let i = 0; i < 4; i++) assert.equal((await third('POST', `/invites/${token2}/verify`, { ticket: t2, code: wrong(codeOf()) })).status, 401);
  assert.match((await third('POST', `/invites/${token2}/verify`, { ticket: t2, code: wrong(codeOf()) })).data.error, /처음부터/);
  assert.equal((await third('POST', `/invites/${token2}/verify`, { ticket: t2, code: codeOf() })).status, 400, 'over');
  // Mail that cannot be sent is said, and leaves nothing behind.
  isDown = true;
  assert.equal((await third('POST', `/invites/${token2}`, { name: '셋째', email: 'third@example.com', password: 'password-3' })).status, 502);
  isDown = false;

  // Changing one's address: the rest is saved at once, the address once its code comes back, and only by them.
  const changed = await other('PATCH', '/me', { name: '새 이름', email: 'new@example.com', currentPassword: member.password });
  assert.equal(changed.data.verify, true);
  assert.equal(sent.at(-1)!.to, 'new@example.com');
  assert.match(sent.at(-1)!.subject, /이메일 변경/);
  const meNow = (await other('GET', '/me')).data.user;
  assert.deepEqual([meNow.name, meNow.email], ['새 이름', member.email]);
  assert.equal((await call('POST', '/me/email', { ticket: changed.data.ticket, code: codeOf() })).status, 400, 'not for someone else');
  assert.equal((await other('POST', '/me/email', { ticket: changed.data.ticket, code: codeOf() })).status, 200);
  assert.equal((await other('GET', '/me')).data.user.email, 'new@example.com');
});

test('who forgot their password logs in once with one mailed to them, and sets their own', async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail: Mailer = { from: 'team@example.com', async send(to, subject, text) { sent.push({ to, subject, text }); } };
  const { client, db } = setup(undefined, undefined, mail);
  const boss = client();
  await boss('POST', '/setup', admin);
  const token = (await boss('POST', '/invites')).data.token;
  const asked = await client()('POST', `/invites/${token}`, member);
  await client()('POST', `/invites/${token}/verify`, { ticket: asked.data.ticket, code: /인증번호: (\d{6})/.exec(sent.at(-1)!.text)![1] });
  const temp = () => /임시 비밀번호: (\S+)/.exec(sent.at(-1)!.text)![1];
  const settle = () => new Promise((r) => setTimeout(r, 0));

  const stranger = client();
  assert.equal((await stranger('GET', '/me')).data.canMailPassword, true);
  // No account by that address: the same answer, and no mail.
  const before = sent.length;
  assert.equal((await stranger('POST', '/password/forgot', { email: 'nobody@example.com' })).status, 200);
  await settle();
  assert.equal(sent.length, before);
  // One by it: a mail, and the password they had still works, so that no one is locked out by someone else's asking.
  assert.equal((await stranger('POST', '/password/forgot', { email: 'MEMBER@example.com' })).status, 200);
  await settle();
  assert.equal(sent.at(-1)!.to, 'member@example.com');
  assert.match(sent.at(-1)!.subject, /임시 비밀번호/);
  assert.match(temp(), /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.equal((await client()('POST', '/login', { email: member.email, password: member.password })).status, 200, 'the old one still works');
  // Asked again, the one before stops working.
  const first = temp();
  await stranger('POST', '/password/forgot', { email: member.email });
  await settle();
  assert.equal((await client()('POST', '/login', { email: member.email, password: first })).status, 401);

  // In with it: no session yet, only the step to set one's own, and once.
  const browser = client();
  const old = client();
  await old('POST', '/login', { email: member.email, password: member.password });
  const given = temp();
  const inWith = await browser('POST', '/login', { email: member.email, password: given.toUpperCase() });
  assert.equal(inWith.status, 200);
  assert.equal(inWith.data.newPassword, true);
  assert.equal((await browser('GET', '/me')).data.user, null);
  assert.equal((await client()('POST', '/login', { email: member.email, password: given })).status, 401, 'used up');
  assert.equal((await browser('POST', '/login/otp', { ticket: inWith.data.ticket, code: '123456' })).status, 401, 'not a ticket for a code');
  assert.equal((await browser('POST', '/login/password', { ticket: inWith.data.ticket, password: 'short' })).status, 400);
  assert.equal((await browser('POST', '/login/password', { ticket: inWith.data.ticket, password: 'password-new' })).status, 200);
  assert.equal((await browser('GET', '/me')).data.user.email, member.email);
  assert.equal((await old('GET', '/me')).data.user, null, 'other browsers are logged out');
  assert.equal((await client()('POST', '/login', { email: member.email, password: 'password-new' })).status, 200);
  assert.equal((await client()('POST', '/login', { email: member.email, password: member.password })).status, 401);
  assert.equal((await browser('POST', '/login/password', { ticket: inWith.data.ticket, password: 'password-again' })).status, 401, 'the ticket works once');

  // With the app, its code comes before the new password.
  const { secret } = (await browser('POST', '/me/otp/setup')).data;
  await browser('POST', '/me/otp', { code: codeAt(fromBase32(secret), stepAt(Date.now())) });
  db.prepare('UPDATE users SET otp_step = -1').run();
  await stranger('POST', '/password/forgot', { email: member.email });
  await settle();
  const withApp = await stranger('POST', '/login', { email: member.email, password: temp() });
  assert.equal(withApp.data.otp, true);
  assert.equal((await stranger('POST', '/login/password', { ticket: withApp.data.ticket, password: 'password-x' })).status, 401, 'not before the code');
  const coded = await stranger('POST', '/login/otp', { ticket: withApp.data.ticket, code: codeAt(fromBase32(secret), stepAt(Date.now())) });
  assert.equal(coded.data.newPassword, true);
  assert.equal((await stranger('GET', '/me')).data.user, null);
  assert.equal((await stranger('POST', '/login/password', { ticket: coded.data.ticket, password: 'password-3rd' })).status, 200);
  assert.equal((await stranger('GET', '/me')).data.user.email, member.email);
  const log = (await boss('GET', '/audit')).data as AuditEntry[];
  assert.equal(log.filter((e) => e.action === 'password-mail').length, 2);

  // Too many for one address, whether or not there is an account by it.
  for (let i = 0; i < 5; i++) await stranger('POST', '/password/forgot', { email: 'nobody2@example.com' });
  assert.equal((await stranger('POST', '/password/forgot', { email: 'nobody2@example.com' })).status, 429);
});

test('without mail, joining and changing an address are as before, and no password is mailed', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  assert.deepEqual((await call('GET', '/admin/mail')).data, { from: null, source: null, smtp: null });
  const other = client();
  assert.deepEqual((await other('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member)).data, { ok: true });
  assert.deepEqual((await other('PATCH', '/me', { email: 'new@example.com', currentPassword: member.password })).data, { ok: true });
  assert.equal((await other('GET', '/me')).data.user.email, 'new@example.com');
  assert.equal((await other('POST', '/email-codes/resend', { ticket: 'x' })).status, 404);
  const stranger = client();
  assert.equal((await stranger('GET', '/me')).data.canMailPassword, undefined);
  assert.equal((await stranger('POST', '/password/forgot', { email: 'new@example.com' })).status, 404);
});

test('two-step login with an authenticator app', async () => {
  const { db, client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, member);
  const me = (await mate('GET', '/me')).data.user as User;
  assert.equal(me.hasOtp, false);
  /** The code the app shows now; the step used last is forgotten, as if a while had passed. */
  const code = (secret: string, shift = 0) => {
    db.prepare('UPDATE users SET otp_step = -1 WHERE id = ?').run(me.id);
    return codeAt(fromBase32(secret), stepAt(Date.now()) + shift);
  };

  // Setting it up: the QR code, then a code from it.
  assert.equal((await mate('POST', '/me/otp', { code: '123456' })).status, 409, 'no QR code yet');
  const { secret, uri } = (await mate('POST', '/me/otp/setup')).data;
  assert.match(uri, new RegExp(`^otpauth://totp/Mira%20Task%3Amember%40example\\.com\\?secret=${secret}&`));
  const wrong = String((Number(code(secret)) + 1) % 1e6).padStart(6, '0');
  assert.equal((await mate('POST', '/me/otp', { code: wrong })).status, 401);
  assert.equal((await mate('POST', '/me/otp', { code: code(secret) })).status, 200);
  assert.equal((await mate('GET', '/me')).data.user.hasOtp, true);
  assert.equal((await mate('POST', '/me/otp/setup')).status, 409);

  // Logging in: no session after the password alone.
  const laptop = client();
  const first = (await laptop('POST', '/login', member)).data;
  assert.equal(first.otp, true);
  assert.equal((await laptop('GET', '/boards')).status, 401);
  assert.equal((await laptop('POST', '/login/otp', { ticket: 'nope', code: code(secret) })).status, 401);
  assert.equal((await laptop('POST', '/login/otp', { ticket: first.ticket, code: wrong })).status, 401);
  const right = code(secret);
  assert.equal((await laptop('POST', '/login/otp', { ticket: first.ticket, code: right })).status, 200);
  assert.equal((await laptop('GET', '/boards')).status, 200);
  assert.equal((await laptop('POST', '/login/otp', { ticket: first.ticket, code: code(secret, 1) })).status, 401, 'a ticket works once');

  // A code works once, even with another ticket.
  const phone = client();
  const second = (await phone('POST', '/login', member)).data;
  db.prepare('UPDATE users SET otp_step = ? WHERE id = ?').run(stepAt(Date.now()), me.id);
  assert.equal((await phone('POST', '/login/otp', { ticket: second.ticket, code: right })).status, 401, 'used already');

  // Wrong codes are limited.
  for (let i = 0; i < 4; i++) await phone('POST', '/login/otp', { ticket: second.ticket, code: wrong });
  assert.equal((await phone('POST', '/login/otp', { ticket: second.ticket, code: code(secret) })).status, 429);

  // A new password from a reset link does not log in past the app.
  const reset = (await boss('POST', `/users/${me.id}/reset`)).data.token;
  const fresh = client();
  assert.deepEqual((await fresh('POST', `/invites/${reset}`, { password: 'new-password' })).data, { ok: true, login: true });
  assert.equal((await fresh('GET', '/boards')).status, 401);

  // An admin turns it off for whoever lost the phone; then the password is enough.
  assert.equal((await mate('DELETE', `/users/${me.id}/otp`)).status, 401, 'the session ended with the reset');
  assert.equal((await laptop('DELETE', `/users/${me.id}/otp`)).status, 401);
  assert.equal((await boss('DELETE', `/users/${me.id}/otp`)).status, 200);
  assert.equal((await fresh('POST', '/login', { email: member.email, password: 'new-password' })).data.ok, true);
  assert.equal((await fresh('GET', '/me')).data.user.hasOtp, false);

  // Turning it off oneself takes a code.
  const again = (await fresh('POST', '/me/otp/setup')).data.secret;
  assert.equal((await fresh('POST', '/me/otp', { code: code(again) })).status, 200, 'the wrong codes from before no longer count');
  assert.equal((await fresh('POST', '/me/otp/off', { code: wrong })).status, 401);
  assert.equal((await fresh('POST', '/me/otp/off', { code: code(again) })).status, 200);
  assert.equal((await fresh('GET', '/me')).data.user.hasOtp, false);
  assert.equal((await fresh('DELETE', `/users/${me.id}/otp`)).status, 403, 'only admins for others');
});

test('invite, password reset and deactivation', async () => {
  const { client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const { token } = (await boss('POST', '/invites')).data;

  const mate = client();
  assert.equal((await mate('GET', '/invites/nope')).status, 404);
  assert.deepEqual((await mate('GET', `/invites/${token}`)).data, { kind: 'join' });
  assert.equal((await mate('POST', `/invites/${token}`, member)).status, 200);
  const { user } = (await mate('GET', '/me')).data;
  assert.equal(user.role, 'member');
  assert.equal((await mate('POST', '/invites')).status, 403);
  assert.equal((await client()('POST', `/invites/${token}`, { ...member, email: 'third@example.com' })).status, 404, 'one person per link');
  const next = (await boss('POST', '/invites')).data.token;
  assert.equal((await client()('POST', `/invites/${next}`, member)).status, 409);
  assert.equal((await client()('GET', `/invites/${next}`)).status, 200, 'still there when joining failed');

  const reset = (await boss('POST', `/users/${user.id}/reset`)).data.token;
  const other = client();
  assert.equal((await other('POST', `/invites/${reset}`, { password: 'new-password' })).status, 200);
  assert.equal((await mate('GET', '/boards')).status, 401, 'old sessions end after a reset');
  assert.equal((await client()('POST', `/invites/${reset}`, { password: 'again-again' })).status, 404);

  await boss('PATCH', `/users/${user.id}`, { role: 'admin' }); // who makes boards and brings people in
  const own = (await other('POST', '/boards', { name: '외주', isPublic: true })).data.id;
  const theirs = (await other('POST', '/invites', { boardId: own })).data.token;
  assert.equal((await client()('GET', `/invites/${theirs}`)).status, 200);
  await boss('PATCH', `/users/${user.id}`, { active: false });
  assert.equal((await other('GET', '/boards')).status, 401);
  assert.equal((await other('POST', '/login', { email: member.email, password: 'new-password' })).status, 401);
  assert.equal((await client()('GET', `/invites/${theirs}`)).status, 404, 'the links they made to join are revoked too');
  assert.equal((await client()('GET', `/invites/${next}`)).status, 200, 'not those of others');
  const self = (await boss('GET', '/me')).data.user.id;
  assert.equal((await boss('PATCH', `/users/${self}`, { active: false })).status, 400);
});

test('logins are limited per account and per place they come from', async () => {
  const { app, client } = setup();
  await client()('POST', '/setup', admin);
  const login = async (email: string, password: string, ip = '203.0.113.5') =>
    (await app.request('/api/login', {
      method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ email, password }),
    })).status;
  for (let i = 0; i < 10; i++) assert.equal(await login(admin.email, 'wrong-password', `198.51.100.${i}`), 401);
  assert.equal(await login(admin.email, admin.password, '198.51.100.99'), 429, 'the account, from anywhere');

  const other = setup();
  await other.client()('POST', '/setup', admin);
  const guess = async (email: string, password: string, ip = '203.0.113.5') =>
    (await other.app.request('/api/login', {
      method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ email, password }),
    })).status;
  for (let i = 0; i < 30; i++) assert.equal(await guess(`nobody${i}@example.com`, 'wrong-password'), 401);
  assert.equal(await guess(admin.email, admin.password), 429, 'one place guessing at many accounts');
  assert.equal(await guess(admin.email, admin.password, '198.51.100.7'), 200, 'other places still can');
});

test('a place is only what Cloudflare says when it is its tunnel on this computer that asks', async () => {
  const { app, client } = setup();
  await client()('POST', '/setup', admin);
  const from = async (remoteAddress: string, ip: string, email: string) =>
    (await app.request('/api/login', {
      method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ email, password: 'wrong-password' }),
    }, { incoming: { socket: { remoteAddress } } })).status;
  // Someone on the network, who writes a different place each time.
  for (let i = 0; i < 30; i++) assert.equal(await from('192.168.0.20', `198.51.100.${i}`, `nobody${i}@example.com`), 401);
  assert.equal(await from('192.168.0.20', '198.51.100.77', 'more@example.com'), 429, 'blocked all the same');
  assert.equal(await from('127.0.0.1', '198.51.100.77', 'more@example.com'), 401, 'the tunnel passes on others');
});

test('behind Caddy or nginx each person is a place of their own, by X-Forwarded-For of a proxy that is trusted only', async () => {
  process.env.TRUSTED_PROXIES = '10.0.0.5';
  const { app, client, db } = setup();
  delete process.env.TRUSTED_PROXIES;
  await client()('POST', '/setup', admin);
  const login = async (remoteAddress: string, forwarded: string, email: string, password = 'wrong-password') =>
    (await app.request('/api/login', {
      method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json', 'x-forwarded-for': forwarded }, body: JSON.stringify({ email, password }),
    }, { incoming: { socket: { remoteAddress } } })).status;
  // One person guessing behind the proxy on this computer is stopped, and the others are not.
  for (let i = 0; i < 30; i++) assert.equal(await login('127.0.0.1', '192.168.0.31', `nobody${i}@example.com`), 401);
  assert.equal(await login('127.0.0.1', '192.168.0.31', admin.email, admin.password), 429);
  assert.equal(await login('127.0.0.1', '192.168.0.32', admin.email, admin.password), 200, 'someone else behind the same proxy');
  // A proxy on another computer, named in TRUSTED_PROXIES.
  assert.equal(await login('10.0.0.5', '192.168.0.31', admin.email, admin.password), 429);
  assert.equal(await login('10.0.0.5', '192.168.0.33', admin.email, admin.password), 200);
  assert.equal((db.prepare("SELECT ip FROM sessions ORDER BY created_at DESC LIMIT 1").get() as { ip: string }).ip, '192.168.0.33', 'the login is noted where its person is');
  // Someone straight from the network who writes the header: it is who is connected.
  for (let i = 0; i < 30; i++) assert.equal(await login('192.168.0.40', `198.51.100.${i}`, `someone${i}@example.com`), 401);
  assert.equal(await login('192.168.0.40', '198.51.100.99', admin.email, admin.password), 429);
});

test('who may bring people in: links to join are written down, listed and taken back', async () => {
  const { client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const bossId = (await boss('GET', '/me')).data.user.id;
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites', { role: 'admin' })).data.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const board = (await mate('POST', '/boards', { name: '외주', isPublic: true })).data.id;
  const forBoard = (await mate('POST', '/invites', { boardId: board })).data.token;
  const guest = client();
  await guest('POST', `/invites/${forBoard}`, { name: '협력사', email: 'guest@example.com', password: 'password-3' });
  // Brought into one board: they make no boards, and bring in nobody.
  assert.equal((await guest('POST', '/boards', { name: '내 보드', isPublic: true })).status, 403);
  assert.equal((await guest('POST', '/invites', { boardId: board })).status, 403);
  assert.equal((await guest('GET', '/invites')).status, 403);

  const first = (await mate('POST', '/invites', { boardId: board })).data.token;
  await boss('POST', '/invites');
  const all = (await boss('GET', '/invites')).data as PendingInvite[];
  assert.deepEqual(all.map((i) => [i.createdBy, i.boardName, i.role]).sort(), [[bossId, null, 'member'], [mateId, '외주', 'member']]);
  assert.equal(JSON.stringify(all).includes(first), false, 'the secret is not kept');
  const mine = (await mate('GET', `/invites?board=${board}`)).data as PendingInvite[];
  assert.equal(mine.length, 1, 'its owner sees those of the board');
  assert.equal((await guest('DELETE', `/invites/${mine[0].id}`)).status, 403);
  assert.equal((await mate('DELETE', `/invites/${all.find((i) => i.createdBy === bossId)!.id}`)).status, 403, 'not one of others');
  assert.equal((await mate('DELETE', `/invites/${mine[0].id}`)).status, 200);
  assert.equal((await client()('GET', `/invites/${first}`)).status, 404, 'taken back');

  const log = ((await boss('GET', '/audit')).data as AuditEntry[]).map((e) => [e.action, e.actorId, e.userId, e.detail]);
  const guestId = ((await boss('GET', '/users')).data as User[]).find((u) => u.email === 'guest@example.com')!.id;
  assert.deepEqual(log.slice(0, 5).reverse(), [
    ['invite', mateId, null, '외주 보드'],
    ['join', mateId, guestId, '외주 보드'],
    ['invite', mateId, null, '외주 보드'],
    ['invite', bossId, null, '팀(일반멤버)'],
    ['invite-cancel', mateId, null, '외주 보드'],
  ]);
  assert.equal((await guest('GET', '/audit')).status, 403);

  await boss('POST', `/users/${mateId}/reset`);
  await boss('PATCH', `/users/${mateId}`, { role: 'member' });
  await boss('PATCH', `/users/${mateId}`, { role: 'admin' });
  await boss('PATCH', `/users/${guestId}`, { active: false });
  const later = ((await boss('GET', '/audit')).data as AuditEntry[]).slice(0, 4).map((e) => [e.action, e.userId, e.detail]).reverse();
  assert.deepEqual(later, [['reset-link', mateId, ''], ['role', mateId, 'member'], ['role', mateId, 'admin'], ['deactivate', guestId, '']]);
});

test('other browsers are logged out at once, and admins may have to log in with a code', async () => {
  const { app, client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const elsewhere = client();
  await elsewhere('POST', '/login', { email: admin.email, password: admin.password });
  // A phone through the tunnel, which says where it is.
  const phone = (await app.request('/api/login', {
    method: 'POST',
    headers: { 'x-mira': '1', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5', 'cf-ipcountry': 'jp', 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604.1' },
    body: JSON.stringify({ email: admin.email, password: admin.password }),
  })).headers.getSetCookie()[0].split(';')[0];
  const places = async () => (await boss('GET', '/me/sessions')).data as LoginPlace[];
  const list = await places();
  assert.equal(list.length, 3);
  assert.equal(list[0].isThis, true, 'this one first');
  const far = list.find((p) => p.country)!;
  assert.deepEqual([far.country, far.ip, far.browser], ['JP', '203.0.113.5', 'Mozilla/5.0 (iPhone) Safari/604.1']);
  assert.ok(far.createdAt && far.seenAt);
  assert.equal((await boss('DELETE', `/me/sessions/${list[0].id}`)).status, 400, 'this one logs out with the button');
  assert.equal((await elsewhere('DELETE', `/me/sessions/${far.id}`)).status, 200, 'one of their own');
  const phoneMe = await app.request('/api/me', { headers: { cookie: phone } });
  assert.equal((await phoneMe.json()).user, null, 'logged out');
  assert.equal((await boss('DELETE', `/me/sessions/${far.id}`)).status, 404);
  assert.equal((await boss('DELETE', '/me/sessions/others')).status, 200);
  assert.equal((await elsewhere('GET', '/boards')).status, 401);
  assert.equal((await boss('GET', '/boards')).status, 200, 'not this one');
  assert.equal((await places()).length, 1);
  // Not someone else's.
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, { ...member, name: '동료', email: 'mate@example.com' });
  assert.equal((await mate('DELETE', `/me/sessions/${(await places())[0].id}`)).status, 404);

  assert.deepEqual((await boss('GET', '/admin/otp')).data, { required: false });
  assert.equal((await boss('PUT', '/admin/otp', { required: true })).status, 400, 'not without using it');
  const { secret } = (await boss('POST', '/me/otp/setup')).data;
  await boss('POST', '/me/otp', { code: codeAt(fromBase32(secret), stepAt(Date.now())) });
  assert.equal((await boss('PUT', '/admin/otp', { required: true })).status, 200);
  assert.equal((await boss('POST', '/me/otp/off', { code: '000000' })).status, 400, 'nor turned off');

  const other = client();
  await other('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, member);
  const otherId = (await other('GET', '/me')).data.user.id;
  await boss('PATCH', `/users/${otherId}`, { role: 'admin' });
  assert.equal((await other('GET', '/me')).data.needsOtp, true);
  assert.equal((await other('GET', '/backups')).status, 403, 'admin work waits for it');
  assert.equal((await other('POST', '/invites')).status, 403);
  assert.equal((await other('GET', '/boards')).status, 200, 'the rest goes on');
  assert.equal((await boss('GET', '/me')).data.needsOtp, undefined);
});

test('on the own board of someone else only the labels of what was given are seen', async () => {
  const { call, client } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const own = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  const { columns: [todo] } = (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const [given, secret] = [(await call('POST', `/boards/${own}/labels`, { name: '공유', color: 'blue' })).data.id, (await call('POST', `/boards/${own}/labels`, { name: '이직 준비', color: 'red' })).data.id];
  const card = (await call('POST', `/boards/${own}/cards`, { columnId: todo.id, title: '같이 할 일' })).data;
  await call('PATCH', `/cards/${card.id}`, { assigneeId: mateId, labelIds: [given] });
  const mine = (await call('POST', `/boards/${own}/cards`, { columnId: todo.id, title: '혼자 할 일' })).data;
  await call('PATCH', `/cards/${mine.id}`, { labelIds: [secret] });
  const seen = (await mate('GET', `/boards/${own}`)).data as BoardDetail;
  assert.deepEqual(seen.cards.map((c) => c.title), ['같이 할 일']);
  assert.deepEqual(seen.labels.map((l) => l.name), ['공유']);
  assert.deepEqual(((await call('GET', `/boards/${own}`)).data as BoardDetail).labels.map((l) => l.name).sort(), ['공유', '이직 준비'], 'all for its owner');
});

test('one person has at most three answers of the AI written at once, and admins see what the files take', async () => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const { call, ask, lines, close } = await fakeLlm(async (_request, res) => {
    await held;
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '네' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  try {
    const answered = async () => (await lines(await ask({}))).at(-1);
    const asked = [answered(), answered(), answered()];
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await ask({})).status, 429);
    release();
    for (const last of await Promise.all(asked)) assert.deepEqual(last, { done: true });
    assert.deepEqual(await answered(), { done: true }, 'again once they are written');
    const storage = (await call('GET', '/storage')).data as Storage;
    assert.equal(storage.files, 0);
    assert.ok(storage.free > 0 && storage.total >= storage.free && storage.floor > 0);
  } finally {
    close();
  }
});

test('pages may not be framed by other sites, nor run scripts of others', async () => {
  const { app } = setup();
  app.get('/page', (c) => c.html('<p>page</p>'));
  const page = await app.request('/page', { headers: { 'x-forwarded-proto': 'https' } });
  const policy = page.headers.get('content-security-policy') ?? '';
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.ok(page.headers.get('strict-transport-security'));
  const api = await app.request('/api/me');
  assert.equal(api.headers.get('content-security-policy'), null, 'only for pages');
  assert.equal(api.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(api.headers.get('strict-transport-security'), null, 'not over plain HTTP');
});

test('people change their own account, a 서브관리자 looks after whom they brought in, and one 슈퍼관리자 always remains', async () => {
  const { client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, member);
  const laptop = client();
  await laptop('POST', '/login', member);
  const { id } = (await mate('GET', '/me')).data.user;
  const { id: bossId } = (await boss('GET', '/me')).data.user;

  const change = async (body: object) => (await mate('PATCH', '/me', body)).status;
  assert.equal(await change({ name: '새 이름' }), 200);
  assert.equal(await change({ email: 'new@example.com' }), 400, 'needs the password');
  assert.equal(await change({ email: 'new@example.com', currentPassword: 'wrong' }), 400);
  assert.equal(await change({ email: admin.email, currentPassword: member.password }), 409);
  assert.equal(await change({ password: 'short', currentPassword: member.password }), 400);
  assert.equal(await change({ name: '새 이름', role: 'admin', active: false }), 200);
  assert.equal(await change({ email: 'New@example.com', currentPassword: member.password }), 200);
  assert.deepEqual((await mate('GET', '/me')).data.user, { id, name: '새 이름', email: 'new@example.com', role: 'member', active: true, image: null, isAgent: false, hasOtp: false, invitedBy: bossId, isGuest: false });

  const reset = (await boss('POST', `/users/${id}/reset`)).data.token;
  assert.equal(await change({ password: 'password-3', currentPassword: member.password }), 200);
  assert.equal((await mate('GET', '/boards')).status, 200, 'this browser stays logged in');
  assert.equal((await laptop('GET', '/boards')).status, 401, 'others do not');
  assert.equal((await laptop('GET', `/invites/${reset}`)).status, 404);
  assert.equal((await laptop('POST', '/login', { email: 'new@example.com', password: 'password-3' })).status, 200);

  const role = async (who: typeof boss, target: number, value: string) =>
    (await who('PATCH', `/users/${target}`, { role: value })).status;
  assert.equal(await role(mate, id, 'admin'), 403);
  assert.equal(await role(boss, bossId, 'admin'), 400, 'the last 슈퍼관리자 stays');
  assert.equal(await role(boss, id, 'admin'), 200);
  // A 관리자 makes no admins, and leaves the accounts of the others alone.
  assert.equal(await role(mate, id, 'super'), 403);
  assert.equal(await role(mate, bossId, 'member'), 403);
  assert.equal((await mate('PATCH', `/users/${bossId}`, { active: false })).status, 403);
  assert.equal((await mate('POST', `/users/${bossId}/reset`)).status, 403);
  assert.equal((await mate('GET', '/backups')).status, 403, 'nor the settings of the system');
  assert.equal((await mate('GET', '/audit')).status, 200);
  // Once there is another 슈퍼관리자, the first may step down.
  assert.equal(await role(boss, id, 'super'), 200);
  assert.equal(await role(boss, bossId, 'member'), 200);
  assert.equal(await role(boss, id, 'member'), 403);
  assert.equal(await role(mate, id, 'member'), 400);

  for (let i = 0; i < 10; i++) await change({ password: 'password-4', currentPassword: 'wrong' });
  assert.equal(await change({ password: 'password-4', currentPassword: 'password-3' }), 429);
});

test('placeNextTo', () => {
  assert.deepEqual(placeNextTo([1, 2, 3], 3, { afterId: 1 }), [1, 3, 2]);
  assert.deepEqual(placeNextTo([1, 2, 3], 3, { beforeId: 1 }), [3, 1, 2]);
  assert.deepEqual(placeNextTo([1, 2], 9, { afterId: 77, beforeId: 2 }), [1, 9, 2]);
  assert.deepEqual(placeNextTo([1, 2], 1, {}), [2, 1]);
});

test('cards are numbered per board and keep their order when moved', async () => {
  const { call, boardId, todo, doing, add, titles } = await withBoard();
  const [a, b, c] = [await add('A'), await add('B'), await add('C')];
  assert.deepEqual([a.number, b.number, c.number], [1, 2, 3]);

  await call('POST', `/cards/${c.id}/move`, { columnId: todo.id, beforeId: a.id });
  assert.deepEqual(await titles(todo.id), ['C', 'A', 'B']);
  await call('POST', `/cards/${a.id}/move`, { columnId: doing.id });
  await call('POST', `/cards/${b.id}/move`, { columnId: doing.id, beforeId: a.id });
  assert.deepEqual(await titles(todo.id), ['C']);
  assert.deepEqual(await titles(doing.id), ['B', 'A']);

  await call('DELETE', `/cards/${c.id}`);
  assert.equal((await add('D')).number, 4, 'numbers are never reused');

  const otherBoard = (await call('POST', '/boards', { name: '다른 보드', isPublic: true })).data.id;
  const otherColumn = ((await call('GET', `/boards/${otherBoard}`)).data as BoardDetail).columns[0];
  assert.equal((await call('POST', `/cards/${a.id}/move`, { columnId: otherColumn.id })).status, 400);
  assert.equal((await call('POST', `/boards/${boardId}/cards`, { columnId: otherColumn.id, title: 'X' })).status, 400);
});

test('card fields, labels, body and comments', async () => {
  const { client, call, boardId, board, add } = await withBoard();
  const card = await add('A');
  const label = (await call('POST', `/boards/${boardId}/labels`, { name: '버그', color: 'red' })).data.id;
  const me = (await call('GET', '/me')).data.user.id;

  const body = toRichText('설명', [{ text: '하나', done: true }, { text: '둘', done: false }]);

  await call('PATCH', `/cards/${card.id}`, {
    priority: 'high', dueDate: '2026-12-31', assigneeId: me, labelIds: [label, 999], description: body,
  });
  await call('PATCH', `/cards/${card.id}`, { title: 'A2' });
  const comment = (await call('POST', `/cards/${card.id}/comments`, { body: '확인했습니다' })).data.id;

  const { columnId: _, updatedAt, dueFrom, ...summary } = (await board()).cards[0];
  assert.ok(updatedAt && dueFrom);
  assert.deepEqual(summary, {
    id: card.id, number: 1, parentId: null, title: 'A2', priority: 'high', dueDate: '2026-12-31', startDate: localDay(), doneDate: null, createdBy: me, assigneeId: me,
    labelIds: [label], aiLabelIds: [], checkDone: 1, checkTotal: 2, commentCount: 1, fileCount: 0, process: null, after: [],
  });
  const whole = { title: 'B', priority: 'low', dueDate: '2027-01-02', assigneeId: me, labelIds: [label], description: body };
  const columnId = (await board()).columns[1].id;
  const second = (await call('POST', `/boards/${boardId}/cards`, { columnId, ...whole })).data;
  const { description: __, ...face } = whole;
  const { updatedAt: ___, dueFrom: ____, startDate, doneDate: _____, ...secondCard } = (await board()).cards.find((c) => c.id === second.id)!;
  assert.ok(startDate, 'it was begun at once');
  assert.deepEqual(secondCard, {
    ...face, aiLabelIds: [], id: second.id, number: 2, parentId: null, columnId, createdBy: me, checkDone: 1, checkTotal: 2, commentCount: 0, fileCount: 0, process: null, after: [],
  });
  assert.equal((await call('POST', `/boards/${boardId}/cards`, { columnId, ...whole, assigneeId: 999 })).status, 400);
  assert.equal((await board()).cards.length, 2, 'a rejected card leaves nothing behind');

  const detail = (await call('GET', `/cards/${card.id}`)).data as CardDetail;
  assert.deepEqual(detail.description, body);
  assert.equal((await call('PATCH', `/cards/${card.id}`, { description: 'text' })).status, 400);

  assert.equal((await call('PATCH', `/cards/${card.id}`, { dueDate: '2026-02-31' })).status, 400);
  assert.equal((await call('PATCH', `/cards/${card.id}`, { assigneeId: 999 })).status, 400);
  await call('PATCH', `/cards/${card.id}`, { dueDate: null, assigneeId: null, description: null });
  assert.equal((await board()).cards[0].checkTotal, 0);
  assert.equal((await board()).cards[0].dueDate, null);

  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  await call('PATCH', `/cards/${card.id}`, { assigneeId: mateId });
  await mate('PATCH', `/cards/${card.id}`, { title: 'A3', createdBy: mateId, isPublic: true });
  const handed = (await board()).cards.find((c) => c.id === card.id)!;
  assert.deepEqual([handed.title, handed.createdBy, handed.assigneeId], ['A3', me, mateId], 'the author stays the author');
  assert.equal((await mate('DELETE', `/comments/${comment}`)).status, 403);
  assert.equal((await mate('DELETE', `/boards/${boardId}`)).status, 403);

  await call('DELETE', `/labels/${label}`);
  assert.deepEqual((await board()).cards[0].labelIds, []);
});

test('search looks through titles, bodies and comments of every board', async () => {
  const { db, call, boardId, board, doing, add } = await withBoard();
  const other = (await call('POST', '/boards', { name: '영업', isPublic: true })).data.id;
  const column = ((await call('GET', `/boards/${other}`)).data as BoardDetail).columns[0].id;
  const description = toRichText('첫 줄\n결제 로그를 100% 확인한다', [{ text: 'API 점검', done: false }]);
  const a = await add('회의 준비');
  await call('PATCH', `/cards/${a.id}`, { description });
  const b = (await call('POST', `/boards/${other}/cards`, { columnId: column, title: '결제 오류' })).data;
  const c = await add('다른 일');
  await call('POST', `/cards/${c.id}/comments`, { body: '고객이 결제를 문의함' });

  const find = async (q: string) => (await call('GET', `/search?q=${encodeURIComponent(q)}`)).data as SearchHit[];
  const hits = await find('결제');
  assert.deepEqual(hits.map((h) => [h.title, h.excerpt?.from]), [['결제 오류', undefined], ['다른 일', 'comment'], ['회의 준비', 'body']]);
  assert.deepEqual([hits[0].boardName, hits[0].boardId, hits[0].number], ['영업', other, b.number]);
  assert.match(hits[2].excerpt!.text, /결제 로그/);
  assert.deepEqual((await find('api 회의')).map((h) => h.title), ['회의 준비'], 'every word, wherever it is');
  assert.deepEqual((await find('100%')).map((h) => h.title), ['회의 준비']);
  assert.deepEqual((await find('#2')).map((h) => h.title), ['다른 일']);
  assert.deepEqual([await find('paragraph'), await find('_'), await find(' ')], [[], [], []]);
  await call('PATCH', `/cards/${a.id}`, { description: null });
  assert.equal((await find('로그')).length, 0);

  const me = (await call('GET', '/me')).data.user.id;
  const own = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  const mine = async () => {
    const { cards, columns } = (await call('GET', `/boards/${own}`)).data as BoardDetail;
    return cards.filter((h) => stageOf(columns, h.columnId) !== 'done').map((h) => h.title);
  };
  await call('PATCH', `/cards/${a.id}`, { assigneeId: me });
  await call('PATCH', `/cards/${c.id}`, { assigneeId: me, priority: 'high' });
  await call('PATCH', `/cards/${b.id}`, { assigneeId: me, dueDate: '2026-01-01' });
  assert.deepEqual((await mine()).toSorted(), ['결제 오류', '다른 일', '회의 준비']);
  // A board from before the columns were fixed may have two for what is done.
  db.prepare('UPDATE columns SET is_done = 1 WHERE id = ?').run(doing.id);
  await call('POST', `/cards/${c.id}/move`, { columnId: doing.id });
  assert.deepEqual((await mine()).toSorted(), ['결제 오류', '회의 준비']);
  assert.equal((await board()).board.id, boardId);
});

/** The board that everyone has from the start. */
const boardOf = async (call: (m: string, p: string) => Promise<{ data: any }>) =>
  (await call('GET', `/boards/${((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id}`)).data as BoardDetail;

test('my own board also has what I do on other boards, and moves it there', async () => {
  const { db, call, boardId, board, todo, doing, add } = await withBoard();
  const done = (await board()).columns[2];
  const me = (await call('GET', '/me')).data.user.id;
  const other = (await call('POST', '/boards', { name: '다른 보드', isPublic: true })).data.id;
  const [first] = ((await call('GET', `/boards/${other}`)).data as BoardDetail).columns;
  const label = (await call('POST', `/boards/${other}/labels`, { name: '급함', color: 'red' })).data.id;
  const a = await add('가');
  const b = (await call('POST', `/boards/${other}/cards`, { columnId: first.id, title: '나', assigneeId: me, labelIds: [label] })).data;
  await call('PATCH', `/cards/${a.id}`, { assigneeId: me });
  await call('POST', `/boards/${boardId}/cards`, { columnId: done.id, title: '하위', parentId: a.id, assigneeId: null });
  const own = await boardOf(call);
  const [myTodo, myDoing, myDone] = own.columns;
  const mine = (await call('POST', `/boards/${own.board.id}/cards`, { columnId: myTodo.id, title: '내 일' })).data;
  const seen = async () => {
    const { cards, columns, labels } = await boardOf(call);
    assert.deepEqual(labels, [], 'labels of other boards are not its own');
    return Object.fromEntries(columns.map((k) => [k.name, cards.filter((c) => c.columnId === k.id && c.parentId === null).map((c) => c.title)]).filter(([, t]) => t.length));
  };
  assert.deepEqual(await seen(), { '할 일': ['내 일', '가', '나'] });
  const cards = (await boardOf(call)).cards;
  assert.deepEqual(cards.map((c) => [c.title, c.from?.boardName, c.from?.labels.map((l) => l.name), c.parentId]), [
    ['내 일', undefined, undefined, null], ['가', '제품', [], null], ['나', '다른 보드', ['급함'], null], ['하위', '제품', [], a.id],
  ].sort((x, y) => cards.findIndex((c) => c.title === x[0]) - cards.findIndex((c) => c.title === y[0])));
  assert.equal(((await call('GET', '/boards')).data as BoardItem[]).find((x) => x.isPersonal)!.openCards, 3);

  const move = (id: number, columnId: number, o = {}) => call('POST', `/cards/${id}/move`, { columnId, ...o });
  const at = async (title = '가') => (await board()).cards.find((x) => x.title === title)!.columnId;
  // Their order is kept as on any board, and their own boards do not change for it.
  assert.equal((await move(b.id, myTodo.id, { beforeId: mine.id })).status, 200);
  assert.deepEqual(await seen(), { '할 일': ['나', '내 일', '가'] });
  await move(mine.id, myTodo.id, { afterId: a.id });
  assert.deepEqual(await seen(), { '할 일': ['나', '가', '내 일'] });
  assert.equal(await at(), todo.id);

  await move(a.id, myDoing.id);
  assert.equal(await at(), doing.id);
  // A column of my own, which the other board does not have: from before the columns were fixed.
  const review = Number(db.prepare("INSERT INTO columns (board_id, name, position, color) VALUES (?, '검토', 3, 'purple') RETURNING id").get(own.board.id)!.id);
  await move(a.id, review);
  assert.deepEqual(await seen(), { '할 일': ['나', '내 일'], 검토: ['가'] });
  assert.equal(await at(), doing.id);
  await move(a.id, done.id);
  assert.deepEqual(await seen(), { '할 일': ['나', '내 일'], 완료: ['가'] }, 'moved on its own board');
  db.prepare("UPDATE cards SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(a.id);
  assert.deepEqual(await seen(), { '할 일': ['나', '내 일'] }, 'finished long ago');
  await move(a.id, todo.id);
  db.prepare('UPDATE columns SET is_done = 0 WHERE id = ?').run(done.id);
  assert.equal((await move(a.id, myDone.id)).status, 400);
});

test('everyone has a board of their own, which only they see and which stays', async () => {
  const { client, call, boardId, todo: team0 } = await withBoard();
  const invite = (await call('POST', '/invites')).data;
  const mate = client();
  await mate('POST', `/invites/${invite.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const names = async (who: typeof call) => ((await who('GET', '/boards')).data as BoardItem[]).map((b) => [b.name, b.isPersonal]).sort();
  assert.deepEqual([await names(call), await names(mate), await names(call)], Array(3).fill([['제품', false], ['내 작업', true]].sort()));
  const { board: { id }, columns: [todo] } = await boardOf(call);
  assert.notEqual((await boardOf(mate)).board.id, id);

  // In all else it is a board like any other.
  assert.equal((await call('DELETE', `/boards/${id}`)).status, 400);
  assert.equal((await call('PATCH', `/boards/${id}/guide`, { text: toRichText('표로 쓴다', []) })).status, 200);
  assert.equal((await call('GET', `/boards/${id}/guide`)).data.plain, '표로 쓴다');
  // Someone else's is not there for them, till something on it is given to them.
  assert.equal((await mate('GET', `/boards/${id}/guide`)).status, 404);
  for (const [method, path, body] of [['PATCH', '', { name: 'x' }], ['DELETE', ''], ['PATCH', '/guide', { text: null }]] as const) {
    assert.equal((await mate(method, `/boards/${id}${path}`, body)).status, 404);
  }

  const own = (await call('POST', `/boards/${id}/cards`, { columnId: todo.id, title: '혼자 할 일' })).data;
  const mine = async (who: typeof call) => (await boardOf(who)).cards.map((m) => [m.title, m.from?.boardName]);
  assert.deepEqual([await mine(call), await mine(mate)], [[['혼자 할 일', undefined]], []]);
  const find = async (who: typeof call) => ((await who('GET', `/search?q=${encodeURIComponent('혼자')}`)).data as SearchHit[]).length;
  assert.deepEqual([await find(call), await find(mate)], [1, 0]);
  assert.deepEqual((await mate('GET', '/search')).data, []);
  const peek = async () => ((await mate('GET', `/boards/${id}`)).data as BoardDetail).cards.length;
  assert.equal((await mate('GET', `/boards/${id}`)).status, 404);
  await call('PATCH', `/cards/${own.id}`, { assigneeId: mateId });
  const { name } = (await call('GET', '/me')).data.user;
  assert.deepEqual([await mine(mate), await find(mate), await peek()], [[['혼자 할 일', `${name}의 작업`]], 1, 1], 'until it is given to them');
  await call('PATCH', `/boards/${id}`, { name: '할 일 모음' });
  assert.deepEqual([(await boardOf(call)).board.name, (await mine(mate))[0][1]], ['할 일 모음', `${name}의 할 일 모음`]);

  const team = (await mate('POST', `/boards/${boardId}/cards`, { columnId: team0.id, title: '팀 일' })).data;
  assert.equal((await mate('POST', `/cards/${team.id}/board`, { boardId: id })).status, 404);
  assert.equal((await call('POST', `/cards/${own.id}/board`, { boardId })).status, 200);
  assert.deepEqual(await mine(call), []);
});

test('on the own board of someone else, only what was given can be seen or changed', async () => {
  const { app, client, call } = await withBoard();
  const join = async (name: string, email: string) => {
    const who = client();
    await who('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name, email, password: 'password-2' });
    return { who, id: (await who('GET', '/me')).data.user.id as number };
  };
  const { who: mate, id: mateId } = await join('팀원', 'mate@example.com');
  const { who: other } = await join('남', 'other@example.com');
  const { board: own, columns: [todo, doing] } = await boardOf(call);
  const label = (await call('POST', `/boards/${own.id}/labels`, { name: '개인', color: 'red' })).data.id;
  const make = async (title: string, more: object = {}) => (await call('POST', `/boards/${own.id}/cards`, { columnId: todo.id, title, ...more })).data.id as number;
  const secret = await make('비밀');
  await call('PATCH', `/cards/${secret}`, { description: toRichText('연봉 협상', []) });
  await call('POST', `/cards/${secret}/comments`, { body: '@팀원 @남 개인 댓글' });
  const version = (await call('GET', `/cards/${secret}/versions`)).data[0].id;
  const upload = async (card: number) => {
    const cookie = (await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
    return (await (await app.request(`/api/cards/${card}/files?name=a.txt`, { method: 'POST', headers: { 'x-mira': '1', cookie, 'content-type': 'text/plain' }, body: 'x' })).json()).id as string;
  };
  const file = await upload(secret);

  // Somebody else: as if none of it were there.
  const tries = (card: number) => [
    ['GET', `/cards/${card}`], ['GET', `/cards/${card}/versions`], ['GET', `/cards/${card}/assignees`],
    ['PATCH', `/cards/${card}`, { title: '바꿈' }], ['POST', `/cards/${card}/move`, { columnId: doing.id }],
    ['POST', `/cards/${card}/comments`, { body: '봤다' }], ['DELETE', `/cards/${card}`],
  ] as [string, string, object?][];
  for (const [method, path, data] of [
    ...tries(secret), ['GET', `/versions/${version}`], ['POST', `/versions/${version}/restore`], ['GET', `/files/${file}`], ['DELETE', `/files/${file}`],
  ] as [string, string, object?][]) {
    assert.equal((await other(method, path, data)).status, 404, `${method} ${path}`);
  }
  const myOwn = (await boardOf(other)).board.id;
  assert.equal((await other('POST', `/cards/${secret}/board`, { boardId: myOwn })).status, 404);
  assert.deepEqual((await other('GET', `/card-notes?ids=${secret}`)).data, []);
  assert.deepEqual((await other('GET', '/notices')).data, [], 'not told what it may not read');
  for (const [method, path, data] of [
    ['POST', `/boards/${own.id}/cards`, { columnId: todo.id, title: '넣음' }], ['POST', `/boards/${own.id}/columns`, { name: '칸' }],
    ['PATCH', `/columns/${todo.id}`, { name: '바꾼 칸' }], ['POST', `/columns/${todo.id}/move`, { direction: 1 }], ['DELETE', `/columns/${doing.id}`],
    ['POST', `/boards/${own.id}/labels`, { name: 'x', color: 'red' }], ['PATCH', `/labels/${label}`, { name: 'y' }], ['DELETE', `/labels/${label}`],
  ] as [string, string, object?][]) {
    // The board itself is not there for them; a part of it, by its number, is not theirs to change, and the columns
    // are fixed for anyone.
    assert.equal((await other(method, path, data)).status, path.startsWith('/boards/') && !path.endsWith('/columns') ? 404 : 403, `${method} ${path}`);
  }
  const after = (await boardOf(call));
  assert.deepEqual([after.cards.map((c: Card) => c.title), after.columns.map((k: Column) => k.name)], [['비밀'], ['할 일', '진행 중', '완료']]);
  assert.equal((await call('GET', `/cards/${secret}`)).data.comments.length, 1);

  // Who it is given to works on it, and on its subtasks. The card around a subtask they only see.
  await call('PATCH', `/cards/${secret}`, { assigneeId: mateId });
  assert.equal((await mate('GET', `/cards/${secret}`)).status, 200);
  assert.equal((await mate('GET', `/files/${file}`)).status, 200);
  assert.equal((await mate('PATCH', `/cards/${secret}`, { title: '비밀 2', labelIds: [label] })).status, 200);
  assert.equal((await mate('POST', `/cards/${secret}/comments`, { body: '할게요' })).status, 201);
  assert.equal((await mate('POST', `/cards/${secret}/move`, { columnId: (await boardOf(mate)).columns[1].id })).status, 200);
  assert.equal((await mate('DELETE', `/cards/${secret}`)).status, 403);
  assert.equal((await mate('POST', `/cards/${secret}/board`, { boardId: (await boardOf(mate)).board.id })).status, 403);
  assert.equal((await mate('PATCH', `/cards/${secret}`, { parentId: null })).status, 403);
  assert.equal((await mate('POST', `/boards/${own.id}/cards`, { columnId: todo.id, title: '혼자' })).status, 403);
  const sub = (await mate('POST', `/boards/${own.id}/cards`, { columnId: todo.id, title: '하위', parentId: secret })).data.id;
  assert.equal((await mate('DELETE', `/cards/${sub}`)).status, 200, 'a subtask of what was given');

  const around = await make('묶음');
  const part = await make('부분', { parentId: around });
  await call('PATCH', `/cards/${part}`, { assigneeId: mateId });
  assert.equal((await mate('GET', `/cards/${around}`)).status, 200);
  assert.equal((await mate('PATCH', `/cards/${around}`, { title: '바꿈' })).status, 403);
  assert.equal((await mate('PATCH', `/cards/${part}`, { title: '부분 2' })).status, 200);
  assert.equal((await other('GET', `/cards/${part}`)).status, 404);

  // A search finds the same as the board shows.
  const found = async (who: typeof call) => ((await who('GET', '/search?board=' + own.id)).data as SearchHit[]).map((h) => h.title).sort();
  const shown = async (who: typeof call) => ((await who('GET', `/boards/${own.id}`)).data as BoardDetail).cards.map((c) => c.title).sort();
  assert.deepEqual(await found(mate), await shown(mate));
  assert.deepEqual(await found(mate), ['묶음', '부분 2', '비밀 2']);
  assert.deepEqual(await found(other), []);
});

test('search ignores spacing, reads file names, and takes conditions', async () => {
  const { app, client, call, boardId, doing, add } = await withBoard();
  const a = await add('결제 오류 재현');
  const b = await add('배너 시안', doing.id);
  const c = await add('이상 태그 정리');
  const find = async (params: Record<string, string>) =>
    ((await call('GET', `/search?${new URLSearchParams(params)}`)).data as SearchHit[]).map((h) => h.title);

  assert.deepEqual(await find({ q: '결제오류' }), ['결제 오류 재현']);
  assert.deepEqual(await find({ q: '상태' }), [], 'short words must stand together');

  const cookie = (await app.request('/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin),
  })).headers.get('set-cookie')!.split(';')[0];
  await app.request(`/api/cards/${b.id}/files?name=${encodeURIComponent('겨울 프로모션.pdf')}`, { method: 'POST', headers: { 'x-mira': '1', cookie }, body: 'x' });
  const [hit] = (await call('GET', `/search?q=${encodeURIComponent('프로모션')}`)).data as SearchHit[];
  assert.deepEqual([hit.title, hit.excerpt], ['배너 시안', { from: 'file', text: '겨울 프로모션.pdf' }]);

  const { token } = (await call('POST', '/invites')).data;
  await client()('POST', `/invites/${token}`, { ...member, name: '박준호' });
  const jun = ((await call('GET', '/users')).data as { id: number; name: string }[]).find((u) => u.name === '박준호')!.id;
  await call('PATCH', `/cards/${a.id}`, { assigneeId: jun, dueDate: '2026-03-01' });
  await call('PATCH', `/cards/${b.id}`, { assigneeId: jun, dueDate: '2026-03-09' });
  await call('PATCH', `/cards/${c.id}`, { assigneeId: (await call('GET', '/me')).data.user.id });

  assert.deepEqual(await find({ q: '@준호' }), ['결제 오류 재현', '배너 시안'], 'the most pressing first');
  assert.deepEqual(await find({ q: '@준호 배너' }), ['배너 시안']);
  assert.deepEqual(await find({ q: '@나' }), ['이상 태그 정리']);
  assert.deepEqual(await find({ q: '@없는사람' }), []);
  assert.deepEqual(await find({ stage: 'doing' }), ['배너 시안']);
  assert.deepEqual(await find({ stage: 'todo', assignee: String(jun) }), ['결제 오류 재현']);
  assert.deepEqual(await find({ due: 'overdue', today: '2026-03-05' }), ['결제 오류 재현']);
  assert.deepEqual(await find({ due: 'week', today: '2026-03-05' }), ['배너 시안']);
  assert.deepEqual(await find({ due: 'none', board: String(boardId) }), ['이상 태그 정리']);
  assert.deepEqual(await find({ board: '999' }), []);
  assert.deepEqual(await find({}), []);
});

test('the AI writes what the whole team reads in the language of the team, which the 슈퍼관리자 chooses', async () => {
  const { call, client, requests, close } = await fakeLlm((request, res) => {
    if (request.input) return res.writeHead(404).end('{}');
    const system = request.messages[0].content as string;
    const text = system.includes('## What this board does') ? '## Rules and decisions\n- Corners are 4px (#1)' : system.includes('## 이 보드가 하는 일') ? '## 정해진 규칙과 결정\n- 모서리는 4px (#1)' : '- 뽑은 내용';
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  const boardId = (await call('POST', '/boards', { name: 'Product', isPublic: true })).data.id;
  const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  await call('POST', `/boards/${boardId}/cards`, { columnId, title: 'Button shape', description: toRichText('Corners are 4px', []) });
  const guide = async () => (await call('GET', `/boards/${boardId}/guide`)).data as Guide;
  const runNow = async () => {
    assert.equal((await call('POST', '/batch/run', { boardId })).status, 202);
    while ((await guide()).isRunning) await new Promise((done) => setTimeout(done, 10));
  };
  // Set up without a language: Korean, as servers were before, and the prompts as they were.
  assert.equal((await call('GET', '/ai/server')).data.language, 'ko');
  await runNow();
  assert.match((await guide()).ai!.text, /^## 정해진 규칙과 결정/);
  assert.ok(!requests.at(-1).messages[0].content.includes('Response language'));

  assert.equal((await (await joiner(client, call)(member)).call('PUT', '/ai/language', { language: 'en' })).status, 403);
  assert.equal((await call('PUT', '/ai/language', { language: 'xx' })).status, 400);
  assert.equal((await call('PUT', '/ai/language', { language: 'en' })).data.language, 'en');
  // Written again in English, though no card changed: its headings in English too.
  await runNow();
  assert.match((await guide()).ai!.text, /^## Rules and decisions\n- Corners are 4px/);
  assert.match(requests.at(-1).messages[0].content, /Response language: English[\s\S]*Write in English, and the headings exactly as given above\.$/);
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'feature' && e.detail === 'aiLanguage en'));
  close();

  // A server set up in English starts so.
  const en = setup();
  const other = en.client();
  await other('POST', '/setup', { ...admin, language: 'en' });
  assert.equal((await other('GET', '/ai/server')).data.language, 'en');
});

test('the AI writes a guide for a board from all of its cards, on record for admins', async () => {
  let mode: 'good' | 'broken' | 'rambling' = 'good';
  const { call, client, requests, close } = await fakeLlm((request, res) => {
    if (request.input) return res.writeHead(404).end('{}');
    if (mode === 'broken') return res.writeHead(500).end('{"error":"out of memory"}');
    const isPart = !request.messages[0].content.includes('## 이 보드가 하는 일');
    const text = mode === 'rambling' ? '분석할 내용:\n## 이 보드가 하는 일' : isPart ? '- 뽑은 내용' : '## 정해진 규칙과 결정\n- 모서리는 4px (#1)';
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  // Of the guide, and not Mira answering in a comment.
  const asked = () => requests.filter((r) => r.messages && !r.messages[0].content.includes('당신의 이름은'));
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  const add = async (title: string, text: string) =>
    (await call('POST', `/boards/${boardId}/cards`, { columnId, title, description: toRichText(text, []) })).data.id as number;
  const guide = async () => (await call('GET', `/boards/${boardId}/guide`)).data as Guide;
  const history = async () => (await call('GET', '/batch')).data as { schedule: string; runs: BatchRun[] };
  const runNow = async () => {
    assert.equal((await call('POST', '/batch/run', { boardId })).status, 202);
    while ((await guide()).isRunning) await new Promise((done) => setTimeout(done, 10));
  };

  assert.deepEqual(await guide(), { text: null, plain: '', updatedBy: null, updatedAt: null, ai: null, isRunning: false });
  assert.equal((await call('POST', '/batch/run', { boardId })).status, 400, 'there is nothing to read');

  const card = await add('버튼 모양', '모서리는 4px로 통일');
  await call('POST', `/cards/${card}/comments`, { body: '합의했습니다' });
  // What the AI said in comments, and what was asked of it, are no rules of the board.
  await call('POST', '/agents', { name: 'Mira' });
  await call('POST', `/cards/${card}/comments`, { body: '@Mira 이거 정리해줘' });
  await call('PATCH', `/boards/${boardId}/guide`, { text: toRichText('제목은 짧게', []) });
  await runNow();
  assert.equal(asked().length, 1);
  assert.match(asked()[0].messages[1].content, /#1 버튼 모양\n본문: 모서리는 4px로 통일\n댓글 관리자: 합의했습니다[^]*제목은 짧게/);
  assert.doesNotMatch(asked()[0].messages[1].content, /8px|정리해줘/);
  const now = await guide();
  assert.deepEqual([now.plain, now.ai!.text, now.ai!.cards], ['제목은 짧게', '## 정해진 규칙과 결정\n- 모서리는 4px (#1)', 1]);

  // More than fits in one request is read in parts.
  // A card is read up to 500 characters of its body: a little more than fits in one request.
  const many = Math.ceil((PROMPT_LIMIT * 1.2) / 520);
  for (let i = 0; i < many; i++) await add(`긴 카드 ${i}`, '가'.repeat(700));
  const before = asked().length;
  await runNow();
  assert.equal(asked().length - before, 3, 'two parts, and the whole');
  assert.ok(asked().every((r) => r.messages[0].content.length + r.messages[1].content.length <= PROMPT_LIMIT));
  assert.equal((await guide()).ai!.cards, many + 1);

  // An answer about how to answer is asked for again, and never kept.
  mode = 'rambling';
  await runNow();
  assert.equal(asked().length - before, 3 + 5);
  assert.equal((await guide()).ai!.text, '## 정해진 규칙과 결정\n- 모서리는 4px (#1)');

  mode = 'broken';
  await runNow();
  assert.equal((await guide()).ai!.cards, many + 1, 'a failure leaves the last guide in place');
  const { runs, schedule } = await history();
  assert.equal(schedule, 'daily');
  assert.deepEqual(runs.map((r) => [r.status, r.cards, r.boardName]), [['failed', null, '제품'], ['failed', null, '제품'], ['done', many + 1, '제품'], ['done', 1, '제품']]);
  assert.match(runs[0].error!, /out of memory/);
  assert.equal(runs[3].result, '## 정해진 규칙과 결정\n- 모서리는 4px (#1)');

  await call('PATCH', '/batch', { schedule: 'weekly' });
  await call('DELETE', `/boards/${boardId}`);
  const after = await history();
  assert.deepEqual([after.schedule, after.runs.length, after.runs[0].boardId, after.runs[0].boardName], ['weekly', 4, null, '제품'], 'the record outlives the board');

  const { token } = (await call('POST', '/invites')).data;
  const other = client();
  await other('POST', `/invites/${token}`, member);
  assert.deepEqual([(await other('GET', '/ai/models')).status, (await other('PATCH', '/ai/models', { chosen: null })).status], [403, 403]);
  assert.deepEqual([(await other('GET', '/batch')).status, (await other('POST', '/batch/run', {})).status, (await other('PATCH', '/batch', { schedule: 'off' })).status], [403, 403, 403]);
  close();
});

test('search finds cards by meaning while the model is there', async () => {
  // Each topic is a direction of its own.
  const topics = [/결제|돈/, /느리|로딩/, /휴가|연차/];
  let isUp = true;
  const { call, requests, close } = await fakeLlm((request, res) => {
    // As LM Studio answers for a model it does not have.
    if (!isUp) return res.writeHead(404).end('{"error":"model not found"}');
    const data = (request.input as string[]).map((text, index) => ({ index, embedding: [...topics.map((t) => Number(t.test(text))), 0.2] }));
    res.end(JSON.stringify({ data: data.reverse() }));
  });
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  const add = async (title: string) => (await call('POST', `/boards/${boardId}/cards`, { columnId, title })).data.id as number;
  const similar = async (q: string, more = {}) => (await call('GET', `/search/similar?${new URLSearchParams({ q, ...more })}`)).data as SearchHit[];
  const settle = () => new Promise((done) => setTimeout(done, 1700));

  const pay = await add('결제 실패');
  const page = await add('첫 화면');
  await call('POST', `/cards/${page}/comments`, { body: '로딩이 길다' });
  await settle();
  assert.deepEqual((await similar('돈이 안 빠져요'))!.map((h) => [h.title, h.excerpt]), [['결제 실패', null]]);
  assert.deepEqual((await similar('느리다'))!.map((h) => [h.title, h.excerpt]), [['첫 화면', { from: 'comment', text: '로딩이 길다' }]]);
  assert.deepEqual(await similar('결제'), [], 'what the words find is not repeated');
  assert.deepEqual(await similar('돈 문제', { stage: 'done' }), []);

  const before = requests.length;
  await call('PATCH', `/cards/${pay}`, { title: '휴가 양식', priority: 'high' });
  await settle();
  assert.deepEqual(requests.slice(before).flatMap((r) => r.input), ['휴가 양식'], 'only what changed is read again');
  assert.deepEqual((await similar('연차 서류'))!.map((h) => h.title), ['휴가 양식']);
  await call('DELETE', `/cards/${pay}`);
  assert.deepEqual(await similar('연차 서류'), []);

  isUp = false;
  assert.deepEqual(await similar('처음 묻는 말'), { unavailable: 'model' });
  close();
});

test('subtasks are cards inside a card, one level deep', async () => {
  const { call, boardId, board, todo, doing, add, titles } = await withBoard();
  const [a, b] = [await add('A'), await add('B')];
  const addTo = (parentId: number, title: string, columnId = todo.id) =>
    call('POST', `/boards/${boardId}/cards`, { columnId, title, parentId });
  const subtasks = async (parentId: number) => (await board()).cards.filter((c) => c.parentId === parentId).map((c) => c.title);
  const top = async (columnId: number) =>
    (await board()).cards.filter((c) => c.columnId === columnId && c.parentId === null).map((c) => c.title);

  const one = (await addTo(a.id, 'a1', doing.id)).data;
  const two = (await addTo(a.id, 'a2')).data;
  assert.equal(one.number, 3, 'numbered like any card');
  assert.deepEqual(await subtasks(a.id), ['a1', 'a2'], 'in their own order, whatever their status');
  assert.equal((await addTo(one.id, 'x')).status, 400);
  assert.equal((await addTo(999, 'x')).status, 404);
  assert.equal((await board()).cards.length, 4);

  await call('POST', `/cards/${one.id}/move`, { columnId: todo.id });
  await call('POST', `/cards/${b.id}/move`, { columnId: todo.id, beforeId: a.id });
  assert.deepEqual(await subtasks(a.id), ['a1', 'a2']);
  assert.deepEqual(await top(todo.id), ['B', 'A']);

  const setParent = async (id: number, parentId: number | null) => (await call('PATCH', `/cards/${id}`, { parentId })).status;
  assert.equal(await setParent(a.id, b.id), 400, 'a card with subtasks stays a card');
  assert.equal(await setParent(b.id, b.id), 400);
  assert.equal(await setParent(b.id, one.id), 400);
  assert.equal(await setParent(b.id, a.id), 200);
  assert.deepEqual(await subtasks(a.id), ['a1', 'a2', 'B']);
  assert.equal(await setParent(one.id, null), 200);
  assert.deepEqual(await top(todo.id), ['A', 'a1']);
  const other = (await call('POST', '/boards', { name: '다른 보드', isPublic: true })).data.id;
  const column = ((await call('GET', `/boards/${other}`)).data as BoardDetail).columns[0].id;
  const far = (await call('POST', `/boards/${other}/cards`, { columnId: column, title: 'far' })).data.id;
  assert.equal(await setParent(far, a.id), 400, 'both are on one board');

  const me = (await call('GET', '/me')).data.user.id;
  // A card is first of who makes it. Once A is no one's, its subtasks that are mine tell what they are part of.
  await call('PATCH', `/cards/${a.id}`, { assigneeId: null });
  assert.deepEqual((await boardOf(call)).cards.filter((h) => h.from?.parentTitle).map((h) => [h.title, h.assigneeId, h.from?.parentTitle]), [['B', me, 'A'], ['a2', me, 'A']]);
  assert.equal(((await call('GET', '/search?q=a1')).data as SearchHit[])[0].parentTitle, null);

  await call('POST', `/cards/${two.id}/move`, { columnId: doing.id });
  await call('DELETE', `/cards/${a.id}`);
  assert.deepEqual(await titles(doing.id), [], 'subtasks go with their card');
  assert.deepEqual((await board()).cards.map((c) => c.title), ['a1']);
});

test('people are told when they are mentioned or given a card', async () => {
  const people = [{ name: '박준' }, { name: '박준호' }, { name: 'A.B' }];
  const names = (text: string) => findMentions(text, people).map((m) => m.people[0].name);
  assert.deepEqual(names('@박준호님, @박준 확인은@A.B'), ['박준호', '박준', 'A.B']);
  assert.deepEqual(names('mail@A.B @@박준 @AxB 박준호'), []);

  const { client, call, add, boardId, todo } = await withBoard();
  const join = async (name: string, email: string) => {
    const who = client();
    await who('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name, email, password: 'password-2' });
    return { who, id: (await who('GET', '/me')).data.user.id as number };
  };
  const { who: jun, id: junId } = await join('박준호', 'jun@example.com');
  const { who: min, id: minId } = await join('민', 'min@example.com');
  const notices = async (who: typeof call) => (await who('GET', '/notices')).data as Notice[];
  const seen = async (who: typeof call) => (await notices(who)).map((n) => `${n.kind}:${n.text}${n.isRead ? ' (read)' : ''}`);
  const card = await add('A');
  const write = (text: string) => call('PATCH', `/cards/${card.id}`, { description: toRichText(text, []) });

  const comment = (await call('POST', `/cards/${card.id}/comments`, { body: '@박준호 @관리자 봐 주세요' })).data.id;
  assert.deepEqual(await seen(jun), ['comment:@박준호 @관리자 봐 주세요']);
  assert.deepEqual([await seen(call), await seen(min)], [[], []], 'not oneself, nor others');

  await write('첫 줄\n@박준호 이것');
  await write('첫 줄\n@박준호 이것도 부탁');
  assert.deepEqual((await seen(jun))[0], 'body:@박준호 이것도 부탁', 'one notice that reads as the body does now');
  assert.equal((await seen(jun)).length, 2);
  assert.equal((await jun('POST', '/notices/read', { cardId: card.id })).status, 200);
  await write('첫 줄\n@박준호 이것도 부탁해요');
  assert.ok((await notices(jun)).every((n) => n.isRead), 'saving again does not repeat it');
  await write('@박준호 이것도\n@박준호 새 부탁\n@민 안녕');
  assert.deepEqual((await seen(jun))[0], 'body:@박준호 새 부탁');
  assert.deepEqual(await seen(min), ['body:@민 안녕']);
  await write('@박준호 이것도');
  assert.deepEqual(await seen(min), [], 'taken back before it was read');

  await call('PATCH', `/cards/${card.id}`, { assigneeId: minId });
  await min('PATCH', `/cards/${card.id}`, { assigneeId: minId, title: 'A2' });
  assert.deepEqual((await notices(min)).map((n) => [n.kind, n.cardTitle, n.cardNumber]), [['assigned', 'A2', 1]]);
  await call('PATCH', `/cards/${card.id}`, { assigneeId: junId });
  assert.deepEqual(await seen(min), []);
  await jun('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: 'B', assigneeId: minId, description: toRichText('@민 해 줘', []) });
  assert.deepEqual((await seen(min)).sort(), ['assigned:', 'body:@민 해 줘']);

  const [last, first] = await notices(min);
  await jun('POST', '/notices/read', { id: last.id });
  assert.ok((await notices(min)).every((n) => !n.isRead), "someone else's is left alone");
  await min('POST', '/notices/read', { id: last.id });
  assert.deepEqual((await notices(min)).map((n) => [n.id, n.isRead]), [[last.id, true], [first.id, false]]);
  await min('POST', '/notices/read', {});
  assert.ok((await notices(min)).every((n) => n.isRead));
  assert.ok((await notices(jun)).some((n) => !n.isRead), "only one's own");

  // The answer to a request, and then the answer to that. Who never asked hears nothing.
  const read = () => Promise.all([call, jun, min].map((who) => who('POST', '/notices/read', {})));
  const news = async (who: typeof call) => (await seen(who)).filter((t) => !t.endsWith('(read)'));
  await read();
  await jun('POST', `/cards/${card.id}/comments`, { body: '봤습니다' });
  assert.deepEqual([await news(call), await news(jun), await news(min)], [['reply:봤습니다'], [], []]);
  await call('POST', `/cards/${card.id}/comments`, { body: '고맙습니다' });
  assert.deepEqual(await news(jun), ['reply:고맙습니다']);
  await read();
  await jun('POST', `/cards/${card.id}/comments`, { body: '@관리자 하나 더요' });
  assert.deepEqual(await news(call), ['comment:@관리자 하나 더요'], 'told once');

  await call('DELETE', `/comments/${comment}`);
  assert.ok(!(await notices(jun)).some((n) => n.kind === 'comment'));
  await call('DELETE', `/cards/${card.id}`);
  assert.deepEqual(await seen(jun), []);
});

test('what was said stays to do after its card is opened, until it is confirmed or answered', async () => {
  const { client, call, add } = await withBoard();
  const jun = client();
  await jun('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: '박준호', email: 'jun@example.com', password: 'password-2' });
  const state = async () => ((await jun('GET', '/notices')).data as Notice[]).map((n) => `${n.cardTitle}:${n.isRead ? 'read' : 'new'}${n.isDone ? ',done' : ''}`);
  const [a, b, c] = [await add('A'), await add('B'), await add('C')];
  for (const card of [a, b, c]) await call('POST', `/cards/${card.id}/comments`, { body: '@박준호 봐 주세요' });
  assert.deepEqual(await state(), ['C:new', 'B:new', 'A:new']);

  for (const card of [a, b, c]) await jun('POST', '/notices/read', { cardId: card.id });
  assert.deepEqual(await state(), ['C:read', 'B:read', 'A:read'], 'opened, not done');
  await jun('POST', `/cards/${a.id}/comments`, { body: '했습니다' });
  await jun('POST', '/notices/read', { cardId: b.id, isDone: true });
  assert.deepEqual(await state(), ['C:read', 'B:read,done', 'A:read,done']);

  await call('POST', `/cards/${c.id}/comments`, { body: '@박준호 하나 더' });
  await jun('POST', '/notices/read', { isDone: true });
  assert.ok((await state()).every((s) => s.endsWith('read,done')));
});

test('files are attached to cards, served safely and deleted with them', async () => {
  const { app, client, filesDir, call, boardId, board, add } = await withBoard();
  const [a, b] = [await add('A'), await add('B')];
  const cookie = (await app.request('/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin),
  })).headers.get('set-cookie')!.split(';')[0];
  const upload = async (card: number, name: string, type: string, body: BodyInit | null, headers = {}) => {
    const res = await app.request(`/api/cards/${card}/files?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: { 'x-mira': '1', cookie, 'content-type': type, ...headers }, body,
    });
    return { status: res.status, data: (await res.json()) as any };
  };
  const open = (id: string, as = cookie) => app.request(`/api/files/${id}`, { headers: { cookie: as } });
  const detail = async (id: number) => (await call('GET', `/cards/${id}`)).data as CardDetail;

  const bytes = new Uint8Array(2 * 1024 * 1024).map((_, i) => i % 251); // more than other requests may have
  const picture = (await upload(a.id, '화면 (1).png'.normalize('NFD'), 'image/png', bytes)).data;
  assert.deepEqual([picture.name, picture.type, picture.size], ['화면 (1).png', 'image/png', bytes.length]);
  const res = await open(picture.id);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('content-disposition'), `inline; filename*=UTF-8''%ED%99%94%EB%A9%B4%20%281%29.png`);
  assert.equal((await open(picture.id, '')).status, 401);
  assert.equal((await open('../mira.db')).status, 404);

  const page = (await upload(a.id, '../../x.html', 'text/html', '<script>alert(1)</script>')).data;
  assert.equal(page.name, '....x.html');
  const served = await open(page.id);
  assert.equal(served.headers.get('content-type'), 'application/octet-stream', 'never runs as one of our pages');
  assert.match(served.headers.get('content-disposition')!, /^attachment/);
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  const drawing = (await upload(a.id, 'x.svg', 'image/svg+xml', '<svg/>')).data;
  assert.match((await open(drawing.id)).headers.get('content-disposition')!, /^attachment/);

  assert.equal((await upload(a.id, 'big', '', 'x', { 'content-length': String(200 * 1024 * 1024) })).status, 413);
  const endless = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(8 * 1024 * 1024)) });
  const unannounced = await app.request(
    new Request(`http://localhost/api/cards/${a.id}/files?name=big`, { method: 'POST', headers: { 'x-mira': '1', cookie }, body: endless, duplex: 'half' } as RequestInit),
  );
  assert.equal(unannounced.status, 413);
  assert.equal((await upload(999, 'x', '', 'x')).status, 404);
  assert.equal((await upload(a.id, '', '', null)).data.name, '파일');
  assert.equal(readdirSync(filesDir).length, 4, 'failed uploads leave nothing behind');
  assert.deepEqual((await board()).cards.map((c) => c.fileCount), [4, 0]);
  assert.deepEqual((await detail(a.id)).files.map((f) => f.name), ['화면 (1).png', '....x.html', 'x.svg', '파일']);

  const image = { type: 'image', attrs: { file: picture.id, name: 'x' } };
  const words = { type: 'paragraph', content: [{ type: 'text', text: '글' }] };
  await call('PATCH', `/cards/${a.id}`, { description: { type: 'doc', content: [words, { type: 'blockquote', content: [image] }, image] } });
  assert.equal((await call('DELETE', `/files/${picture.id}`)).status, 200);
  assert.deepEqual((await detail(a.id)).description, { type: 'doc', content: [words, { type: 'blockquote', content: [{ type: 'paragraph' }] }] });
  assert.equal((await open(picture.id)).status, 404);
  assert.equal(readdirSync(filesDir).length, 3);

  const child = (await call('POST', `/boards/${boardId}/cards`, { columnId: (await board()).columns[0].id, title: 'C', parentId: a.id })).data;
  await upload(child.id, 'c', '', 'x');
  await upload(b.id, 'b', '', 'x');
  await call('DELETE', `/cards/${a.id}`);
  assert.equal(readdirSync(filesDir).length, 5, 'kept while the card is in the trash');
  await call('DELETE', `/trash/${(await call('GET', `/boards/${boardId}/trash`)).data[0].id}`);
  assert.equal(readdirSync(filesDir).length, 1, 'also the files of subtasks');
  writeFileSync(join(filesDir, 'abc.part'), '');
  writeFileSync(join(filesDir, 'lost'), '');
  createApp(openDb(':memory:'), filesDir);
  assert.equal(readdirSync(filesDir).length, 0, 'leftovers go when the server starts');
  assert.equal((await client()('POST', `/cards/${b.id}/files`)).status, 401);
});

test('a card remembers since when it has a due date', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  const { call, board, add } = await withBoard();
  const { id } = await add('A');
  const set = async (patch: object) => {
    await call('PATCH', `/cards/${id}`, patch);
    t.mock.timers.tick(86_400_000);
    return (await board()).cards[0].dueFrom;
  };
  assert.equal(await set({ title: 'B' }), null);
  assert.equal(await set({ dueDate: '2026-02-05' }), '2026-01-02T00:00:00.000Z');
  assert.equal(await set({ dueDate: '2026-03-05' }), '2026-01-02T00:00:00.000Z');
  assert.equal(await set({ title: 'C' }), '2026-01-02T00:00:00.000Z');
  assert.equal(await set({ dueDate: null }), null);
  assert.equal(await set({ dueDate: '2026-03-05' }), '2026-01-06T00:00:00.000Z');
});

test('people have a picture of their own', async () => {
  const { app, client, filesDir, call } = await withBoard();
  const cookie = (await app.request('/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin),
  })).headers.get('set-cookie')!.split(';')[0];
  const send = async (body: BodyInit, as = cookie) =>
    (await app.request('/api/me/image', { method: 'POST', headers: { 'x-mira': '1', cookie: as }, body })).status;
  const image = async () => (await call('GET', '/users')).data[0].image as string | null;
  const jpeg = (last: number) => new Uint8Array([0xff, 0xd8, 0xff, last]);

  assert.equal(await image(), null);
  assert.equal(await send('<svg onload="alert(1)"/>'), 400);
  assert.equal(await send(new Uint8Array(2 * 1024 * 1024).fill(0xff)), 400);
  assert.equal(await send(jpeg(1), ''), 401);
  assert.equal(await send(jpeg(1)), 201);
  const first = (await image())!;
  assert.equal((await call('GET', '/me')).data.user.image, first);
  const shown = await app.request(`/api/images/${first}`, { headers: { cookie } });
  assert.equal(shown.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await shown.arrayBuffer()), jpeg(1));
  assert.equal((await client()('GET', `/images/${first}`)).status, 401);
  assert.equal((await call('GET', `/files/${first}`)).status, 404);

  assert.equal(await send(jpeg(2)), 201);
  assert.notEqual(await image(), first);
  assert.deepEqual(readdirSync(filesDir), [await image()], 'the old one is gone');
  assert.equal((await call('GET', `/images/${first}`)).status, 404);
  assert.equal((await call('DELETE', '/me/image')).status, 200);
  assert.equal(await image(), null);
  assert.deepEqual(readdirSync(filesDir), []);
});

test('earlier bodies of a card can be read and restored', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  const { client, call, add, boardId, todo } = await withBoard();
  const invite = (await call('POST', '/invites')).data;
  const mate = client();
  assert.equal((await mate('POST', `/invites/${invite.token}`, member)).status, 200);
  const mateId = (await mate('GET', '/me')).data.user.id;
  // Two people may write it: who it is given to, and who has the card it is part of.
  const { id: parentId } = await add('P');
  const { id } = (await call('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: 'A', parentId, assigneeId: mateId })).data;
  const doc = (text: string, ...more: object[]) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...more] });
  const write = (description: object | null, as = call) => as('PATCH', `/cards/${id}`, { description });
  const versions = async () => (await call('GET', `/cards/${id}/versions`)).data as Version[];
  const bodies = async () => Promise.all((await versions()).map(async (v) => (await call('GET', `/versions/${v.id}`)).data.description));
  const now = async () => ((await call('GET', `/cards/${id}`)).data as CardDetail).description;
  const minutes = (n: number) => t.mock.timers.tick(n * 60_000);

  await call('PATCH', `/cards/${id}`, { title: 'B' });
  assert.deepEqual(await versions(), [], 'only the body counts');
  await write(doc('하나'));
  minutes(5);
  await write(doc('하나 둘'));
  await write(doc('하나 둘'));
  assert.deepEqual(await bodies(), [doc('하나 둘')], 'writing in one go is one version');
  minutes(6);
  await write(doc('하나 둘 셋'));
  await write(doc('넷'), mate);
  assert.deepEqual(await bodies(), [doc('넷'), doc('하나 둘 셋'), doc('하나 둘')], 'time and other people start a new one');
  const [theirs, mine] = await versions();
  assert.notEqual(theirs.userId, mine.userId);
  assert.equal(mine.savedAt, '2026-01-01T00:11:00.000Z');

  const long = doc('긴 글입니다. '.repeat(20));
  await write(long, mate);
  await write(null, mate);
  assert.deepEqual((await bodies()).slice(0, 2), [null, long], 'nor is a large loss part of one');
  await write(long, mate);
  assert.deepEqual((await bodies()).slice(0, 2), [long, doc('하나 둘 셋')], 'undoing it leaves no trace');

  await write(doc('짧은 글이지만 있던 글'), mate);
  await write(null, mate);
  assert.deepEqual((await bodies()).slice(0, 2), [null, doc('짧은 글이지만 있던 글')], 'a short text counts, too');
  await write(doc('짧은 글이지만 있던 글'), mate);
  await write(long, mate);

  assert.equal((await call('POST', `/versions/${mine.id}/restore`)).status, 200);
  assert.deepEqual(await now(), doc('하나 둘 셋'));
  assert.deepEqual((await bodies()).slice(0, 2), [doc('하나 둘 셋'), long], 'what was replaced is kept');
  assert.equal((await call('POST', `/versions/${(await versions())[1].id}/restore`)).status, 200);
  assert.deepEqual(await now(), long);

  await write(doc('그림', { type: 'image', attrs: { file: 'gone', name: 'x' } }), mate);
  assert.deepEqual((await bodies())[0], doc('그림'), 'without pictures that are gone');
  for (let i = 0; i < 60; i++) await write(doc(`${i}`), i % 2 ? call : mate);
  assert.equal((await versions()).length, 50);
  const last = (await versions())[0].id;
  assert.equal((await client()('GET', `/versions/${last}`)).status, 401);
  await call('DELETE', `/cards/${id}`);
  assert.equal((await call('GET', `/versions/${last}`)).status, 404);
});

test('a body from before versions were kept is the first version', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')));
  const headers: Record<string, string> = { 'x-mira': '1' };
  const call = async (method: string, path: string, body?: object) => {
    const res = await app.request(`/api${path}`, { method, headers, body: body && JSON.stringify(body) });
    headers.cookie ??= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return (await res.json()) as any;
  };
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: 'B', isPublic: true })).id;
  const columnId = (await call('GET', `/boards/${boardId}`)).columns[0].id;
  const { id } = await call('POST', `/boards/${boardId}/cards`, { columnId, title: 'A', description: toRichText('옛 글', []) });
  db.exec('DELETE FROM card_versions');
  await call('PATCH', `/cards/${id}`, { description: toRichText('새 글', []) });
  const versions = (await call('GET', `/cards/${id}/versions`)) as Version[];
  assert.deepEqual(versions.map((v) => v.userId), [1, null]);
  assert.deepEqual((await call('GET', `/versions/${versions[1].id}`)).description, toRichText('옛 글', []));
});

const step = (id: number, days: number, after: number[] = [], more: Partial<Step> = {}): Step => ({ id, title: `S${id}`, note: '', assigneeId: null, days, after, ...more });

test('the critical path is the longest chain of steps', () => {
  const steps = [step(1, 1), step(2, 5), step(3, 2, [1, 2]), step(4, 1, [1]), step(5, 2, [3])];
  const { slots, days } = plan(steps);
  assert.equal(days, 9);
  assert.deepEqual(steps.filter((s) => slots.get(s.id)!.isCritical).map((s) => s.id), [2, 3, 5]);
  assert.deepEqual([slots.get(3)!.start, slots.get(3)!.end, slots.get(4)!.start], [5, 7, 1]);
  assert.deepEqual(plan([]).days, 0);

  assert.deepEqual(inOrder([step(1, 1, [3]), step(2, 1), step(3, 1)])!.map((s) => s.id), [2, 3, 1]);
  assert.equal(inOrder([step(1, 1, [2]), step(2, 1, [1])]), null);
  assert.deepEqual(withoutDetours([step(1, 1), step(2, 1, [1]), step(3, 1, [1, 2])]).map((s) => s.after), [[], [1], [2]]);

  // 2026-01-02 is a Friday.
  assert.deepEqual([0, 1, 5, 6].map((n) => workday('2026-01-02', n)), ['2026-01-02', '2026-01-05', '2026-01-09', '2026-01-12']);
  assert.equal(workday('2026-01-03', 0), '2026-01-05');
});

test('public holidays are no working days, and some are made up for', () => {
  const madeUp = (year: number) => [...holidaysOf(year)].filter(([, name]) => name === '대체공휴일').map(([date]) => date.slice(5)).toSorted();
  // As announced for 2027: 24 days, 7 of them instead of others. Memorial Day on a Sunday is not made up for.
  assert.deepEqual(madeUp(2027), ['02-09', '05-03', '07-19', '08-16', '10-04', '10-11', '12-27']);
  assert.equal(holidaysOf(2027).size, 24);
  assert.deepEqual(madeUp(2026), ['03-02', '05-25', '08-17', '10-05']);
  assert.deepEqual(madeUp(2028), ['10-05'], 'two on one day');
  assert.equal(holidayOn('2028-10-03'), '개천절, 추석');
  assert.deepEqual(madeUp(2039).slice(0, 3), ['01-26', '05-02', '05-03'], 'two in a row');
  assert.equal(holidayOn('2041-03-01'), '삼일절', 'without the lunar ones');

  assert.equal(workday('2026-12-24', 1), '2026-12-28');
  assert.equal(workday('2026-12-25', 0), '2026-12-28');
  assert.equal(shiftDate('2027-02-10', -1), '2027-02-05');
  assert.equal(daysApart('2026-12-24', '2026-12-28'), 1);
  assert.equal(workdays('2026-12-24', '2026-12-28'), 2);
});

test('a step can be taken off the critical path, where it is in the flow', () => {
  const line = [step(1, 2), step(2, 1, [1]), step(3, 3, [2]), step(4, 1, [3])];
  // All in one line: all of it is the critical path.
  assert.deepEqual([...plan(line).slots.values()].map((s) => [s.slack, s.isCritical]), [[0, true], [0, true], [0, true], [0, true]]);
  const relaxed = withSlack(line, 2)!;
  assert.deepEqual(relaxed.map((s) => [s.id, s.after, s.together]), [[1, [], undefined], [2, [1], undefined], [3, [2], [2]], [4, [3], undefined]], 'the flow stays as it was');
  assert.deepEqual(relaxed.map((s) => plan(relaxed).slots.get(s.id)!.slack), [0, 3, 0, 0]);
  assert.deepEqual(relaxed.map((s) => plan(relaxed).slots.get(s.id)!.isCritical), [true, false, true, true]);
  assert.equal(plan(relaxed).days, 6);
  // Nothing takes as long as these, or comes after the last.
  assert.equal(withSlack([step(1, 1), step(2, 5, [1]), step(3, 1, [2])], 2), null);
  assert.equal(withSlack(line, 4), null);
  const tied = withSlack([step(1, 2), step(2, 2), step(3, 1, [1, 2]), step(4, 1, [3])], 1)!;
  assert.deepEqual(tied.find((s) => s.id === 3)!.together, [1]);
  assert.equal(plan(tied).slots.get(1)!.slack, 2);

  // And back again.
  assert.deepEqual(withoutSlack(relaxed, 2), line);
  assert.equal(withoutSlack(line, 2), line);
  const two = [step(1, 5), step(2, 3, [1]), step(3, 3, [1]), step(4, 2), step(5, 1, [2, 3, 4])];
  const raised = withoutSlack(two, 4);
  assert.deepEqual(raised.filter((s) => plan(raised).slots.get(s.id)!.slack), []);
  assert.equal(plan(raised).days, 11);
});

test('a step begins together with one before it, waiting only for what that one waits for', () => {
  const steps: Step[] = [step(1, 2), step(2, 4, [1]), { ...step(3, 1, [2]), together: [2] }, step(4, 2, [3])];
  const { slots, days } = plan(steps);
  assert.deepEqual([...slots.values()].map((s) => [s.start, s.end, s.slack]), [[0, 2, 0], [2, 6, 0], [2, 3, 1], [3, 5, 1]]);
  assert.equal(days, 6, 'the long one in the middle sets the end, and so is critical');
  // Taking out the one it began together with, it begins together with what that one waited for.
  const chain: Step[] = [step(1, 1), { ...step(2, 1, [1]), together: [1] }, { ...step(3, 1, [2]), together: [2] }];
  assert.deepEqual(withoutStep(chain, 2).map((s) => [s.id, s.after, s.together]), [[1, [], undefined], [3, [1], [1]]]);
  assert.deepEqual(withoutStep(steps, 3).find((s) => s.id === 4), step(4, 2, [2]), 'waiting for an end, it waits for that end');
  // A link that waits for an end is not the same as one by way of a step begun together.
  const kept: Step[] = [step(1, 3), { ...step(2, 1, [1]), together: [1] }, step(3, 1, [1, 2])];
  assert.deepEqual(withoutDetours(kept).find((s) => s.id === 3)!.after, [1, 2]);
  const loose: Step[] = [step(1, 3), step(2, 1, [1]), { ...step(3, 1, [1, 2]), together: [1] }];
  assert.deepEqual(withoutDetours(loose).find((s) => s.id === 3), step(3, 1, [2]));
  // The dates of a process: what begins together does not move with the end of the one before it.
  assert.deepEqual([...shiftsAfter([{ ...steps[0], dueDate: '2027-01-05', isDone: false }, { ...steps[1], dueDate: '2027-01-11', isDone: false }, { ...steps[2], dueDate: '2027-01-06', isDone: false }], 2, '2027-01-08')], []);
});

test('what the AI calls side work gets time to spare', () => {
  const { steps } = readAnswer('답: 만들었습니다.\n1 | 초안 | 핵심 | | 3 | - |\n2 | 표지 준비 | 일반 | | 1 | 1 |\n3 | 수정 | 핵심 | | 2 | 2 |\n4 | 제출 | 핵심 | | 1 | 3 |', [], [], () => false);
  assert.deepEqual(steps.map((s) => [s.title, s.days, s.after, s.together]), [['초안', 3, [], undefined], ['표지 준비', 1, [1], undefined], ['수정', 2, [2], [2]], ['제출', 1, [3], undefined]], 'the flow stays as the AI wrote it');
  assert.match(toTable(steps, []), /^2 \| 표지 준비 \| 일반 \|/m);

  const edit = (kinds: string[]) => readAnswer(`답: 바꿨습니다.\n${toTable(steps, []).split('\n').map((l, i) => l.replace(/핵심|일반/, kinds[i])).join('\n')}`, [], steps, () => false);
  const raised = edit(['핵심', '핵심', '핵심', '핵심']);
  assert.deepEqual(raised.steps.map((s) => [s.after, s.together]), [[[], undefined], [[1], undefined], [[2], undefined], [[3], undefined]], 'in one line again');
  assert.deepEqual(edit(['핵심', '일반', '핵심', '핵심']).steps, steps, 'what begins together stays so');
  const stuck = edit(['핵심', '일반', '일반', '핵심']);
  assert.match(stuck.reply, /'수정' 단계는 .*여유를 만들 수 없습니다/);
});

test('process tables by the AI are read with care', () => {
  const people = ['한지우', '김서연', '박준호'].map((name, i): User => ({ id: i + 1, name, email: '', role: 'member', active: true, image: null, isAgent: false, hasOtp: false, invitedBy: null, isGuest: false }));
  const read = (answer: string, words = '', before: Step[] = []) => readAnswer(answer, people, before, assignable(words, people[0]));
  const table = `답: 만들었습니다.
1 | 계정 발급 | 한지우 | 1 | - | 계정을 만듭니다.
2 | 장비 준비 | 박준호님 | 0 | - |
3 | 교육 | 인사팀 | 2일 | 1,2,9 | 교육합니다.`;
  const { reply, steps } = read(table, '계정은 내가 하고 장비는 준호가');
  assert.equal(reply, '만들었습니다.');
  assert.deepEqual(steps, [
    { id: 1, title: '계정 발급', note: '계정을 만듭니다.', assigneeId: 1, days: 1, after: [] },
    { id: 2, title: '장비 준비', note: '', assigneeId: 3, days: 1, after: [] },
    { id: 3, title: '교육', note: '교육합니다.', assigneeId: null, days: 2, after: [1, 2] },
  ]);
  assert.deepEqual(read(table).steps.map((s) => s.assigneeId), [null, null, null], 'nobody was named');
  assert.deepEqual(read(table, '담당자는 알아서 정해 줘').steps.map((s) => s.assigneeId), [1, 3, null]);
  assert.deepEqual(read(table, '', steps).steps.map((s) => s.assigneeId), [1, 3, null], 'those from before stay');
  assert.equal(read('1 | 계정 발급 |  | 1 | - |', '', steps).steps[0].note, '계정을 만듭니다.');
  const asMarkdown = '| 번호 | 단계 이름 | 담당자 | 일수 | 선행 | 할 일 |\n|---|---|---|---|---|---|\n| 1 | A | | 2 | 3 | |\n| 2 | B | | 1 | 1 | |\n| 3 | C | | 1 | 2 | |';
  assert.deepEqual(read(asMarkdown).steps.map((s) => [s.title, s.after]), [['C', []], ['A', [3]], ['B', [1]]], 'a circle is opened');
  assert.deepEqual(read('답: 장비가 있어야 교육할 수 있습니다.'), { reply: '장비가 있어야 교육할 수 있습니다.', steps: [] });
  assert.equal(toTable(steps, people).split('\n')[2], '3 | 교육 | 핵심 |  | 2 | 1,2 | 교육합니다.');
});

test('working days between two dates', () => {
  for (const n of [1, 2, 5, 6, 11]) assert.equal(workdays('2026-01-08', workday('2026-01-08', n - 1)), n);
  assert.equal(workdays('2026-01-09', '2026-01-11'), 1, 'until a Sunday');
  assert.equal(workdays('2026-01-09', '2026-01-01'), 1);
});

test('a process may make a private board, for who makes it and who does its steps', async () => {
  const { client, call } = await withBoard();
  const join = async (who: object) => {
    const c = client();
    await c('POST', `/invites/${(await call('POST', '/invites')).data.token}`, who);
    return { call: c, id: (await c('GET', '/me')).data.user.id as number };
  };
  const mate = await join(member);
  const other = await join({ name: '다른 팀원', email: 'other@example.com', password: 'password-7' });
  const { id } = (await call('POST', '/processes', { name: '인사 평가' })).data;
  assert.equal((await call('PATCH', `/processes/${id}`, { steps: [step(1, 1, [], { assigneeId: mate.id })] })).status, 200);
  const { boardId } = (await call('POST', `/processes/${id}/run`, { name: '2026 평가', startDate: '2026-01-05', isPublic: false })).data;
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).board.isPublic, false);
  assert.equal((await mate.call('GET', `/boards/${boardId}`)).status, 200, 'who does a step');
  assert.equal((await other.call('GET', `/boards/${boardId}`)).status, 404, 'nobody else');
  // Private is what a new board, a board of documents and a process are unless said otherwise.
  const { id: again } = (await call('POST', '/processes', { name: '분기 점검' })).data;
  await call('PATCH', `/processes/${again}`, { steps: [step(1, 1, [], { assigneeId: mate.id })] });
  const { boardId: run } = (await call('POST', `/processes/${again}/run`, { name: '1분기', startDate: '2026-01-05' })).data;
  const tasks = (await call('POST', '/boards', { name: '새 칸반' })).data.id as number;
  const docs = (await call('POST', '/boards', { name: '새 문서', kind: 'docs' })).data.id as number;
  for (const made of [run, tasks, docs]) {
    assert.equal(((await call('GET', `/boards/${made}`)).data as BoardDetail).board.isPublic, false);
    assert.equal((await other.call('GET', `/boards/${made}`)).status, 404);
  }
  assert.equal((await mate.call('GET', `/boards/${run}`)).status, 200, 'who does a step of the process');
});

test('new processes and templates use the same creation roles as new boards', async (t) => {
  const { client, call, boardId, db, app } = await withBoard();
  const invite = await call('POST', '/invites', { role: 'member' });
  const mate = client();
  await mate('POST', '/invites/' + invite.data.token, member);
  const id = (await mate('GET', '/me')).data.user.id;
  assert.equal((await mate('POST', '/boards', { name: '차단', isPublic: true })).status, 403);
  assert.equal((await mate('POST', '/processes', { name: '차단' })).status, 403);
  const process = await call('POST', '/processes', { name: '권한 검사' });
  assert.equal(process.status, 201);
  await call('PATCH', '/processes/' + process.data.id, { steps: [step(1, 1)], isRepeated: true });
  const runPath = '/processes/' + process.data.id + '/run';
  for (const target of [null, boardId]) {
    assert.equal((await mate('POST', runPath, { name: '차단', startDate: '2026-12-17', boardId: target })).status, 403);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM process_runs').get()?.count, 0);
  await call('PATCH', '/users/' + id, { role: 'admin' });
  assert.equal((await mate('POST', '/boards', { name: '허용', isPublic: true })).status, 201);
  const mine = await mate('POST', '/processes', { name: '허용' });
  assert.equal(mine.status, 201);
  await mate('PATCH', '/processes/' + mine.data.id, { steps: [step(1, 1)], boardId, repeat: { every: 'day', on: 1 } });
  assert.equal((await mate('POST', runPath, { name: '허용', startDate: '2026-12-17', boardId })).status, 201);
  await call('PATCH', '/users/' + id, { role: 'member' });
  assert.equal((await mate('POST', runPath, { name: '강등 후 차단', startDate: '2026-12-17', boardId })).status, 403);
  db.prepare('UPDATE processes SET next_run=? WHERE id=?').run('2026-12-17', mine.data.id);
  const before = db.prepare('SELECT COUNT(*) AS count FROM process_runs').get()?.count;
  const errors: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => errors.push(args));
  app.repeats.runDue('2026-12-17');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM process_runs').get()?.count, before);
  assert.equal(errors.length, 1, '권한을 잃은 사용자의 자동 생성도 차단합니다.');
});

test('a process becomes cards that wait for each other', async () => {
  const { client, call, boardId, board } = await withBoard();
  await asAdmin(call, client);
  const invite = (await call('POST', '/invites')).data;
  const mate = client();
  await mate('POST', `/invites/${invite.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const { id } = (await call('POST', '/processes', { name: '온보딩' })).data;
  const list = async () => ((await call('GET', '/processes')).data as Process[])[0];
  const save = (patch: object) => call('PATCH', `/processes/${id}`, patch);
  const start = (name = '1회차') => call('POST', `/processes/${id}/run`, { name, startDate: '2026-01-02', isPublic: true });
  const news = async () => ((await mate('GET', '/notices')).data as Notice[]).filter((n) => !n.isRead).map((n) => [n.kind, n.cardTitle]);

  assert.equal((await start()).status, 400, 'no steps');
  assert.equal((await save({ steps: [step(1, 1, [2]), step(2, 1, [1])] })).status, 400);
  assert.equal((await save({ steps: [step(1, 1, [7])] })).status, 400);
  assert.equal((await save({ steps: [step(1, 1), step(1, 1)] })).status, 400);
  const steps = [step(3, 2, [1, 2], { assigneeId: mateId }), step(1, 1, [], { note: '만든다', assigneeId: mateId }), step(2, 5), step(4, 1, [3], { assigneeId: 999 })];
  assert.equal((await save({ steps })).status, 200);
  assert.deepEqual((await list()).steps.map((s) => s.id), [1, 2, 3, 4]);

  const { id: runId, boardId: own } = (await start()).data;
  assert.notEqual(own, boardId);
  assert.equal((await board()).cards.length, 0);
  const ownBoard = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  assert.equal((await ownBoard()).board.name, '1회차');
  const [todo, doing, { id: doneId }] = (await ownBoard()).columns;
  const cards = async () => (await ownBoard()).cards.filter((c) => c.process).sort((a, b) => a.process!.step - b.process!.step);
  const [a, b, c, d] = await cards();
  assert.deepEqual([a, b, c, d].map((x) => [x.title, x.dueDate, x.process!.isCritical, x.assigneeId, x.columnId]), [
    ['S1', '2026-01-02', false, mateId, todo.id],
    ['S2', '2026-01-08', true, null, todo.id],
    ['S3', '2026-01-12', true, mateId, todo.id],
    ['S4', '2026-01-13', true, null, todo.id],
  ]);
  assert.deepEqual(c.process, { runId, name: '1회차', step: 3, total: 4, isCritical: true, slack: 0, planned: { from: '2026-01-09', to: '2026-01-12' } });
  assert.deepEqual([a.after, c.after, d.after], [[], [a.id, b.id], [c.id]]);
  assert.equal(c.dueFrom, '2026-01-09T00:00:00');
  assert.deepEqual(((await call('GET', `/cards/${a.id}`)).data as CardDetail).description, toRichText('만든다', []));
  assert.deepEqual(await news(), [['assigned', 'S1']], 'only of what can start');

  // Only who a card is given to moves it on. Who started the process gives the steps that are no one's.
  const me = (await call('GET', '/me')).data.user.id;
  assert.equal((await call('POST', `/cards/${b.id}/move`, { columnId: doing.id })).status, 403, 'no one has it yet');
  await call('PATCH', `/cards/${b.id}`, { assigneeId: me });
  const move = (card: Card, columnId: number) => (card.assigneeId === mateId ? mate : call)('POST', `/cards/${card.id}/move`, { columnId });
  const waits = async () => {
    const { cards, columns } = await boardOf(mate);
    return cards.filter((h) => stageOf(columns, h.columnId) !== 'done').map((h) => [h.title, h.process?.step, h.from!.waitsFor.map((w) => w.title)]);
  };
  assert.deepEqual(await waits(), [['S1', 1, []], ['S3', 3, ['S1', 'S2']]]);
  for (const column of [doing.id, doneId]) {
    const refused = await move(c, column);
    assert.equal(refused.status, 409);
    assert.match(refused.data.error, /앞 단계를 먼저 완료.*S1.*S2/);
  }
  assert.equal((await move(c, todo.id)).status, 200, 'within the first column');
  assert.equal((await move(a, doing.id)).status, 200);
  await move(a, doneId);
  assert.equal((await move(c, doing.id)).status, 409, 'S2 is not done');
  assert.deepEqual(await news(), [], 'S1 is done, and so is what its notice asked');
  await move(b, doneId);
  assert.deepEqual(await waits(), [['S3', 3, []]]);
  assert.equal((await move(c, doing.id)).status, 200);
  assert.deepEqual(await news(), [['ready', 'S3']], 'both are done');
  await move(b, todo.id);
  assert.deepEqual(await news(), [], 'taken back');
  assert.equal((await move(c, doneId)).status, 409, 'started, but cannot be done before S2');
  assert.equal((await move(c, todo.id)).status, 200, 'back to the start');
  const { cards: total, done } = (await list()).runs[0];
  assert.deepEqual([total, done], [4, 1]);

  await call('DELETE', `/cards/${b.id}`);
  assert.deepEqual(await news(), [['ready', 'S3']], 'what it waited for is gone');
  await call('DELETE', `/cards/${c.id}`);
  assert.deepEqual((await cards()).map((x) => x.after), [[], [a.id]], 'the chain is closed again');

  assert.equal((await start()).status, 409);
  await save({ isRepeated: true, name: '새 온보딩' });
  const { boardId: second } = (await start('2회차')).data;
  assert.notEqual(second, own, 'every time another board');
  assert.deepEqual((await list()).runs.map((r) => [r.name, r.cards, r.boardId]), [['2회차', 4, second], ['1회차', 2, own]]);
  await call('PATCH', `/boards/${second}`, { name: '이몽룡' });
  assert.equal((await list()).runs[0].name, '이몽룡', 'named like its board');
  await call('DELETE', `/boards/${second}`);
  assert.deepEqual((await list()).runs.map((r) => r.name), ['1회차']);
  await call('DELETE', `/processes/${id}`);
  assert.equal((await cards()).length, 2, 'cards outlive the template');
});

test('the process of a board can be changed while it is carried out', async () => {
  const { client, call, boardId } = await withBoard();
  const invite = (await call('POST', '/invites')).data;
  const mate = client();
  await mate('POST', `/invites/${invite.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const { id } = (await call('POST', '/processes', { name: '온보딩' })).data;
  const me = (await call('GET', '/me')).data.user.id;
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1, [], { assigneeId: me }), step(2, 2, [1], { assigneeId: mateId }), step(3, 1, [2], { assigneeId: me })] });
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: '1회차', startDate: '2026-01-05', isPublic: true })).data; // a Monday
  const data = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const cards = async () => (await data()).cards.filter((c) => c.process).sort((a, b) => a.process!.step - b.process!.step);
  const show = async () => {
    const list = await cards();
    return list.map((c) => `${c.title}<${c.after.map((x) => list.find((y) => y.id === x)!.title).join()} ${c.dueDate!.slice(8)}${c.process!.isCritical ? '!' : ''}`);
  };
  const news = async () => ((await mate('GET', '/notices')).data as Notice[]).filter((n) => !n.isRead).map((n) => [n.kind, n.cardTitle]);
  const change = (steps: object[], remove: number[] = []) => call('POST', `/boards/${own}/process`, { steps, remove });
  const [a, b, c] = await cards();
  assert.deepEqual(await show(), ['S1< 05!', 'S2<S1 07!', 'S3<S2 08!']);

  assert.equal((await change([{ id: a.id }, { id: b.id, days: 4 }, { id: c.id }])).status, 200);
  assert.deepEqual(await show(), ['S1< 05!', 'S2<S1 09!', 'S3<S2 12!'], 'later ones move along, over the weekend');
  await call('PATCH', `/cards/${a.id}`, { dueDate: '2026-01-06' });
  assert.deepEqual(await show(), ['S1< 06!', 'S2<S1 12!', 'S3<S2 13!'], 'what comes after moves as well');
  const added = await change([{ id: a.id }, { id: -1, title: '장비', note: '산다', days: 1, after: [a.id] }, { id: b.id }, { id: c.id, after: [b.id, -1] }]);
  assert.equal(added.status, 200);
  assert.deepEqual(await show(), ['S1< 06!', '장비<S1 07', 'S2<S1 12!', 'S3<S2,장비 13!'], 'dates that the change does not concern stay as they are');
  const made = (await cards())[1];
  assert.equal(made.id, added.data.id);
  assert.equal(made.number, 4);
  assert.deepEqual(made.process, { runId: a.process!.runId, name: '1회차', step: 2, total: 4, isCritical: false, slack: 3, planned: { from: '2026-01-07', to: '2026-01-07' } });
  assert.deepEqual((await data()).cards.map((x) => x.title), ['S1', '장비', 'S2', 'S3'], 'in the column as well');

  assert.equal((await change([{ id: a.id, after: [c.id] }])).status, 400, 'a circle');
  assert.equal((await change([{ id: -1 }, { id: -1 }])).status, 400);
  assert.equal((await call('POST', `/boards/${boardId}/process`, { steps: [], remove: [] })).status, 404);
  assert.equal((await show()).length, 4);

  assert.deepEqual(await news(), []);
  await change([{ id: b.id, after: [], title: '교육' }]);
  assert.deepEqual(await news(), [['ready', '교육']], 'nothing is left to wait for');
  await change([{ id: b.id, after: [a.id] }]);
  assert.deepEqual(await news(), [], 'taken back');
  const done = (await data()).columns.find((k) => k.isDone)!.id;
  await call('POST', `/cards/${a.id}/move`, { columnId: done });
  const before = (await cards())[0].dueDate;
  await change([{ id: made.id, after: [] }, { id: a.id, after: [made.id] }]);
  assert.equal((await cards()).find((x) => x.id === a.id)!.dueDate, before, 'what is done keeps its date');
  await change([], [made.id, 999]);
  assert.deepEqual((await cards()).map((x) => [x.title, x.process!.step, x.process!.total]), [['S1', 1, 3], ['교육', 2, 3], ['S3', 3, 3]]);
  await call('DELETE', `/cards/${b.id}`);
  assert.deepEqual((await cards()).map((x) => [x.title, x.process!.step, x.process!.total, x.after]), [['S1', 1, 2, []], ['S3', 2, 2, [a.id]]], 'the same as deleting the card');
  assert.equal(((await call('GET', '/processes')).data as Process[])[0].steps.length, 3, 'the template stays as it is');
});

test('a step that begins together with another one waits only for what that one waits for', async () => {
  const { call } = await withBoard();
  const { id } = (await call('POST', '/processes', { name: 'P' })).data;
  const me = (await call('GET', '/me')).data.user.id;
  // 1, then 2; 3 begins together with 2, and 4 waits for 3.
  const template = [step(1, 1), step(2, 4, [1]), { ...step(3, 1, [2]), together: [2, 9] }, step(4, 1, [3])].map((s) => ({ ...s, assigneeId: me }));
  assert.equal((await call('PATCH', `/processes/${id}`, { steps: template })).status, 200);
  assert.deepEqual(((await call('GET', '/processes')).data as Process[])[0].steps[2].together, [2], 'only of those it comes after');
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: 'R', startDate: '2026-01-05', isPublic: true })).data; // a Monday
  const data = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const cards = async () => (await data()).cards.sort((x, y) => x.process!.step - y.process!.step);
  const [a, b, c, d] = await cards();
  assert.deepEqual([a, b, c, d].map((x) => [x.title, x.after, x.together, x.dueFrom?.slice(5, 10), x.dueDate?.slice(5), x.process!.isCritical, x.process!.slack]), [
    ['S1', [], undefined, '01-05', '01-05', true, 0],
    ['S2', [a.id], undefined, '01-06', '01-09', true, 0],
    ['S3', [b.id], [b.id], '01-06', '01-06', false, 2],
    ['S4', [c.id], undefined, '01-07', '01-07', false, 2],
  ]);
  const waitsFor = (x: Card, board: BoardDetail) => unfinishedBefore(board.cards.find((y) => y.id === x.id)!, board).map((w) => w.title);
  let board = await data();
  assert.deepEqual([b, c, d].map((x) => waitsFor(x, board)), [['S1'], ['S1'], ['S3']], 'not for S2, but for what S2 waits for');
  const done = board.columns.find((k) => k.isDone)!.id;
  assert.equal((await call('POST', `/cards/${c.id}/move`, { columnId: done })).status, 409, 'S1 is not done');
  assert.equal((await call('POST', `/cards/${a.id}/move`, { columnId: done })).status, 200);
  assert.equal((await call('POST', `/cards/${c.id}/move`, { columnId: done })).status, 200, 'S2 is not done, and need not be');
  board = await data();
  assert.deepEqual([b, d].map((x) => waitsFor(x, board)), [[], []]);

  // Back to waiting for the end of S2.
  assert.equal((await call('POST', `/boards/${own}/process`, { steps: [{ id: c.id, together: [] }], remove: [] })).status, 200);
  board = await data();
  assert.deepEqual([board.cards.find((x) => x.id === c.id)!.together, waitsFor(d, board)], [undefined, []]);
});

test('when the due date of a step changes, the later steps follow', async () => {
  const { call } = await withBoard();
  const { id } = (await call('POST', '/processes', { name: 'P' })).data;
  const me = (await call('GET', '/me')).data.user.id; // who runs the process has the steps
  // 1 and 2 at the same time, 3 after both, 4 after 3
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1), step(2, 3), step(3, 2, [1, 2]), step(4, 1, [3])].map((s) => ({ ...s, assigneeId: me })) });
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: 'R', startDate: '2026-01-05', isPublic: true })).data; // a Monday
  const data = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const cards = async () => (await data()).cards.sort((x, y) => x.process!.step - y.process!.step);
  const show = async () => (await cards()).map((c) => `${c.dueFrom!.slice(8, 10)}-${c.dueDate?.slice(8)}`);
  const [a, b, c, d] = await cards();
  const set = async (card: { id: number }, dueDate: string | null) => (await call('PATCH', `/cards/${card.id}`, { dueDate })).data.shifted;
  assert.deepEqual(await show(), ['05-05', '05-07', '08-09', '12-12']);
  assert.equal(await set(a, '2026-01-06'), 0, 'the other one still takes longer');
  assert.equal(await set(b, '2026-01-08'), 2);
  assert.deepEqual(await show(), ['05-06', '05-08', '09-12', '13-13'], 'over the weekend');
  assert.equal(await set(b, '2026-01-07'), 2);
  assert.deepEqual(await show(), ['05-06', '05-07', '08-09', '12-12'], 'and back');
  await set(d, '2026-01-14');
  assert.equal(await set(c, '2026-01-12'), 1);
  assert.deepEqual(await show(), ['05-06', '05-07', '08-12', '13-15'], 'time that someone has added stays');
  assert.equal(await set(b, '2026-01-07'), 0, 'nothing new');
  const done = (await data()).columns.find((k) => k.isDone)!.id;
  for (const x of [a, b, c]) await call('POST', `/cards/${x.id}/move`, { columnId: done });
  assert.equal(await set(b, '2026-01-09'), 0, 'what is done keeps its date, and what comes after it too');
  assert.equal(await set(c, null), 0);
  assert.equal(await set(c, '2026-01-20'), 0);
});

test('a step of a process can be given its own first and last day', async () => {
  const { call } = await withBoard();
  const { id } = (await call('POST', '/processes', { name: 'P' })).data;
  const me = (await call('GET', '/me')).data.user.id; // who runs the process has the steps
  // 2 and 3 at the same time after 1, and 4 after both
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1), step(2, 4, [1]), step(3, 1, [1]), step(4, 1, [2, 3])].map((s) => ({ ...s, assigneeId: me })) });
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: 'R', startDate: '2026-01-05', isPublic: true })).data; // a Monday
  const data = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const cards = async () => (await data()).cards.sort((x, y) => x.process!.step - y.process!.step);
  const show = async () => (await cards()).map((c) => `${c.dueFrom!.slice(8, 10)}-${c.dueDate!.slice(8)}${c.process!.slack ? `+${c.process!.slack}` : ''}`).join(' ');
  const [a, b, c, d] = await cards();
  const set = (card: { id: number }, change: object) => call('POST', `/boards/${own}/process`, { steps: [a, b, c, d].map((x) => ({ id: x.id, ...(x.id === card.id && change) })), remove: [] });
  assert.equal(await show(), '05-05 06-09 06-06+3 12-12');

  await set(c, { from: '2026-01-07', to: '2026-01-08' });
  assert.equal(await show(), '05-05 06-09 07-08+1 12-12', 'within the time to spare: nothing else moves, and less is left');
  await set(b, { to: '2026-01-12' });
  assert.equal(await show(), '05-05 06-12 07-08+2 13-13', 'a later end moves what comes after it');
  await set(b, { from: '2026-01-07' });
  assert.equal(await show(), '05-05 07-12 07-08+2 13-13', 'a later beginning only makes it shorter');
  await set(a, { from: '2026-01-06', to: '2026-01-06' });
  assert.equal(await show(), '06-06 08-13 08-09+2 14-14', 'the time between them stays');
  await set(a, { days: 2 });
  assert.equal(await show(), '06-07 09-14 09-12+2 15-15', 'also when only the days change');
  await set(d, { from: '2026-01-19' });
  assert.equal(await show(), '06-07 09-14 09-12+2 19-19', 'a beginning after the end moves all of it');
  await set(d, { after: [c.id] });
  assert.equal(await show(), '06-07 09-14 09-12+1 13-13+1', 'after another step it comes right behind that');
  await set(b, { from: '2026-01-10', to: '2026-01-11' });
  assert.match(await show(), /10-11/, 'a weekend, when someone wants that');

  const { columns } = await data();
  await call('PATCH', `/cards/${d.id}`, { dueFrom: '2026-01-15' });
  assert.match(await show(), / 15-15$/, 'from the card');
  await call('PATCH', `/cards/${d.id}`, { dueDate: '2026-01-14' });
  assert.match(await show(), / 14-14$/, 'it does not begin after its end');
  await set(a, { start: '2026-01-06' });
  assert.equal((await cards())[0].startDate, null, 'it has not begun');
  await call('POST', `/cards/${a.id}/move`, { columnId: columns[1].id });
  await set(a, { from: '2026-01-05', to: '2026-01-07', start: '2026-01-05' });
  assert.equal((await cards())[0].startDate, '2026-01-05');
  assert.equal((await set(a, { from: 'morgen' })).status, 400);
});

test('a card moves to another board with all that belongs to it', async () => {
  const { call, boardId, board, doing, add } = await withBoard();
  const a = await add('가', doing.id);
  const sub = (await call('POST', `/boards/${boardId}/cards`, { columnId: doing.id, title: '하위', parentId: a.id })).data;
  const label = async (b: number, name: string) => (await call('POST', `/boards/${b}/labels`, { name, color: 'red' })).data.id;
  const other = (await call('POST', '/boards', { name: '다른 보드', isPublic: true })).data.id;
  await call('PATCH', `/cards/${a.id}`, { labelIds: [await label(boardId, '급함'), await label(boardId, '새로')] });
  const urgent = await label(other, '급함');
  await call('POST', `/cards/${a.id}/comments`, { body: '댓글' });
  const there = async () => (await call('GET', `/boards/${other}`)).data as BoardDetail;
  await call('POST', `/boards/${other}/cards`, { columnId: (await there()).columns[0].id, title: '먼저' });

  assert.equal((await call('POST', `/cards/${a.id}/board`, { boardId })).status, 400);
  assert.equal((await call('POST', `/cards/${a.id}/board`, { boardId: 999 })).status, 404);
  const moved = await call('POST', `/cards/${a.id}/board`, { boardId: other });
  assert.deepEqual(moved.data, { id: a.id, boardId: other, number: 2 });
  assert.equal((await board()).cards.length, 0);
  const { cards, labels, columns } = await there();
  const card = cards.find((x) => x.id === a.id)!;
  assert.equal(card.columnId, columns[1].id, 'in progress there as well');
  assert.equal(card.commentCount, 1);
  assert.deepEqual(labels.map((l) => l.name), ['급함', '새로']);
  assert.ok(card.labelIds.includes(urgent) && card.labelIds.length === 2);
  assert.deepEqual(cards.filter((x) => x.parentId === a.id).map((x) => [x.id, x.number]), [[sub.id, 3]]);

  await call('POST', `/cards/${sub.id}/board`, { boardId });
  assert.deepEqual((await board()).cards.map((x) => [x.title, x.parentId]), [['하위', null]], 'a card of its own');
  const { id } = (await call('POST', '/processes', { name: 'P' })).data;
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1)] });
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: 'P', startDate: '2026-01-05', isPublic: true })).data;
  const [s1] = ((await call('GET', `/boards/${own}`)).data as BoardDetail).cards;
  assert.equal((await call('POST', `/cards/${s1.id}/board`, { boardId })).status, 400);
});

test('moving a step changes what it waits for', () => {
  const links = (steps: Pick<Step, 'id' | 'after'>[]) => steps.map((s) => `${s.id}<${s.after.join()}`).join(' ');
  const of = (...after: number[][]) => after.map((a, i) => ({ id: i + 1, after: a }));
  const chain = of([], [1], [2], [3]);
  assert.equal(links(moveStep(chain, 3, { beside: 2, isLeft: false })), '1< 2<1 3<1 4<2,3', 'at the same time');
  assert.equal(links(moveStep(chain, 3, { beside: 2, isLeft: true })), '1< 3<1 2<1 4<2,3');
  assert.equal(links(moveStep(chain, 4, { above: [1], below: [2] })), '1< 4<1 2<4 3<2', 'between');
  assert.equal(links(moveStep(chain, 3, { above: [], below: [1] })), '3< 1<3 2<1 4<2', 'first');
  assert.equal(links(moveStep(chain, 1, { above: [4], below: [] })), '2< 3<2 4<3 1<4', 'last');
  const fork = of([], [1], [1], [2, 3]);
  assert.equal(links(moveStep(fork, 3, { above: [2], below: [4] })), '1< 2<1 3<2 4<3', 'one after the other');
  assert.equal(links(moveStep(fork, 4, { above: [1], below: [2, 3] })), '1< 4<1 2<4 3<4');
  assert.deepEqual(moveStep(fork, 4, { beside: 9, isLeft: false }), fork, 'the other step is gone');
  const loose = of([], [], []);
  assert.equal(links(moveStep(loose, 3, { above: [1, 2], below: [] })), '1< 2< 3<1,2');
});

test('the list of boards counts open cards and tells the boards of processes', async () => {
  const { call, boardId, board, add } = await withBoard();
  const counts = async () => {
    const b = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.id === boardId)!;
    return [b.openCards, b.isProcess];
  };
  assert.deepEqual(await counts(), [0, false]);
  await add('A');
  await add('B');
  assert.deepEqual(await counts(), [2, false]);
  const { id } = (await board()).cards.find((c) => c.title === 'A')!;
  await call('POST', `/cards/${id}/move`, { columnId: (await board()).columns.find((c) => c.isDone)!.id });
  assert.deepEqual(await counts(), [1, false]);

  // Deleting the board of a process leaves its template, which can then be used again.
  const { id: pid } = (await call('POST', '/processes', { name: '온보딩' })).data;
  await call('PATCH', `/processes/${pid}`, { steps: [{ id: 1, title: '서류', note: '', assigneeId: null, days: 1, after: [] }] });
  const start = () => call('POST', `/processes/${pid}/run`, { name: '온보딩', startDate: '2026-01-02', isPublic: true });
  const own = (await start()).data.boardId;
  const made = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.id === own)!;
  assert.deepEqual([made.isProcess, made.cards, made.openCards], [true, 1, 1]);
  assert.equal((await start()).status, 409);
  await call('DELETE', `/boards/${own}`);
  assert.equal((await start()).status, 201);
});

test('every board has 할 일, 진행 중 and 완료, which nobody changes', async () => {
  const { call, boardId, board, todo, doing } = await withBoard();
  const columns = async () => (await board()).columns.map((c) => [c.name, c.isDone]);
  assert.deepEqual(await columns(), [['할 일', false], ['진행 중', false], ['완료', true]]);
  for (const [method, path, body] of [
    ['POST', `/boards/${boardId}/columns`, { name: '검토' }], ['PATCH', `/columns/${todo.id}`, { name: '대기' }], ['PATCH', `/columns/${todo.id}`, { color: 'red' }],
    ['PATCH', `/columns/${doing.id}`, { isDone: true }], ['POST', `/columns/${doing.id}/move`, { direction: -1 }], ['DELETE', `/columns/${doing.id}`, undefined],
  ] as const) {
    assert.equal((await call(method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.deepEqual(await columns(), [['할 일', false], ['진행 중', false], ['완료', true]]);
  assert.equal((await call('DELETE', `/boards/${boardId}`)).status, 200);
  assert.equal((await call('GET', `/boards/${boardId}`)).status, 404);
});

test('boards that were made from a process still know it after processes became templates', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 12);
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (1, 'A', 'a@example.com', '', 'admin', '');
    INSERT INTO boards (id, name, created_by, created_at) VALUES (1, 'B', 1, ''), (2, 'P', 1, '');
    INSERT INTO processes (id, board_id, name, is_repeated, created_by, created_at, cards_board_id) VALUES (3, 1, 'P', 1, 1, '', 2);
    INSERT INTO process_runs (id, board_id, process_id, name, steps, start_date, started_by, created_at) VALUES (5, 2, 3, 'P', 1, '', 1, ''), (6, 2, NULL, 'Q', 1, '', 1, '');
  `);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT id, process_id FROM process_runs').all().map((r) => [r.id, r.process_id]), [[5, 3], [6, null]]);
  assert.deepEqual(db.prepare('SELECT id, name, is_repeated FROM processes').all().map((r) => [r.id, r.name, r.is_repeated]), [[3, 'P', 1]]);
  db.exec('DELETE FROM processes; DELETE FROM boards');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM process_runs').get()!.n, 0, 'the links work');
});

test('steps without days to spare are on the critical path again, also all of a line', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 33);
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (1, 'A', 'a@example.com', '', 'admin', '');
    INSERT INTO boards (id, name, created_by, created_at) VALUES (1, 'B', 1, '');
    INSERT INTO columns (id, board_id, name, position) VALUES (1, 1, 'C', 0);
    INSERT INTO process_runs (id, board_id, name, steps, start_date, started_by, created_at) VALUES (5, 1, 'P', 2, '', 1, '');
    INSERT INTO cards (board_id, column_id, number, title, position, created_by, created_at, run_id, slack, is_critical) VALUES
      (1, 1, 1, 'a', 0, 1, '', 5, 0, 0), (1, 1, 2, 'b', 1, 1, '', 5, 2, 0), (1, 1, 3, 'c', 2, 1, '', NULL, 0, 0);
  `);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT title, is_critical FROM cards ORDER BY number').all().map((r) => [r.title, r.is_critical]), [['a', 1], ['b', 0], ['c', 0]]);
});

test('cards without a priority become medium, and the others keep theirs', async () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 15);
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (1, 'A', 'a@example.com', '', 'admin', '');
    INSERT INTO boards (id, name, created_by, created_at) VALUES (1, 'B', 1, '');
    INSERT INTO columns (id, board_id, name, position) VALUES (1, 1, 'C', 0);
    INSERT INTO cards (board_id, column_id, number, title, priority, position, created_by, created_at) VALUES
      (1, 1, 1, 'a', 'none', 0, 1, ''), (1, 1, 2, 'b', 'urgent', 1, 1, ''), (1, 1, 3, 'c', 'low', 2, 1, '');
  `);
  migrate(db);
  db.exec("INSERT INTO cards (board_id, column_id, number, title, position, created_by, created_at) VALUES (1, 1, 4, 'd', 3, 1, '')");
  assert.deepEqual(db.prepare('SELECT priority FROM cards ORDER BY number').all().map((r) => r.priority), ['medium', 'urgent', 'low', 'medium']);
});

test('old descriptions and checklists are merged into the body', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 1);
  db.exec(`
    INSERT INTO users VALUES (1, 'A', 'a@example.com', '', 'admin', 1, '');
    INSERT INTO boards VALUES (1, 'B', 4, 1, '');
    INSERT INTO columns VALUES (1, 1, 'C', 0, 0), (2, 1, 'D', 0, 1), (3, 1, 'E', 1, 2), (4, 1, 'F', 1, 3), (5, 1, 'G', 0, 4);
    INSERT INTO cards (id, board_id, column_id, number, title, description, position, created_by, created_at) VALUES
      (1, 1, 1, 1, 'both', 'one' || char(10) || char(10) || 'two', 0, 1, ''),
      (2, 1, 1, 2, 'empty', '', 1, 1, '');
    INSERT INTO checklist_items (card_id, text, done) VALUES (1, 'x', 1), (1, 'y', 0);
  `);
  migrate(db);
  assert.deepEqual(
    db.prepare('SELECT color FROM columns ORDER BY id').all().map((r) => r.color),
    ['gray', 'blue', 'green', 'purple', 'orange'],
  );
  const rows = db.prepare('SELECT description, body_text, check_done, check_total FROM cards ORDER BY id').all() as any[];
  assert.deepEqual(JSON.parse(rows[0].description), {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'two' }] },
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'y' }] }] },
        ],
      },
    ],
  });
  assert.deepEqual([rows[0].check_done, rows[0].check_total], [1, 2]);
  assert.equal(rows[0].body_text, 'one\ntwo\nx\ny');
  assert.equal(rows[1].description, '');
});

/** A stand-in for LM Studio. */
test('a summary is written when someone asks, and by the batch for who looks at it when the board has changed', async () => {
  const { call, client, requests, close } = await fakeLlm((request, res) => {
    if (request.input) return res.writeHead(404).end('{}');
    const isSummary = request.messages?.[0]?.content.includes('칸반 보드를 보고');
    const text = isSummary ? '할 일이 하나 있습니다.\n- #1 버튼 모양: 모서리를 맞추는 일입니다.' : '-';
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  const asked = () => requests.filter((r) => r.messages?.[0]?.content.includes('칸반 보드를 보고'));
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  await call('POST', `/boards/${boardId}/cards`, { columnId, title: '버튼 모양', description: toRichText('모서리는 4px로 통일', []) });
  const summary = async (who = call) => (await who('GET', `/boards/${boardId}/summaries/board`)).data as StoredSummary;
  const runNow = async () => {
    const before = new Date().toISOString();
    assert.equal((await call('POST', '/summary-batch/run', {})).status, 202);
    for (;;) {
      const { last, progress } = (await call('GET', '/summary-batch')).data as { last: SummaryRun | null; progress: { done: number; total: number } | null };
      if (progress) assert.ok(progress.done <= progress.total, 'how far it has got, while it runs');
      if (last && !last.isRunning && last.startedAt >= before) {
        assert.equal(progress, null);
        return last;
      }
      await new Promise((done) => setTimeout(done, 10));
    }
  };

  // Nothing is written by looking.
  assert.deepEqual(await summary(), { text: null, factsHash: null, writtenAt: null, error: null, every: 3 });
  assert.equal(asked().length, 0);

  // What the user wrote in the browser is kept for them.
  assert.equal((await call('PUT', `/boards/${boardId}/summaries/board`, { facts: '옛 사실', text: '옛 요약' })).status, 200);
  assert.deepEqual([(await summary()).text, (await summary()).factsHash], ['옛 요약', hashOf('옛 사실')]);
  assert.equal((await call('PUT', '/boards/999/summaries/board', { facts: 'x', text: 'y' })).status, 404);
  assert.equal((await call('GET', `/boards/${boardId}/summaries/other`)).status, 404);

  // The batch writes it anew from what the board is now, as the page would tell it.
  const first = await runNow();
  assert.deepEqual([first.written, first.same, first.failed, first.error], [1, 0, 0, null]);
  assert.equal(asked().length, 1);
  assert.match(asked()[0].messages[1].content, /읽는 사람은 관리자입니다[^]*#1 버튼 모양[^]*본문: 모서리는 4px로 통일/);
  assert.equal((await summary()).text, '할 일이 하나 있습니다.\n- #1 버튼 모양: 모서리를 맞추는 일입니다.');

  // Not again while nothing has changed, and not for who never looked.
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  assert.deepEqual([(await runNow()).written, (await runNow()).same], [0, 1]);
  assert.equal(asked().length, 1);
  assert.equal((await summary(mate)).text, null, 'each has their own');
  await call('POST', `/boards/${boardId}/cards`, { columnId, title: '아이콘 정리' });
  assert.equal((await runNow()).written, 2, 'the board changed for both, and the member has now looked');
  assert.deepEqual(asked().slice(-2).map((r) => /읽는 사람은 (\S+)입니다/.exec(r.messages[1].content)![1]).toSorted(), ['관리자', '팀원']);

  // Admins choose how often.
  assert.equal((await call('PATCH', '/summary-batch', { hours: 6 })).status, 200);
  assert.equal((await summary()).every, 6);
  assert.equal((await call('PATCH', '/summary-batch', { hours: -1 })).status, 200, 'as the page is opened');
  assert.equal((await summary()).every, -1);
  assert.equal((await call('PATCH', '/summary-batch', { hours: 5 })).status, 400);
  assert.equal((await mate('GET', '/summary-batch')).status, 403);
  assert.equal((await mate('POST', '/summary-batch/run', {})).status, 403);
  assert.equal((await mate('POST', '/ai/labels/redo', {})).status, 403, 'labels are given anew by admins only');
  close();
});

test('the batch also puts the weekly report in two lines, for the board and for who looks at their own work', async () => {
  const { call, requests, close } = await fakeLlm((request, res) => {
    if (request.input) return res.writeHead(404).end('{}');
    const text = request.messages?.[0]?.content.includes('주간 보고를 짧게') ? '네, 정리했습니다.\n**이번 주:** 한 가지를 합니다.\n- 다음 주: 예정된 일이 없습니다.' : '-';
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  const asked = () => requests.filter((r) => r.messages?.[0]?.content.includes('주간 보고를 짧게'));
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
  const card = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '버튼 모양' })).data;
  await call('PATCH', `/cards/${card.id}`, { dueDate: localDay() });
  const run = async () => {
    await call('POST', '/summary-batch/run', {});
    for (;;) {
      const { last } = (await call('GET', '/summary-batch')).data as { last: SummaryRun | null };
      if (last && !last.isRunning) return last;
      await new Promise((done) => setTimeout(done, 10));
    }
  };
  for (const kind of ['weekly', 'weekly-mine']) assert.equal((await call('GET', `/boards/${boardId}/summaries/${kind}`)).data.text, null);
  assert.equal((await run()).written, 2);
  for (const kind of ['weekly', 'weekly-mine']) assert.equal((await call('GET', `/boards/${boardId}/summaries/${kind}`)).data.text, '이번 주: 한 가지를 합니다.\n다음 주: 예정된 일이 없습니다.', 'only the two lines');
  assert.deepEqual(asked().map((r) => /(\S+)의 주간 보고입니다/.exec(r.messages[1].content)![1]).toSorted(), ['관리자', '제품']);
  assert.match(asked()[0].messages[1].content, /## 이번 주 할 일 \(.+?\): 1개\n- #1 버튼 모양/);
  assert.equal((await run()).written, 0, 'not again while the tables are the same');
  close();
});

test('a conversation about a board is kept for who had it, until they start a new one', async () => {
  const { call, boardId, client } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const turns = [{ role: 'me', text: '마감 지난 일?' }, { role: 'ai', text: '#1 하나입니다.' }];
  assert.deepEqual((await call('GET', `/boards/${boardId}/chat`)).data, { turns: [] });
  assert.equal((await call('PUT', `/boards/${boardId}/chat`, { turns })).status, 200);
  assert.deepEqual((await call('GET', `/boards/${boardId}/chat`)).data, { turns });
  assert.deepEqual((await mate('GET', `/boards/${boardId}/chat`)).data, { turns: [] }, 'each has their own');
  assert.equal((await call('PUT', `/boards/${boardId}/chat`, { turns: [{ role: 'bot', text: 'x' }] })).status, 400);
  assert.equal((await call('PUT', '/boards/999/chat', { turns })).status, 404);
  assert.equal((await call('PUT', `/boards/${boardId}/chat`, { turns: [] })).status, 200);
  assert.deepEqual((await call('GET', `/boards/${boardId}/chat`)).data, { turns: [] });
});

test('an admin adds the accounts that an AI works with, apart from the people', async () => {
  const { call, client, db, add, boardId, todo } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const users = async () => (await call('GET', '/users')).data as User[];
  assert.equal((await mate('POST', '/agents', { name: 'Mira' })).status, 403, 'admins only');
  assert.equal((await call('POST', '/agents', { name: ' ' })).status, 400);
  const { id } = (await call('POST', '/agents', { name: 'Mira' })).data;
  const mira = (await users()).find((u) => u.id === id)!;
  assert.deepEqual([mira.name, mira.isAgent, mira.active, mira.role, mira.email], ['Mira', true, true, 'member', ''], 'no e-mail of its own to show');
  assert.equal((await call('POST', '/agents', { name: 'mira' })).status, 409, 'mentions would not know which');
  assert.equal((await call('POST', '/agents', { name: member.name })).status, 409, 'nor a person');
  // Nor may a person pass for it.
  assert.equal((await mate('PATCH', '/me', { name: 'MIRA' })).status, 409);
  const other = client();
  assert.equal((await other('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: 'Mira', email: 'other@example.com', password: 'password-9' })).status, 409);
  // Kept apart from the people: not through what admins do to people, and with no password to set.
  assert.equal((await call('PATCH', `/users/${id}`, { role: 'admin' })).status, 400);
  assert.equal((await call('POST', `/users/${id}/reset`)).status, 400);
  assert.equal((await call('PATCH', '/users/1', { isAgent: true })).status, 200, 'no longer a thing to mark');
  assert.equal((await users()).find((u) => u.id === 1)!.isAgent, false);
  const mateId = (await mate('GET', '/me')).data.user.id;
  assert.equal((await call('PATCH', `/agents/${mateId}`, { active: false })).status, 404, 'a person is no agent');

  assert.equal((await mate('PATCH', `/agents/${id}`, { name: 'Mina' })).status, 403);
  assert.equal((await call('PATCH', `/agents/${id}`, { name: member.name })).status, 409);
  assert.equal((await call('PATCH', `/agents/${id}`, { name: 'Mira' })).status, 200, 'its own name');
  assert.equal((await call('PATCH', `/agents/${id}`, { name: '미라' })).status, 200);
  assert.equal((await call('PATCH', `/agents/${id}`, { active: false })).status, 200);
  assert.deepEqual(((await users()).find((u) => u.id === id)!), { ...mira, name: '미라', active: false });
  await call('PATCH', `/agents/${id}`, { active: true });
  const log = ((await call('GET', '/audit')).data as AuditEntry[]).filter((e) => e.userId === id).map((e) => [e.action, e.detail]).reverse();
  assert.deepEqual(log, [['agent-add', 'Mira'], ['agent-rename', 'Mira'], ['deactivate', ''], ['activate', '']]);

  // Deleted, it goes with the comments it wrote; one that made a card stays, to be deactivated instead.
  const card = await add('답을 받은 카드');
  db.prepare('INSERT INTO comments (card_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(card.id, id, '답했습니다', '2026-12-20T00:00:00Z');
  assert.equal((await mate('DELETE', `/agents/${id}`)).status, 403);
  assert.equal((await call('DELETE', `/agents/${mateId}`)).status, 404, 'a person is no agent');
  assert.equal((await call('DELETE', `/agents/${id}`)).status, 200);
  assert.equal((await users()).some((u) => u.id === id), false);
  assert.deepEqual((await call('GET', `/cards/${card.id}`)).data.comments, []);
  assert.equal((await call('POST', '/agents', { name: '미라' })).status, 200, 'its name is free again');
  const maker = (await call('POST', '/agents', { name: '카드 만든 AI' })).data.id;
  db.prepare("INSERT INTO cards (board_id, column_id, number, title, position, created_by, created_at) VALUES (?, ?, 99, 'AI가 만든 카드', 0, ?, '2026-12-20')").run(boardId, todo.id, maker);
  assert.equal((await call('DELETE', `/agents/${maker}`)).status, 409);
  assert.ok((await users()).some((u) => u.id === maker));
  assert.ok(((await call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'agent-delete' && e.detail === '미라'));
});

test('an AI called by name in a comment answers there, as a comment of its own', async () => {
  let fails = false;
  const { call, client, requests, close } = await fakeLlm((request, res) => {
    if (fails) return res.writeHead(500).end('{}');
    const text = '- **본문**에 재현 방법이 빠져 있습니다.\n- 마감을 정해 주세요.';
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }, [{ id: 'test-model', state: 'loaded' }]);
  try {
    const mira = client(); // logged out: nobody logs in as it
    const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
    const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
    const card = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '결제 오류', description: toRichText('간헐적으로 실패합니다.', []) })).data;
    const comments = async () => ((await call('GET', `/cards/${card.id}`)).data.comments as { userId: number; body: string }[]);
    const until = async (n: number) => {
      for (let i = 0; i < 200 && (await comments()).length < n; i++) await new Promise((done) => setTimeout(done, 10));
      return comments();
    };
    const asked = () => requests.filter((r) => r.messages?.[0]?.content.includes('당신의 이름은'));

    // No agent yet: nobody to answer.
    await call('POST', `/cards/${card.id}/comments`, { body: '@Mira 보세요' });
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await comments()).length, 1);
    assert.equal(asked().length, 0);

    const miraId = (await call('POST', '/agents', { name: 'Mira' })).data.id;
    await call('POST', `/cards/${card.id}/comments`, { body: '@Mira 이 작업 검토해봐' });
    const [, , reply] = await until(3);
    assert.equal(reply.userId, miraId);
    assert.equal(reply.body, '@관리자 - 본문에 재현 방법이 빠져 있습니다.\n- 마감을 정해 주세요.');
    const [request] = asked();
    assert.match(request.messages[1].content, /# 이 카드\n- #1 결제 오류/);
    assert.match(request.messages[1].content, /## 본문\n간헐적으로 실패합니다\./);
    assert.match(request.messages[1].content, /# 질문 \(관리자님이 지금 물은 것\)\n이 작업 검토해봐$/);
    assert.match(request.messages[0].content, /당신의 이름은 Mira입니다/);
    // Asked how it stands, it says so first, in the words for where the card is now, which a small model copies.
    assert.match(request.messages[0].content, /작업 상태나 진행 상황을 물으면 첫 줄에 '아직 시작 전입니다\.'라고 쓰세요/);
    assert.doesNotMatch(request.messages[0].content, /이미 끝난 일입니다/);
    assert.match(request.messages[1].content, /# 이 카드\n- #1 결제 오류 \| 시작 전 \| 담당 관리자\(지금 물은 사람\)/);
    assert.match(request.messages[0].content, /'나\(AI\)'로 적힌 말은 당신\(AI\)이 전에 쓴 답입니다/);
    assert.match(request.messages[1].content, /## 진척\n시작 전 · 마감 없음 · 마감이 없어 일정으로는 늦었는지 알 수 없음 · 진척을 알 수 있는 하위 작업, 체크리스트, 댓글 없음\n/, 'calling it is no progress');
    assert.match(request.messages[1].content, /# 이 보드\n전체 1개 중 완료 0개, 진행 중 0개, 시작 전 1개 \(진행률 0%\)/);
    assert.match(request.messages[1].content, /## 댓글 \(0개\)[\s\S]*# 지금까지의 대화\n\[[^\]]+ \d\d:\d\d\] 관리자\(지금 물은 사람\): 보세요\n\n# 질문/, 'calling it is talking to it');
    // Who called hears of the answer.
    assert.ok(((await call('GET', '/notices')).data as { kind: string; actorId: number }[]).some((n) => n.actorId === miraId));

    // Asked again, what it said before is its own, and not what the card says.
    await call('POST', `/cards/${card.id}/comments`, { body: '@Mira 그럼 마감은?' });
    await until(5);
    const again = asked().at(-1).messages[1].content;
    assert.match(again, /# 지금까지의 대화\n\[[^\]]+ \d\d:\d\d\] 관리자\(지금 물은 사람\): 보세요\n\[[^\]]+ \d\d:\d\d\] 관리자\(지금 물은 사람\): 이 작업 검토해봐\n\[[^\]]+ \d\d:\d\d\] 나\(AI, 바로 앞의 내 답\): - 본문에 재현 방법이 빠져 있습니다\. - 마감을 정해 주세요\./, 'with when each was said');
    assert.doesNotMatch(again.split('# 지금까지의 대화')[0], /재현 방법이 빠져|검토해봐/, 'not among the comments of the card');
    assert.match(again, /# 질문 \(관리자님이 지금 물은 것\)\n그럼 마감은\?$/);

    // Its own answers, which call nobody, are not asked again; and nobody writes as it from outside.
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await comments()).length, 5);
    assert.equal(asked().length, 2);
    assert.equal((await mira('POST', `/cards/${card.id}/comments`, { body: '@Mira 메모' })).status, 401);

    // Without the model, it says so, so that nobody waits.
    fails = true;
    await call('POST', `/cards/${card.id}/comments`, { body: '@Mira 다시' });
    const all = await until(7);
    assert.match(all[6].body, /^@관리자 지금은 답할 수 없습니다/);
  } finally {
    close();
  }
});

test('an answer in a comment does not start with whom it is for, or with what was asked', () => {
  assert.equal(withoutAddress('@한지우님, 전체 진행률에 대해 여쭤보셨습니다.\n\n- 현재 7단계 중 2단계입니다.', '한지우'), '- 현재 7단계 중 2단계입니다.');
  assert.equal(withoutAddress('한지우님께서 물어보셨습니다.\n완료는 3개입니다.', '한지우'), '완료는 3개입니다.');
  assert.equal(withoutAddress('완료는 3개입니다.', '한지우'), '완료는 3개입니다.');
  assert.equal(withoutAddress('여쭤보셨습니다.', '한지우'), '여쭤보셨습니다.', 'nothing else to say');
});

async function fakeLlm(answer: (request: any, res: ServerResponse) => void, models: object[] | null = null, labelDelay?: number) {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/api/v0/models' && models) return res.end(JSON.stringify({ data: models }));
    if (req.method !== 'POST') return res.writeHead(404).end('{}');
    let text = '';
    for await (const chunk of req) text += chunk;
    requests.push(JSON.parse(text));
    answer(requests.at(-1), res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { app, client, db } = setup({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, labelDelay });
  const call = client();
  await call('POST', '/setup', admin);
  const cookie = (await app.request('/api/login', {
    method: 'POST',
    headers: { 'x-mira': '1', 'content-type': 'application/json' },
    body: JSON.stringify(admin),
  })).headers.get('set-cookie')!.split(';')[0];
  const ask = (body: object, signal?: AbortSignal) =>
    app.request('/api/ai', {
      method: 'POST',
      signal,
      headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ system: 'S', prompt: 'P', feature: 'writing', ...body }),
    });
  const lines = async (res: Response) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  const choose = async (chosen: string | null) => assert.equal((await call('PATCH', '/ai/models', { chosen })).status, 200);
  return { call, client, ask, choose, lines, requests, db, close: () => (server.closeAllConnections(), server.close()) };
}
const chunk = (delta: object, finish_reason: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;

test('AI answers are streamed, and only to people who are logged in', async () => {
  const llm = await fakeLlm(
    (_request, res) => {
      const all = Buffer.from(chunk({ reasoning_content: '음' }) + chunk({ content: '안녕' }) + chunk({}, 'stop') + 'data: [DONE]\n\n');
      // Cut in the middle of a Hangul character.
      const cut = all.indexOf(Buffer.from('안')) + 1;
      res.write(all.subarray(0, cut));
      setTimeout(() => res.end(all.subarray(cut)), 20);
    },
    [
      { id: 'embedder', type: 'embeddings', state: 'loaded' },
      { id: 'big', type: 'llm', state: 'not-loaded' },
      { id: 'small', type: 'vlm', state: 'loaded' },
    ],
  );
  try {
    assert.equal((await setup().client()('GET', '/ai/models')).status, 401);
    assert.deepEqual((await llm.call('GET', '/ai/models')).data, {
      embeds: false,
      embeddings: ['embedder'],
      embedModel: null,
      embedChosen: null,
      embedDefault: null,
      models: [{ id: 'big', loaded: false }, { id: 'small', loaded: true }],
      auto: 'small',
      needs: CONTEXT,
      chosen: null,
    });
    assert.deepEqual(await llm.lines(await llm.ask({})), [{ thought: '음' }, { text: '안녕' }, { done: true }]);
    await llm.choose('big');
    await llm.lines(await llm.ask({ model: 'small', deep: true })); // what others ask for does not count
    assert.equal((await llm.call('GET', '/ai/models')).data.chosen, 'big');
    await llm.choose('gone');
    await llm.lines(await llm.ask({}));
    await llm.choose(null);
    await llm.lines(await llm.ask({}));
    assert.deepEqual(llm.requests.map((r) => [r.model, r.reasoning_effort]), [['small', 'none'], ['big', 'high'], ['small', 'none'], ['small', 'none']]);
    assert.equal((await llm.ask({ prompt: '' })).status, 400);
  } finally {
    llm.close();
  }
});

test('the admins point the AI at LM Studio on another computer, which is checked first', async () => {
  assert.deepEqual(
    ['192.168.0.10:1234', 'http://ai.local:1234/', 'https://ai.example.com/openai/v1/', 'ftp://x', 'http://a b', 'http://x/?q=1'].map(serverUrl),
    ['http://192.168.0.10:1234/v1', 'http://ai.local:1234/v1', 'https://ai.example.com/openai/v1', null, null, null],
  );
  const llm = await fakeLlm((_request, res) => res.end(chunk({ content: '여기' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'), [{ id: 'here', type: 'llm', state: 'loaded' }]);
  const asked: string[] = [];
  const heard: (string | undefined)[] = [];
  const other = createServer(async (req, res) => {
    // As LM Studio does when it requires authentication.
    heard.push(req.headers.authorization);
    if (req.headers.authorization !== 'Bearer secret') return res.writeHead(401).end(JSON.stringify({ error: { message: 'An LM Studio API token is required' } }));
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'there', type: 'llm', state: 'loaded' }] }));
    for await (const part of req) asked.push(JSON.parse(String(part)).model);
    res.end(chunk({ content: '저기' }) + chunk({}, 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
  const there = `127.0.0.1:${(other.address() as AddressInfo).port}`;
  try {
    const own = (await llm.call('GET', '/ai/server')).data.own;
    assert.deepEqual((await llm.call('GET', '/ai/server')).data, { url: own, chosen: null, own, hasToken: false, language: 'ko' });
    const off = await llm.call('PATCH', '/ai/server', { url: '127.0.0.1:1' });
    assert.equal(off.status, 400);
    assert.match(off.data.error, /연결할 수 없습니다/);
    assert.equal((await llm.call('PATCH', '/ai/server', { url: 'ftp://x' })).status, 400);
    assert.equal((await llm.call('GET', '/ai/server')).data.url, own, 'not kept when it does not answer');

    for (const token of [undefined, 'wrong']) {
      const refused = await llm.call('PATCH', '/ai/server', { url: there, token });
      assert.equal(refused.status, 400);
      assert.match(refused.data.error, /토큰/, 'not that it cannot be reached');
    }
    assert.equal((await llm.call('PATCH', '/ai/server', { url: there, token: ' secret ' })).status, 200);
    const told = await llm.call('GET', '/ai/server');
    assert.deepEqual(told.data, { url: `http://${there}/v1`, chosen: `http://${there}/v1`, own, hasToken: true, language: 'ko' });
    assert.doesNotMatch(JSON.stringify(told.data), /secret/);
    assert.equal((await llm.call('PATCH', '/ai/server', { url: there })).status, 200, 'the token stays');
    assert.deepEqual((await llm.call('GET', '/ai/models')).data.models, [{ id: 'there', loaded: true }]);
    assert.deepEqual(await llm.lines(await llm.ask({})), [{ text: '저기' }, { done: true }]);
    assert.deepEqual(asked, ['there']);
    assert.equal(heard.at(-1), 'Bearer secret', 'also when it is asked');
    assert.equal((await llm.call('PATCH', '/ai/server', { url: `http://${there}/another/v1` })).status, 400);
    assert.equal(heard.at(-1), undefined, 'the saved token stays with its configured URL');
    assert.equal((await llm.call('GET', '/ai/server')).data.url, `http://${there}/v1`, 'the working connection remains selected');
    assert.equal((await llm.call('PATCH', '/ai/server', { url: there, token: null })).status, 400, 'not without it');

    // All that was chosen goes at once, back to the server's own, without asking any server.
    assert.equal((await llm.call('PATCH', '/ai/models', { chosen: 'there' })).status, 200);
    const heardBefore = heard.length;
    const reset = await llm.call('DELETE', '/ai/server');
    assert.deepEqual(reset.data, { url: own, chosen: null, own, hasToken: false, language: 'ko' });
    assert.equal(heard.length, heardBefore, 'the chosen server is not asked');
    assert.equal((await llm.call('GET', '/ai/models')).data.chosen, null);
    assert.ok(((await llm.call('GET', '/audit')).data as AuditEntry[]).some((e) => e.action === 'ai-server' && e.detail.endsWith('(reset)')));
    assert.equal((await llm.call('PATCH', '/ai/server', { url: there, token: 'secret' })).status, 200, 'chosen again as before');

    assert.equal((await llm.call('PATCH', '/ai/server', { url: null, token: null })).status, 200);
    assert.equal((await llm.call('GET', '/ai/server')).data.hasToken, false);
    assert.deepEqual(await llm.lines(await llm.ask({})), [{ text: '여기' }, { done: true }]);
    const configured = setup({ url: own, token: 'environment-secret' }).client();
    await configured('POST', '/setup', admin);
    assert.equal((await configured('GET', '/ai/server')).data.hasToken, true);
    assert.equal((await configured('PATCH', '/ai/server', { url: there })).status, 400);
    assert.equal(heard.at(-1), undefined, 'the environment token stays with the default URL');
    assert.equal((await configured('GET', '/ai/server')).data.url, own);
    assert.equal((await setup().client()('GET', '/ai/server')).status, 401);
  } finally {
    llm.close();
    other.close();
  }
});

test('a question about a board tells when each thing was said and changed, for what came after an answer', async () => {
  const llm = await fakeLlm((_request, res) => res.end(chunk({ content: '있습니다' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'), [{ id: 'here', type: 'llm', state: 'loaded' }]);
  try {
    const { id: boardId } = (await llm.call('POST', '/boards', { name: '연구', isPublic: true })).data;
    const board = (await llm.call('GET', `/boards/${boardId}`)).data as BoardDetail;
    const card = (await llm.call('POST', `/boards/${boardId}/cards`, { columnId: board.columns[1].id, title: '과제 기획·검토' })).data;
    const before = new Date(Date.now() - 60 * 60_000).toISOString();
    await llm.call('POST', `/cards/${card.id}/comments`, { body: '몇 가지 문제가 있어서 확인중입니다.' });
    const turns = [{ role: 'me', text: '문제점 없어?', at: before }, { role: 'ai', text: '문제 상황은 찾을 수 없습니다.', at: before }];
    assert.equal((await llm.call('PUT', `/boards/${boardId}/chat`, { turns })).status, 200, 'kept with the time');
    assert.deepEqual((await llm.call('GET', `/boards/${boardId}/chat`)).data.turns, turns);
    assert.equal((await llm.call('POST', `/boards/${boardId}/chat`, { question: '문제점 없어?', turns: [{ role: 'me', text: 'x', at: 'yesterday' }] })).status, 400);

    await llm.call('POST', `/boards/${boardId}/chat`, { question: '문제 없어?', turns }).catch(() => null); // the answer is streamed
    const [system, prompt] = llm.requests.at(-1).messages.map((m: { content: string }) => m.content);
    const at = (iso: string) => momentText(iso).replace(/[()]/g, '\\$&');
    assert.match(system, /당신의 앞선 답보다 나중에 달린 댓글이나 바뀐 카드가 있으면/);
    assert.match(prompt, /^오늘은 .+이고, 지금은 \d\d:\d\d입니다\./);
    assert.match(prompt, new RegExp(`# 지금까지의 대화\\n\\[${at(before)}\\] 사용자: 문제점 없어\\?\\n\\[${at(before)}\\] 도우미: 문제 상황은 찾을 수 없습니다\\.`));
    assert.match(prompt, /- #1 과제 기획·검토 \| 진행 중 \| 담당 관리자[^\n]* \| 최근 변경 [^\n]+ \d\d:\d\d\n/);
    assert.match(prompt, /\n  댓글 관리자, [^\n]+ \d\d:\d\d: 몇 가지 문제가 있어서 확인중입니다\.\n/, 'with when it was written');
  } finally {
    llm.close();
  }
});

test('AI failures are explained, and leaving stops the model', async () => {
  let stopped: () => void;
  const stop = new Promise<void>((done) => (stopped = done));
  const models: object[] = [];
  const llm = await fakeLlm(
    (request, res) => {
      if (request.model === 'missing') res.writeHead(400).end(JSON.stringify({ error: { message: 'no such model' } }));
      else if (request.model === 'plain' && request.reasoning_effort) res.writeHead(400).end(JSON.stringify({ error: 'reasoning_effort is not supported' }));
      else if (request.model === 'plain') res.end(chunk({ content: 'ok' }, 'length'));
      else if (request.model === 'broken') res.end(chunk({ content: '반' }));
      else {
        res.write(chunk({ content: '끝없이' }));
        res.on('close', stopped);
      }
    },
    models,
  );
  const askOf = async (id: string) => {
    models.splice(0, 1, { id });
    await llm.choose(id);
    return llm.ask({});
  };
  try {
    assert.equal((await llm.ask({})).status, 502); // nothing to choose from
    const missing = await askOf('missing');
    assert.equal(missing.status, 502);
    assert.match(((await missing.json()) as any).error, /no such model/);
    assert.deepEqual(await llm.lines(await askOf('plain')), [{ text: 'ok' }, { cut: true }, { done: true }]);
    assert.ok((await llm.lines(await askOf('broken'))).at(-1).error);

    const reader = (await askOf('endless')).body!.getReader();
    await reader.read();
    await reader.cancel();
    await stop;
  } finally {
    llm.close();
  }
  const off = await askOf('plain');
  assert.equal(off.status, 502);
  assert.match(((await off.json()) as any).error, /LM Studio/);
});

test('symbols written as formulas are read as characters', () => {
  const same = (text: string) => assert.equal(withSymbols(text), text);
  assert.equal(withSymbols('낮음 $\\rightarrow$ 연초록, 높음 $\\to$ 주황'), '낮음 → 연초록, 높음 → 주황');
  assert.equal(withSymbols('$A \\rightarrow B$, \\(x \\leq 3\\), $$2 \\times 3$$, $\\text{완료} \\ne 50\\%$'), 'A → B, x ≤ 3, 2 × 3, 완료 ≠ 50%');
  for (const text of ['$5와 $10', '$\\frac{1}{2}$', '$x^2 \\to y$', 'C:\\to\\path', '$ \\unknown $', '$\\ $']) same(text);
  const code = { type: 'codeBlock', content: [{ type: 'text', text: '$\\to$' }] };
  const body = { type: 'doc', content: [code, { type: 'paragraph', content: [{ type: 'text', text: '$\\to$' }] }] };
  assert.deepEqual(bodyWithSymbols(body), { type: 'doc', content: [code, { type: 'paragraph', content: [{ type: 'text', text: '→' }] }] });
});

test('formulas in a body are drawn as math, and prices stay text', () => {
  const p = (...content: any[]): any => ({ type: 'paragraph', content });
  const t = (text: string, marks?: object[]): any => ({ type: 'text', text, ...(marks && { marks }) });
  const doc = (...content: any[]): any => ({ type: 'doc', content });
  const f1 = '\\Large 2 \\times \\frac{\\text{정밀도} \\times \\text{재현율}}{\\text{정밀도} + \\text{재현율}}';
  // A formula alone in a paragraph is a block of its own; in a sentence it stays in the line.
  assert.deepEqual(bodyWithSymbols(doc(p(t(`$$${f1}$$`)))), doc({ type: 'blockMath', attrs: { latex: f1 } }));
  const bold = [{ type: 'bold' }];
  assert.deepEqual(
    bodyWithSymbols(doc(p(t('F1은 $\\frac{2PR}{P+R}$이고 $$x^2$$도', bold)))),
    doc(p(t('F1은 ', bold), { type: 'inlineMath', attrs: { latex: '\\frac{2PR}{P+R}' } }, t('이고 ', bold), { type: 'inlineMath', attrs: { latex: 'x^2' } }, t('도', bold))),
  );
  // Plain symbols are still characters; prices and code are left alone.
  assert.deepEqual(bodyWithSymbols(doc(p(t('A $\\to$ B')))), doc(p(t('A → B'))));
  for (const text of ['$5와 $10', '$$100$$']) assert.deepEqual(bodyWithSymbols(doc(p(t(text)))), doc(p(t(text))), text);
  const code = [{ type: 'code' }];
  assert.deepEqual(bodyWithSymbols(doc(p(t('$\\frac{1}{2}$', code)))), doc(p(t('$\\frac{1}{2}$', code))));
  // In a list the first block has to be a paragraph: the formula stays in its line there.
  const list = { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('$$x^2$$'))] }] };
  assert.deepEqual(bodyWithSymbols(doc(list)), doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p({ type: 'inlineMath', attrs: { latex: 'x^2' } })] }] }));
  // Searching finds the LaTeX.
  assert.equal(plainText(bodyWithSymbols(doc(p(t('F1: $\\frac{a}{b}$')), p(t('$$x^2$$'))))), 'F1: $\\frac{a}{b}$\n$$x^2$$');
});

test('the own board tells of what its owner has left to others', async () => {
  const { client, call, boardId, doing, add } = await withBoard();
  const jun = client();
  await jun('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const junId = (await jun('GET', '/me')).data.user.id;
  const given = async (who: typeof call) => (await boardOf(who)).given!;
  const boardOf = async (who: typeof call) => {
    const { id } = ((await who('GET', '/boards')).data as any[]).find((b) => b.isPersonal);
    return (await who('GET', `/boards/${id}`)).data as BoardDetail;
  };
  const unowned = async (title: string) => (await call('POST', `/boards/${boardId}/cards`, { columnId: doing.id, title, assigneeId: null })).data as { id: number };
  const a = await unowned('가');
  const b = await unowned('나');
  assert.deepEqual((await given(call)).map((x) => [x.title, x.assigneeId]), [['나', null], ['가', null]], 'someone has to be found');
  // A page of a board of documents is nobody's work: it is not among what has to be given to someone.
  const docs = (await call('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true })).data.id as number;
  const docsColumn = (await call('GET', `/boards/${docs}`)).data.columns[0].id;
  await call('POST', `/boards/${docs}/cards`, { columnId: docsColumn, title: '설치 안내' });
  assert.deepEqual((await given(call)).map((x) => x.title), ['나', '가'], 'no page in it');
  for (const { id } of [a, b]) await call('PATCH', `/cards/${id}`, { assigneeId: junId });
  await jun('POST', `/boards/${boardId}/cards`, { columnId: doing.id, title: '제 것', assigneeId: junId });
  await call('POST', '/notices/read', {});
  await new Promise((done) => setTimeout(done, 5)); // the latest news comes first
  await jun('POST', `/cards/${a.id}/comments`, { body: '반쯤 했습니다' });
  const [first, second, ...more] = await given(call);
  assert.deepEqual([first.title, second.title, more.length, first.commentCount, first.from.boardId], ['가', '나', 0, 1, boardId]);
  assert.equal(first.columns.find((k) => k.id === first.columnId)!.name, '진행 중');
  assert.deepEqual((await boardOf(call)).cards.map((c) => c.title), [], 'not in the columns');
  assert.deepEqual(await given(jun), []);
  assert.equal((await call('GET', `/boards/${boardId}`)).data.given, undefined);

  // The author hears of the comments of whoever does the card, also when someone else has given it to them.
  const min = client();
  await min('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: '민', email: 'min@example.com', password: 'password-3' });
  const c = await add('다', doing.id);
  await call('PATCH', `/cards/${c.id}`, { assigneeId: (await min('GET', '/me')).data.user.id });
  await min('PATCH', `/cards/${c.id}`, { assigneeId: junId });
  await jun('POST', `/cards/${c.id}/comments`, { body: '제가 합니다' });
  const news = ((await call('GET', '/notices')).data as Notice[]).filter((n) => !n.isRead);
  assert.deepEqual(news.map((n) => [n.kind, n.cardTitle]).sort(), [['reply', '가'], ['reply', '다']]);

  const done = first.columns.find((k) => k.isDone)!.id;
  await jun('POST', `/cards/${a.id}/move`, { columnId: done });
  assert.ok((await given(call)).some((x) => x.title === '가'), 'done lately');
});

test('moving a card notes when its work began, and leaves the day it is due', async () => {
  const { db, call, boardId, board, add } = await withBoard();
  const [todo, doing, done] = (await board()).columns;
  const today = localDay();
  const a = await add('가', todo.id);
  const dates = async () => {
    const card = (await board()).cards.find((c) => c.id === a.id)!;
    return [card.startDate, card.dueDate];
  };
  const move = (to: { id: number }) => call('POST', `/cards/${a.id}/move`, { columnId: to.id });
  const set = async (fields: object) => (await call('PATCH', `/cards/${a.id}`, fields)).status;
  assert.deepEqual(await dates(), [today, null], 'a new card starts today');
  db.prepare('UPDATE cards SET start_date = ? WHERE id = ?').run('2026-01-02', a.id); // made some days ago
  await move(doing);
  assert.deepEqual(await dates(), [today, null], 'the day it was made is only a guess');
  await move(todo);
  assert.deepEqual(await dates(), [today, null]);
  await set({ startDate: '2999-01-01' });
  await move(doing);
  assert.deepEqual(await dates(), [today, null], 'earlier than planned');
  assert.equal(await set({ startDate: '2026-01-05' }), 200);
  assert.equal(await set({ dueDate: '2026-01-07' }), 200);
  await move(done);
  assert.equal(await set({ title: '다' }), 200);
  assert.deepEqual(await dates(), ['2026-01-05', '2026-01-07'], 'finishing it changes neither');
  await move(todo);
  assert.deepEqual(await dates(), ['2026-01-05', '2026-01-07'], 'a day someone chose stays');
  await move(doing);
  assert.deepEqual(await dates(), ['2026-01-05', '2026-01-07']);
  const made = (await call('POST', `/boards/${boardId}/cards`, { columnId: doing.id, title: '나', startDate: null })).data;
  assert.equal((await board()).cards.find((c) => c.id === made.id)!.startDate, today);
  const chosen = (await call('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: '라', startDate: '2026-03-02' })).data;
  assert.equal((await board()).cards.find((c) => c.id === chosen.id)!.startDate, '2026-03-02');
});

test('of older cards, a start in the first column is one that someone chose', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 21);
  db.exec(`INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (1, 'a', 'a@a', 'x', 'admin', '')`);
  db.exec(`INSERT INTO boards (id, name, created_by, created_at) VALUES (1, 'b', 1, '')`);
  db.exec(`INSERT INTO columns (id, board_id, name, position) VALUES (1, 1, 'todo', 0), (2, 1, 'doing', 1)`);
  db.exec(`INSERT INTO cards (id, board_id, column_id, number, title, position, start_date, created_by, created_at) VALUES
    (1, 1, 1, 1, 'chosen', 0, '2026-01-05', 1, ''), (2, 1, 1, 2, 'none', 1, NULL, 1, ''), (3, 1, 2, 3, 'begun', 0, '2026-01-06', 1, '')`);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT start_chosen AS c FROM cards ORDER BY id').all().map((r) => r.c), [1, 0, 0]);
});

test('a card keeps who it was given to, by whom and when', async () => {
  const { call, client, boardId, add } = await withBoard();
  const me = (await call('GET', '/me')).data.user.id;
  const { token } = (await call('POST', '/invites')).data;
  const other = client();
  await other('POST', `/invites/${token}`, member);
  const them = (await other('GET', '/me')).data.user.id;
  const given = async (id: number) => ((await call('GET', `/cards/${id}/assignees`)).data as Assignment[]).map((a) => [a.userId, a.actorId]);

  const { columns } = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  assert.deepEqual(await given((await add('a')).id), [[me, me]], 'first of who makes it');
  const { id } = (await call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: 'a', assigneeId: null })).data;
  assert.deepEqual(await given(id), []);
  assert.equal((await other('PATCH', `/cards/${id}`, { assigneeId: them })).status, 403, 'who made it gives it');
  await call('PATCH', `/cards/${id}`, { assigneeId: me });
  await call('PATCH', `/cards/${id}`, { assigneeId: me, title: 'b' });
  await call('PATCH', `/cards/${id}`, { assigneeId: them });
  await other('PATCH', `/cards/${id}`, { assigneeId: null });
  assert.deepEqual(await given(id), [[me, me], [them, me], [null, them]]);

  const made = (await call('POST', `/boards/${boardId}/cards`, { columnId: columns[0].id, title: 'c', assigneeId: them })).data.id;
  assert.deepEqual(await given(made), [[them, me]]);
  assert.equal((await client()('GET', `/cards/${made}/assignees`)).status, 401);
});

test('of older cards the last assignee is known, and who chose them if they were told', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 17);
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (1, 'A', 'a@example.com', '', 'admin', ''), (2, 'B', 'b@example.com', '', 'member', '');
    INSERT INTO boards (id, name, created_by, created_at) VALUES (1, 'B', 1, '');
    INSERT INTO columns (id, board_id, name, position) VALUES (1, 1, 'C', 0);
    INSERT INTO cards (id, board_id, column_id, number, title, position, created_by, created_at, assignee_id) VALUES
      (1, 1, 1, 1, 'a', 0, 1, '', 2), (2, 1, 1, 2, 'b', 1, 1, '', 1), (3, 1, 1, 3, 'c', 2, 1, '', NULL);
    INSERT INTO notices (user_id, actor_id, card_id, kind, created_at) VALUES (2, 1, 1, 'assigned', 'x'), (2, 1, 1, 'assigned', 'y'), (1, 2, 2, 'mention', 'z');
  `);
  migrate(db);
  assert.deepEqual(
    db.prepare('SELECT card_id, user_id, actor_id, created_at FROM card_assignees ORDER BY card_id').all().map((r) => Object.values(r)),
    [[1, 2, 1, 'y'], [2, 1, null, null]],
  );
});

test('the first plan of a process stays once it is under way, and the day a card is done is kept', async () => {
  const { call } = await withBoard();
  const { id } = (await call('POST', '/processes', { name: '계획' })).data;
  const me = (await call('GET', '/me')).data.user.id; // who runs the process has the steps
  const step = (id: number, days: number, after: number[]) => ({ id, title: `S${id}`, note: '', assigneeId: me, days, after });
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1, []), step(2, 2, [1])] });
  const { boardId: own } = (await call('POST', `/processes/${id}/run`, { name: 'P', startDate: '2026-01-05', isPublic: true })).data; // a Monday
  const data = async () => (await call('GET', `/boards/${own}`)).data as BoardDetail;
  const cards = async () => (await data()).cards.sort((a, b) => a.number - b.number);
  const plans = async () => (await cards()).map((c) => [c.process!.planned.from, c.process!.planned.to].map((d) => d!.slice(8)).join('-'));
  const [todo, doing, done] = (await data()).columns;
  const [a, b] = await cards();
  assert.deepEqual(await plans(), ['05-05', '06-07']);
  await call('PATCH', `/cards/${a.id}`, { dueDate: '2026-01-06' });
  assert.deepEqual(await plans(), ['05-06', '07-08'], 'still being planned');

  const move = (columnId: number) => call('POST', `/cards/${a.id}/move`, { columnId });
  const doneDate = async () => (await cards())[0].doneDate;
  await move(doing.id);
  await call('PATCH', `/cards/${a.id}`, { dueDate: '2026-01-07' });
  assert.equal((await cards())[1].dueDate, '2026-01-09');
  assert.deepEqual(await plans(), ['05-06', '07-08'], 'under way');
  await call('POST', `/boards/${own}/process`, { steps: [{ id: a.id }, { id: b.id }, { id: -1, title: 'S3', days: 1, after: [b.id] }], remove: [] });
  assert.deepEqual(await plans(), ['05-06', '07-08', '12-12'], 'a new step begins with the plan of now');

  assert.equal(await doneDate(), null);
  await move(done.id);
  assert.match((await doneDate())!, /^20\d\d-\d\d-\d\d$/);
  await move(todo.id);
  assert.equal(await doneDate(), null);
});

test('a summary does not say of a card with an assignee that it has none', () => {
  const cut = (said: string) => withoutNoOne(`#2 배포: ${said}`, '배포');
  assert.equal(cut('마감이 지났습니다. 담당자를 지정해야 합니다.'), '#2 배포: 마감이 지났습니다.');
  assert.equal(cut('문서화가 필요하며, 담당자를 지정해야 합니다.'), null);
  for (const said of ['담당자가 없어 시작하지 못했습니다.', '담당자 미지정 상태입니다.', '맡을 사람을 정해야 합니다.', '담당자가 아직 지정되지 않았습니다.', '담당자 지정이 필요합니다.']) assert.equal(cut(said), null, said);
  for (const said of ['담당자 박준호가 확인이 필요하다고 했습니다.', '박준호님이 담당하고 있습니다.', '담당자로 지정된 한나가 시작했습니다.', '담당자의 댓글이 있습니다.']) assert.equal(cut(said), `#2 배포: ${said}`, said);
  assert.equal(withoutNoOne('#3 담당자 미지정: 표시 바꾸기: 진행 중입니다.', '담당자 미지정: 표시 바꾸기'), '#3 담당자 미지정: 표시 바꾸기: 진행 중입니다.');
  assert.equal(withoutNoOne('#2 배포', '배포'), '#2 배포');
});

test('a late step holds up what waits for it', () => {
  const step = (id: number, from: string, to: string, after: number[], more: object = {}) => ({ id, from, to, after, startDate: null, doneDate: null, state: 'todo' as const, ...more });
  const ends = (today: string, ...steps: Dated[]) => [...forecast(steps, today).values()].map((d) => d.slice(8)).join(' ');
  const b = step(2, '2026-01-06', '2026-01-07', [1]);
  assert.equal(ends('2026-01-02', step(1, '2026-01-05', '2026-01-05', []), b), '05 07', 'as planned');
  assert.equal(ends('2026-01-08', step(1, '2026-01-05', '2026-01-05', [], { state: 'doing' }), b), '08 12', 'over the weekend');
  assert.equal(ends('2026-01-07', step(1, '2026-01-05', '2026-01-05', [], { state: 'done', doneDate: '2026-01-07' }), b), '07 09');
  assert.equal(ends('2026-01-04', step(1, '2026-01-05', '2026-01-05', [], { state: 'done', doneDate: '2026-01-02' }), b), '02 07', 'early, the next one keeps its days');
  assert.equal(ends('2026-01-06', step(1, '2026-01-05', '2026-01-05', []), b), '06 08', 'not begun in time');
});

test('people are found by their names in what the AI writes', () => {
  const people = [{ name: '박준호' }, { name: '한나' }, { name: '박준' }];
  const found = (text: string) => splitNames(text, people).map((p) => (typeof p === 'string' ? p : `[${p.name}]`)).join('');
  assert.equal(found('박준호님이 맡고 @한나가 확인합니다. 담당: 박준'), '[박준호]님이 맡고 [한나]가 확인합니다. 담당: [박준]');
  assert.equal(found('한나절 걸리고 최박준호는 없습니다'), '한나절 걸리고 최박준호는 없습니다');
  assert.deepEqual(splitNames('아무도', []), ['아무도']);
});

test('a summary shows as it is written, without what may still change', () => {
  assert.equal(shownOf('마감이 지난 일이 하나 있', false), '마감이 지난 일이 하나 있');
  assert.equal(shownOf('급합니다.\n분석할 내용:', false), '급합니다.');
  assert.equal(shownOf('- #1', false), '');
  assert.equal(shownOf('급합니다.\n- #1 문구: 씁니다.\n- #12 결', true), '급합니다.\n- #1 문구: 씁니다.');
  assert.equal(shownOf('급합니다.\n- #1 문구: 씁니다.\n- #12 **결제**: 고', true), '급합니다.\n- #1 문구: 씁니다.\n- #12 결제: 고');
});

test('names of labels are read from what the model writes, without who wrote them', () => {
  assert.deepEqual(readLabels('버그'), ['버그']);
  assert.deepEqual(readLabels('- **디자인**\n- 문서, 홍보'), ['디자인', '문서', '홍보']);
  assert.deepEqual(readLabels('버그, 결제, 성능, 고객, 보안'), ['버그', '결제', '성능', '고객'], 'four at most');
  assert.deepEqual(readLabels('라벨: AI: 버그\n버그 (AI)'), ['버그']);
  assert.deepEqual(readLabels('없음'), []);
  assert.deepEqual(readLabels('이 카드는 무슨 일인지 알 수 없습니다.'), []);
});

test('cards that nobody gives a label get one from the AI, which uses the ones there are', async () => {
  /** What words mean here: those with the same direction are the same. */
  let launch = '행사, 버그';
  const meanings: Record<string, number[]> = { 오류: [1, 0, 0], 버그: [0.6, 0.8, 0], '버그 수정': [0.99, 0.1, 0], 행사: [0, 0, 1] };
  const llm = await fakeLlm(
    (request, res) => {
      if (request.input) return res.end(JSON.stringify({ data: request.input.map((w: string, index: number) => ({ index, embedding: meanings[w] ?? [0, 1, 0] })) }));
      const [system, prompt]: string[] = request.messages.map((m: { content: string }) => m.content);
      const answer = system.startsWith('두 라벨') ? `버그는 결함, 오류는 결함\n판단: ${prompt.includes('버그') && prompt.includes('오류') ? '같음' : '다름'}`
        : system.includes('검토') ? (prompt.includes('맞지 않음') ? '아님' : '맞음')
        : prompt.includes('출시 행사') ? launch : prompt.includes('멈춤') ? '버그 수정' : prompt.includes('깨짐') ? '버그' : prompt.includes('송년회') ? '행사' : '없음';
      res.end(chunk({ content: answer }, 'stop'));
    },
    [{ id: 'small', type: 'llm', state: 'loaded' }],
    20,
  );
  try {
    const boardId = (await llm.call('POST', '/boards', { name: 'B', isPublic: true })).data.id;
    const board = async () => (await llm.call('GET', `/boards/${boardId}`)).data as BoardDetail;
    const todo = (await board()).columns[0];
    const error = (await llm.call('POST', `/boards/${boardId}/labels`, { name: '오류', color: 'red' })).data.id;
    const add = async (title: string, more = {}) => (await llm.call('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title, labelIds: [], ...more })).data.id as number;
    /** The labels of a card once the AI has had the time, with a star for its own. */
    const labelsOf = async (id: number, wait = true) => {
      for (let i = 0; ; i++) {
        const { cards, labels } = await board();
        const card = cards.find((c) => c.id === id)!;
        if (card.labelIds.length || !wait || i === 60) return card.labelIds.map((l) => labels.find((x) => x.id === l)!.name + (card.aiLabelIds.includes(l) ? '*' : ''));
        await new Promise((done) => setTimeout(done, 20));
      }
    };
    const rest = () => new Promise((done) => setTimeout(done, 250));

    assert.deepEqual(await labelsOf(await add('멈춤')), ['오류*'], 'close in meaning');
    const broken = await add('깨짐');
    assert.deepEqual(await labelsOf(broken), ['오류*'], 'the model says they are the same');
    const party = await add('송년회');
    assert.deepEqual(await labelsOf(party), ['행사*'], 'a new one');
    assert.deepEqual((await board()).labels.map((l) => l.name), ['오류', '행사'], 'and no more than that');
    const launched = await add('출시 행사 버그');
    assert.deepEqual(await labelsOf(launched), ['행사*', '오류*'], 'in the order of the model, the first telling most');
    const chosen = await add('출시 준비', { labelIds: [error] });

    // Admins have them given anew, as the AI now sees them.
    launch = '버그';
    assert.equal((await llm.call('GET', '/ai/labels/redo')).data, null, 'not asked for yet');
    assert.equal((await llm.call('POST', '/ai/labels/redo', {})).data.count, 4);
    assert.deepEqual(await labelsOf(launched), ['오류*']);
    for (let i = 0; i < 60 && (await llm.call('GET', '/ai/labels/redo')).data.done < 4; i++) await rest();
    assert.deepEqual((await llm.call('GET', '/ai/labels/redo')).data, { total: 4, done: 4, error: null }, 'how far it has got');
    assert.deepEqual(await labelsOf(chosen, false), ['오류'], 'what people chose stays');
    launch = '행사, 버그';

    assert.deepEqual(await labelsOf(await add('출시 행사')), ['행사*'], 'no evidence for a secondary label');
    const own = await add('송년회 준비', { labelIds: [error] });
    const unclear = await add('asdf');
    await rest();
    assert.deepEqual(await labelsOf(own, false), ['오류'], 'chosen by a person');
    assert.deepEqual(await labelsOf(unclear, false), []);
    assert.deepEqual(await labelsOf(await add('출시 행사 버그, 맞지 않음')), ['행사*'], 'the others only where the model finds them in the card');

    const event = (await board()).labels[1].id;
    await llm.call('PATCH', `/cards/${broken}`, { labelIds: [error, event] });
    assert.deepEqual(await labelsOf(broken), ['오류*', '행사'], 'each keeps who has given it');
    await llm.call('PATCH', `/cards/${broken}`, { labelIds: [event, error] });
    assert.deepEqual(await labelsOf(broken), ['행사', '오류*'], 'in the order that people give');
    await llm.call('PATCH', `/cards/${broken}`, { labelIds: [] });
    await llm.call('DELETE', `/labels/${event}`);
    await rest();
    assert.deepEqual([await labelsOf(broken, false), await labelsOf(party, false)], [[], []], 'what people take away stays away');

    // A card done at once gets one too. One done long ago only when admins have them given anew, as an upgrade does not
    // set the AI on all of those; and one done that has some keeps them then.
    const done = (await board()).columns.find((c) => c.isDone)!;
    const quick = await add('송년회 마무리', { columnId: done.id });
    assert.deepEqual(await labelsOf(quick), ['행사*'], 'done at once');
    assert.equal((await llm.call('PATCH', '/ai/features', { labels: false })).status, 200);
    const old = await add('지난 송년회', { columnId: done.id });
    llm.db.prepare("UPDATE cards SET created_at = '2026-01-02T00:00:00.000Z', updated_at = '2026-01-02T00:00:00.000Z' WHERE id = ?").run(old);
    assert.equal((await llm.call('PATCH', '/ai/features', { labels: true })).status, 200);
    await rest();
    assert.deepEqual(await labelsOf(old, false), [], 'done long ago, it is left as it is');
    const kept = llm.db.prepare('SELECT label_id FROM card_labels WHERE card_id = ?').all(quick);
    assert.ok((await llm.call('POST', '/ai/labels/redo', {})).data.count >= 1);
    assert.deepEqual(await labelsOf(old), ['행사*'], 'given one when admins have them given anew');
    assert.deepEqual(llm.db.prepare('SELECT label_id FROM card_labels WHERE card_id = ?').all(quick), kept, 'what is done keeps the ones it has');
  } finally {
    llm.close();
  }
});

test('why a process is late is worked out from its dates', () => {
  const columns = [{ id: 1, name: '할 일', isDone: false }, { id: 2, name: '진행 중', isDone: false }, { id: 3, name: '완료', isDone: true }] as Column[];
  const card = (number: number, after: number[], columnId: number, planned: [string, string], now: [string, string], more: object = {}) => ({
    id: number, number, title: `S${number}`, columnId, after, assigneeId: 1, dueFrom: `2026-01-${now[0]}T00:00:00`, dueDate: `2026-01-${now[1]}`, startDate: null, doneDate: null,
    process: { slack: 0, isCritical: true, planned: { from: `2026-01-${planned[0]}`, to: `2026-01-${planned[1]}` } }, ...more,
  }) as unknown as Card;
  const facts = (cards: Card[], now: string, notes: CardNote[] = []) => delaysOf(cards, columns, `2026-01-${now}`)?.facts(notes, people([{ id: 1, name: '가온', email: 'g@example.com', role: 'member', active: true, image: null, isAgent: false, hasOtp: false, invitedBy: null, isGuest: false }]));
  const onTime = [card(1, [], 1, ['05', '06'], ['05', '06']), card(2, [1], 1, ['07', '07'], ['07', '07'])];
  assert.equal(facts(onTime, '05'), undefined);

  // The first took two days longer, and the second waits for it.
  const first = card(1, [], 3, ['05', '06'], ['05', '06'], { startDate: '2026-01-05', doneDate: '2026-01-08' });
  const second = card(2, [1], 1, ['07', '07'], ['09', '09']);
  const told = facts([first, second], '08', [{ id: 1, body: '', comments: [{ userId: 1, text: '회신이 늦음' }] }])!;
  assert.match(told, /전체 일정: .*근무일 2일 늦음/);
  assert.match(told, /지연이 시작된 단계: 1개】\n- #1 S1 \|.*계획한 2일보다 2일 더 걸림.*\n  댓글 가온: 회신이 늦음/);
  assert.match(told, /앞 단계 때문에 밀린 단계: 1개】\n- #2 S2 \|.*2일 밀림/);
  assert.match(told, /지금 할 수 있는 단계】\n- #2 S2/);

  // Nobody has begun, although it was time to.
  assert.match(facts(onTime, '07')!, /- #1 S1 \|.*2일이 지났는데 아직 시작하지 않음.*적힌 사유 없음/);
});

test('backups are made, checked and put back', () => {
  const dir = mkdtempSync(join(temp, 'data-'));
  const db = openDb(join(dir, 'mira.db'));
  const names = (from = db) => from.prepare('SELECT name, image FROM users ORDER BY id').all().map((u) => `${u.name}${u.image ? ` ${u.image}` : ''}`);
  const add = (name: string, image: string | null = null) =>
    db.prepare("INSERT INTO users (name, email, password_hash, role, created_at, image) VALUES (?, ?, '', 'member', '', ?)").run(name, `${name}@example.com`, image);
  mkdirSync(join(dir, 'files'));
  writeFileSync(join(dir, 'files', 'pic'), '사진');
  add('가온', 'pic');
  add('나래', 'gone');
  const to = join(dir, 'backups');
  mkdirSync(to);
  const first = makeBackup(dir, to);
  assert.deepEqual([first.files, first.missing], [1, 1]);
  assert.deepEqual(listBackups(to).map((b) => [b.name, b.isAuto]), [[first.backup.name, false]]);
  add('다온');
  rmSync(join(dir, 'files', 'pic'));

  const path = join(to, `${first.backup.name}.db`);
  assert.throws(() => restore(dir, path), /서버가 실행 중입니다/);
  assert.equal(names().length, 3, 'nothing has changed');
  db.close();
  const before = restore(dir, path)!;
  const back = openDb(join(dir, 'mira.db'));
  assert.deepEqual(names(back), ['가온 pic', '나래 gone']);
  assert.equal(readFileSync(join(dir, 'files', 'pic'), 'utf8'), '사진');
  back.close();
  restore(dir, join(to, `${before}.db`));
  const again = openDb(join(dir, 'mira.db'));
  assert.equal(names(again).length, 3, 'how it was can be had back as well');
  again.close();
  writeFileSync(join(dir, 'broken.db'), 'x'.repeat(5000));
  assert.throws(() => restore(dir, join(dir, 'broken.db')));
});

test('a backup is made every day, old ones go, and a missing disk is told', () => {
  const dir = mkdtempSync(join(temp, 'data-'));
  openDb(join(dir, 'mira.db')).close();
  const other = join(dir, 'disk');
  const log = console.error;
  console.error = () => {};
  const backups = new Backups(dir, other);
  backups.runDue();
  console.error = log;
  const [own, far] = backups.status();
  assert.deepEqual([own.count, own.error, own.last!.isAuto, far.count], [1, null, true, 0]);
  assert.match(far.error!, /폴더를 찾을 수 없습니다/);
  assert.ok(!existsSync(other), 'it is not made on this disk instead');
  mkdirSync(other);
  backups.runDue();
  assert.deepEqual(backups.status().map((p) => [p.count, p.error]), [[1, null], [1, null]], 'only where there is none of today');
  backups.runNow();
  assert.deepEqual(backups.status().map((p) => p.count), [2, 2]);

  // Two a day for 200 days, and one by hand.
  const all = Array.from({ length: 400 }, (_, i): Backup => ({ name: String(i), at: new Date(Date.UTC(2026, 5, 30, 3) - i * 43_200_000).toISOString(), size: 1, isAuto: i !== 399 }));
  const gone = new Set(outdated(all));
  const kept = all.filter((b) => !gone.has(b));
  assert.equal(kept.length, 14 + 12 + 1);
  assert.equal(kept[0], all[0]);
  assert.ok(kept.includes(all[399]));
  assert.deepEqual(outdated(kept), [], 'what is left stays');
});

test('admins write down days off of the company, which processes leave out like weekends', async () => {
  const { client, call } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  assert.equal((await call('PUT', '/holidays/2026-01-05', { name: '창립기념일' })).status, 200);
  assert.equal((await call('PUT', '/holidays/2026-13-01', { name: 'x' })).status, 400);
  assert.equal((await mate('PUT', '/holidays/2026-01-06', { name: '쉬는 날' })).status, 403);
  assert.equal((await mate('DELETE', '/holidays/2026-01-05')).status, 403);
  assert.deepEqual((await mate('GET', '/holidays')).data, [{ date: '2026-01-05', name: '창립기념일' }]);
  assert.equal(holidayOn('2026-01-05'), '창립기념일');
  await call('PUT', '/holidays/2026-01-01', { name: '시무식' });
  assert.equal(holidayOn('2026-01-01'), '새해 첫날, 시무식');

  // Friday the 2nd, then Monday the 5th is a day off.
  const { id } = (await call('POST', '/processes', { name: '연초' })).data;
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1), step(2, 1, [1])] });
  const { boardId } = (await call('POST', `/processes/${id}/run`, { name: '1회차', startDate: '2026-01-02', isPublic: true })).data;
  const dues = async () => ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.map((c) => c.dueDate);
  assert.deepEqual(await dues(), ['2026-01-02', '2026-01-06']);

  await call('DELETE', '/holidays/2026-01-05');
  await call('DELETE', '/holidays/2026-01-01');
  assert.deepEqual((await call('GET', '/holidays')).data, []);
  assert.equal(holidayOn('2026-01-05'), undefined);
  assert.deepEqual(await dues(), ['2026-01-02', '2026-01-06'], 'what was planned stays');
});

test('only admins see the backups', async () => {
  const { client, call } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: '박준호', email: 'jun@example.com', password: 'password-2' });
  assert.deepEqual((await call('GET', '/backups')).data, []);
  assert.equal((await mate('GET', '/backups')).status, 403);
  assert.equal((await mate('POST', '/backups')).status, 403);
});

test('admins choose the folder on another disk for backups', async () => {
  const other = mkdtempSync(join(temp, 'other-'));
  const { client, db, filesDir, dataDir } = setup(undefined, (dataDir) => new Backups(dataDir));
  const call = client();
  await call('POST', '/setup', admin);
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const dirs = async () => ((await call('GET', '/backups')).data as BackupPlace[]).map((p) => p.dir);
  assert.equal((await dirs()).length, 1);

  for (const [dir, says] of [['상대/경로', /전체 경로/], [join(other, '없는 폴더'), /찾을 수 없습니다/]] as const) {
    const res = await call('PUT', '/backups/place', { dir });
    assert.equal(res.status, 400);
    assert.match(res.data.error, says);
  }
  assert.equal((await mate('PUT', '/backups/place', { dir: other })).status, 403);
  assert.equal((await call('PUT', '/backups/place', { dir: other })).status, 200);
  const [, there] = (await call('GET', '/backups')).data as BackupPlace[];
  assert.deepEqual([there.dir, there.count, there.error], [other, 1, null], 'backed up there at once');

  // What was chosen goes before BACKUP_DIR after a restart, also when it is none.
  const restarted = () => {
    const backups = new Backups(dataDir, '/somewhere/else');
    createApp(db, filesDir, undefined, backups);
    return backups.otherDir;
  };
  assert.equal(restarted(), other);
  assert.equal((await call('PUT', '/backups/place', { dir: null })).status, 200);
  assert.equal((await dirs()).length, 1);
  assert.equal(restarted(), null);
});

test('a line of a summary begins with the title of its card, whatever the model put there', () => {
  assert.equal(withTitle('- #1 온보딩 - 이몽룡: 입사 서류 접수 단계입니다.', 1, '입사 서류 접수'), '- #1 입사 서류 접수: 입사 서류 접수 단계입니다.');
  assert.equal(withTitle('- #1 운영: 결제 오류 재현: 카드 결제가 실패합니다.', 1, '결제 오류 재현'), '- #1 결제 오류 재현: 카드 결제가 실패합니다.');
  assert.equal(withTitle('- #2 남의 일 | 사내 행사 보드: 담당자가 없습니다.', 2, '남의 일'), '- #2 남의 일: 담당자가 없습니다.');
  assert.equal(withTitle('- #3 [버그] 로그인: 두 번 눌림: 재현했습니다.', 3, '[버그] 로그인: 두 번 눌림'), '- #3 [버그] 로그인: 두 번 눌림: 재현했습니다.', 'a colon in the title');
  assert.equal(withTitle('#4 배포 날짜를 정해야 합니다', 4, '배포'), '#4 배포 날짜를 정해야 합니다', 'without a colon');
});

test('a card is worked on only by who it is given to', async () => {
  const { client, call, boardId, todo, doing, add } = await withBoard();
  const boss = await asAdmin(call, client);
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const [me, mateId] = [(await call('GET', '/me')).data.user.id, (await mate('GET', '/me')).data.user.id];
  const write = (who: typeof call, id: number, text: string) => who('PATCH', `/cards/${id}`, { description: toRichText(text, []) });

  const card = await add('내 일');
  const tried = async (who: typeof call, id: number) => [
    (await who('PATCH', `/cards/${id}`, { title: 'x' })).status,
    (await write(who, id, 'x')).status,
    (await who('POST', `/cards/${id}/move`, { columnId: doing.id })).status,
    (await who('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: 'x', parentId: id })).status,
  ];
  assert.deepEqual(await tried(mate, card.id), [403, 403, 403, 403], 'it is mine');
  assert.equal((await mate('PATCH', `/cards/${card.id}`, { assigneeId: mateId })).status, 403);
  assert.equal((await mate('DELETE', `/cards/${card.id}`)).status, 403);
  assert.equal((await mate('POST', `/cards/${card.id}/comments`, { body: '좋아요' })).status, 201, 'all may say something');
  assert.equal((await mate('GET', `/cards/${card.id}`)).status, 200);

  // Once given, it is theirs. Who made it may still give it again, or delete it.
  await call('PATCH', `/cards/${card.id}`, { assigneeId: mateId });
  assert.deepEqual(await tried(call, card.id), [403, 403, 403, 403]);
  assert.match((await write(call, card.id, 'x')).data.error, /담당자만/);
  assert.equal((await write(mate, card.id, '제가 씁니다')).status, 200);
  assert.equal((await mate('POST', `/cards/${card.id}/move`, { columnId: doing.id })).status, 200);
  const sub = (await mate('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: '하위', parentId: card.id })).data;
  assert.equal((await mate('GET', `/cards/${card.id}`)).status, 200);
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.find((c) => c.id === sub.id)!.assigneeId, mateId, 'first of who makes it');
  await mate('PATCH', `/cards/${sub.id}`, { assigneeId: me });
  assert.equal((await write(mate, sub.id, '하위도 제 일의 일부')).status, 200, 'who has the card has its subtasks');
  assert.equal((await write(call, sub.id, '제 몫')).status, 200);
  await call('PATCH', `/cards/${card.id}`, { assigneeId: me });
  assert.equal((await write(mate, card.id, 'x')).status, 403, 'given back');

  // A card that no one has is not worked on, until who made it gives it to someone.
  await call('PATCH', `/cards/${card.id}`, { assigneeId: null });
  const refused = await write(call, card.id, 'x');
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /담당자가 없는 카드/);
  assert.equal((await mate('PATCH', `/cards/${card.id}`, { assigneeId: mateId })).status, 403);
  assert.equal((await call('PATCH', `/cards/${card.id}`, { assigneeId: me })).status, 200);
  assert.equal((await mate('DELETE', `/cards/${card.id}`)).status, 403);
  assert.equal((await call('DELETE', `/cards/${card.id}`)).status, 200);

  // A process template is changed by who made it, the flow of a process board by who started it.
  const { id: process } = (await call('POST', '/processes', { name: 'P' })).data;
  await call('PATCH', `/processes/${process}`, { steps: [step(1, 1)] });
  assert.equal((await mate('PATCH', `/processes/${process}`, { name: 'Q' })).status, 403);
  assert.equal((await mate('DELETE', `/processes/${process}`)).status, 403);
  assert.equal((await mate('POST', `/processes/${process}/run`, { name: 'R', startDate: '2026-01-05', isPublic: true })).status, 403, 'an 일반멤버 makes no boards');
  await boss('PATCH', `/users/${mateId}`, { role: 'admin' });
  const { boardId: run } = (await mate('POST', `/processes/${process}/run`, { name: 'R', startDate: '2026-01-05', isPublic: true })).data;
  const [s1] = ((await mate('GET', `/boards/${run}`)).data as BoardDetail).cards;
  const change = (who: typeof call) => who('POST', `/boards/${run}/process`, { steps: [{ id: s1.id, days: 2 }], remove: [] });
  assert.equal((await change(call)).status, 403);
  assert.equal((await change(mate)).status, 200);
});

test('who does a card says how it goes in the weekly report, week by week', async () => {
  const { client, call, add } = await withBoard();
  const mate = client();
  await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const card = await add('보고할 일');
  const other = await add('다른 일');
  const [week, next] = ['2026-12-14', '2026-12-21'];
  const notes = async (who: typeof call) =>
    ((await who('GET', `/report-notes?weeks=${week},${next}&ids=${card.id},${other.id}`)).data as { cardId: number; week: string; body: string }[])
      .map((n) => [n.cardId, n.week, n.body]);

  assert.equal((await call('PUT', `/cards/${card.id}/report-notes/${week}`, { body: '  재현 완료  ' })).status, 200);
  assert.equal((await call('PUT', `/cards/${card.id}/report-notes/${next}`, { body: '수정 배포' })).status, 200);
  assert.deepEqual(await notes(call), [[card.id, week, '재현 완료'], [card.id, next, '수정 배포']]);
  assert.deepEqual(await notes(mate), await notes(call), 'all who see the card read it');
  assert.equal((await mate('PUT', `/cards/${card.id}/report-notes/${week}`, { body: '제가 씁니다' })).status, 403, 'only who does it writes');
  assert.equal((await call('PUT', `/cards/${card.id}/report-notes/2026-12-15`, { body: 'x' })).status, 400, 'a week starts on Monday');
  assert.equal((await call('PUT', `/cards/${card.id}/report-notes/${week}`, { body: 'x'.repeat(501) })).status, 400);

  await call('PUT', `/cards/${card.id}/report-notes/${week}`, { body: '' });
  assert.deepEqual(await notes(call), [[card.id, next, '수정 배포']], 'emptied, it is gone');
  await call('DELETE', `/cards/${card.id}`);
  assert.deepEqual(await notes(call), []);
});

test('a team keeps one 주간업무 setting, and the ㆍ of cards come from the list under 보고', async () => {
  const { client, call, add, boardId } = await withBoard();
  const boss = await asAdmin(call, client);
  const mate = client();
  await mate('POST', `/invites/${(await boss('POST', '/invites', { role: 'admin' })).data.token}`, member);
  const path = `/boards/${boardId}/work-report`;
  assert.deepEqual((await call('GET', path)).data, { sources: [], weeks: [1, 1], order: [], dates: {} });

  const other = (await call('POST', '/boards', { name: '다른 보드', isPublic: true })).data.id;
  const secret = (await mate('POST', '/boards', { name: '동료만 보는 보드', isPublic: false })).data.id;
  const own = ((await call('GET', '/boards')).data as { id: number; isPersonal: boolean }[]).find((b) => b.isPersonal)!.id;
  const settings = (sources: number[]) => ({ sources: sources.map((id) => ({ boardId: id, onlyOurs: true })), weeks: [1, 2], order: ['c1', 'b2'], dates: { [`c1@2026-12-14`]: '계속', [`c1i0@2026-12-14`]: '12/16' } });
  assert.equal((await call('PUT', path, settings([other, boardId, own, secret, other]))).status, 200);
  assert.deepEqual((await call('GET', path)).data, settings([other]), 'not the board itself, an own board, one not seen, or one twice');

  assert.equal((await mate('PUT', path, settings([secret]))).status, 200);
  assert.deepEqual((await call('GET', path)).data.sources, [], 'a board one does not see is not shown to them');
  assert.equal((await call('PUT', path, settings([other]))).status, 200);
  assert.deepEqual((await mate('GET', path)).data.sources.map((s: { boardId: number }) => s.boardId), [other, secret], 'nor taken away by them');

  for (const wrong of [{ ...settings([]), weeks: [1, 5] }, { ...settings([]), order: ['x1'] }, { ...settings([]), dates: { 'c1@12-14': '1' } }]) {
    assert.equal((await call('PUT', path, wrong)).status, 400, JSON.stringify(wrong));
  }
  const personal = ((await call('GET', '/boards')).data as { id: number; isPersonal: boolean }[]).find((b) => b.isPersonal)!.id;
  const ownPath = `/boards/${personal}/work-report`;
  assert.equal((await call('PUT', ownPath, { ...settings([other]), weeks: [2, 1] })).status, 200, 'one\'s own board has one too');
  assert.deepEqual((await call('GET', ownPath)).data, { ...settings([]), weeks: [2, 1] }, 'with no other board, as it has all their cards');
  assert.notEqual((await mate('PUT', ownPath, settings([]))).status, 200, 'nor anyone else');
  assert.equal((await client()('GET', path)).status, 401);

  const card = await add('보고할 일');
  const text = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
  const description = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '보고' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [text('자료 정리')] }, { type: 'listItem', content: [text('회의 준비')] }] },
    ],
  };
  assert.equal((await call('PATCH', `/cards/${card.id}`, { description })).status, 200);
  const plain = await add('보고 없는 일');
  const said = ['자료 정리', '회의 준비'].map((text) => ({ text, depth: 0, done: null, date: null }));
  const hidden = (await mate('POST', `/boards/${secret}/cards`, { columnId: ((await mate('GET', `/boards/${secret}`)).data as BoardDetail).columns[0].id, title: '비밀' })).data;
  await mate('PATCH', `/cards/${hidden.id}`, { description });
  const got = (await call('GET', `/report-items?ids=${card.id},${plain.id},${hidden.id}&drafts=${card.id},${plain.id},${hidden.id}`)).data;
  assert.deepEqual(got.items, { [card.id]: said }, 'only cards one sees');
  assert.deepEqual(got.writing, [plain.id], 'a draft only for a card one sees without a list of its own');
  assert.equal(got.now, plain.id, 'and it is being written');
  assert.deepEqual((await mate('GET', `/report-items?ids=${hidden.id}`)).data.items, { [hidden.id]: said });
});

test('a process runs on a day of every week, month, quarter or year, and a short month has its last day', () => {
  const month = (on: number) => ({ every: 'month' as const, on });
  assert.equal(nextRun(month(1), '2026-12-13'), '2027-01-01');
  assert.equal(nextRun(month(13), '2026-12-13'), '2026-12-13');
  assert.equal(nextRun(month(31), '2027-02-01'), '2027-02-28');
  assert.equal(nextRun(month(30), '2028-02-10'), '2028-02-29');
  assert.equal(lastRun(month(1), '2026-12-13'), '2026-12-01');
  assert.equal(lastRun(month(15), '2027-01-10'), '2026-12-15');
  assert.equal(lastRun(month(31), '2027-03-15'), '2027-02-28');
  // 2026-12-13 is a Sunday.
  const week = (on: number) => ({ every: 'week' as const, on });
  assert.equal(nextRun(week(1), '2026-12-13'), '2026-12-14');
  assert.equal(nextRun(week(7), '2026-12-13'), '2026-12-13');
  assert.equal(lastRun(week(1), '2026-12-13'), '2026-12-07');
  assert.equal(lastRun(week(5), '2026-12-16'), '2026-12-11');
  const quarter = { every: 'quarter' as const, on: 5 };
  assert.equal(nextRun(quarter, '2026-12-13'), '2027-01-05');
  assert.equal(nextRun(quarter, '2026-10-02'), '2026-10-05');
  assert.equal(lastRun(quarter, '2026-12-13'), '2026-10-05');
  assert.equal(lastRun(quarter, '2027-01-03'), '2026-10-05');
  const year = { every: 'year' as const, on: 229 };
  assert.equal(nextRun(year, '2026-12-13'), '2027-02-28');
  assert.equal(nextRun(year, '2027-03-01'), '2028-02-29');
  assert.equal(lastRun(year, '2027-02-27'), '2026-02-28');
  // Every working day: not on weekends or public holidays. 2027-03-01 is a holiday, a Monday.
  const day = { every: 'day' as const, on: 1 };
  assert.equal(nextRun(day, '2026-12-14'), '2026-12-14');
  assert.equal(nextRun(day, '2026-12-12'), '2026-12-14');
  assert.equal(nextRun(day, '2027-02-27'), '2027-03-02');
  assert.equal(lastRun(day, '2026-12-14'), '2026-12-14');
  assert.equal(lastRun(day, '2026-12-13'), '2026-12-11');
  assert.equal(lastRun(day, '2027-03-01'), '2027-02-26');
  assert.equal(runName('일일 점검', 'day', '2026-12-14'), '일일 점검 12월 14일');
  assert.equal(runName('유연근무제 신청', 'month', '2027-01-01'), '유연근무제 신청 2027년 1월');
  assert.equal(runName('주간 보고', 'week', '2026-12-14'), '주간 보고 12월 14일');
  assert.equal(runName('결산', 'quarter', '2026-10-05'), '결산 2026년 4분기');
  assert.equal(runName('연말정산', 'year', '2027-01-15'), '연말정산 2027년');
});

test('a process can run by itself on a day of every month, for who made it, into a board of its own or one there is', async () => {
  const { app, db, client, call } = await withBoard();
  const invite = (await call('POST', '/invites')).data;
  const mate = client();
  await mate('POST', `/invites/${invite.token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id;
  const me = (await call('GET', '/me')).data.user.id;
  const { id } = (await call('POST', '/processes', { name: '유연근무제 신청' })).data;
  const template = async () => ((await call('GET', '/processes')).data as Process[]).find((p) => p.id === id)!;
  const save = (patch: object) => call('PATCH', `/processes/${id}`, patch);
  const pick = (p: Process, keys: (keyof Process)[]) => Object.fromEntries(keys.map((k) => [k, p[k]]));
  await save({ steps: [step(1, 1, [], { title: '유연근무제 신청', assigneeId: mateId })] });
  assert.equal((await mate('PATCH', `/processes/${id}`, { repeat: { every: 'month', on: 1 } })).status, 403, 'only who made it');
  assert.equal((await save({ repeat: { every: 'month', on: 32 } })).status, 400);
  assert.equal((await save({ repeat: { every: 'week', on: 8 } })).status, 400);
  assert.equal((await save({ repeat: { every: 'day', on: 2 } })).status, 400);
  assert.equal((await save({ repeat: { every: 'year', on: 230 } })).status, 400, 'no 30th of February');

  // Running every month makes it repeated.
  assert.equal((await save({ repeat: { every: 'month', on: 1 } })).status, 200);
  assert.deepEqual(pick(await template(), ['isRepeated', 'repeat', 'nextRun']), { isRepeated: true, repeat: { every: 'month', on: 1 }, nextRun: nextRun({ every: 'month', on: 1 }, dayAfter(localDay())) });

  // Set on its day, it begins the next time: not at once, beside what is made by hand that day.
  const day = localDay();
  const weekday = ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  await save({ repeat: { every: 'week', on: weekday } });
  assert.equal((await template()).nextRun, nextRun({ every: 'week', on: weekday }, dayAfter(day)));
  assert.notEqual((await template()).nextRun, day);
  assert.equal(app.repeats.runDue(day), 0);
  // Made by hand on its day: that time is done.
  db.prepare('UPDATE processes SET next_run = ? WHERE id = ?').run(day, id);
  const byHand = (await call('POST', `/processes/${id}/run`, { name: '손으로', startDate: day, isPublic: true })).data;
  assert.ok(byHand.boardId);
  assert.ok((await template()).nextRun! > day);
  assert.equal(app.repeats.runDue(day), 0, 'not twice that day');
  await call('DELETE', `/boards/${byHand.boardId}`);
  db.prepare('DELETE FROM process_runs WHERE process_id = ?').run(id);
  // Every working day: on Friday, then on Monday.
  await save({ repeat: { every: 'day', on: 1 } });
  db.prepare('UPDATE processes SET next_run = ? WHERE id = ?').run('2027-01-08', id);
  assert.equal(app.repeats.runDue('2027-01-08'), 1);
  assert.equal(app.repeats.runDue('2027-01-08'), 0, 'once a day');
  assert.equal((await template()).nextRun, '2027-01-11');
  assert.equal(app.repeats.runDue('2027-01-09'), 0, 'not on Saturday');
  assert.deepEqual((await template()).runs.map((r) => r.name), ['유연근무제 신청 1월 8일']);
  for (const r of (await template()).runs) await call('DELETE', `/boards/${r.boardId}`);
  db.prepare('DELETE FROM process_runs WHERE process_id = ?').run(id);
  await save({ repeat: { every: 'month', on: 1 } });

  db.prepare('UPDATE processes SET next_run = ? WHERE id = ?').run('2027-01-01', id);
  assert.equal(app.repeats.runDue('2026-12-31'), 0, 'not before its day');
  // The server was down on the 1st: it is made up on the 3rd, with the day it should have been.
  assert.equal(app.repeats.runDue('2027-01-03'), 1);
  assert.equal(app.repeats.runDue('2027-01-03'), 0, 'once a month');
  let runs = (await template()).runs;
  assert.deepEqual(runs.map((r) => [r.name, r.startDate, r.startedBy, r.cards]), [['유연근무제 신청 2027년 1월', '2027-01-01', me, 1]]);
  assert.equal((await template()).nextRun, '2027-02-01');
  const [card] = ((await call('GET', `/boards/${runs[0].boardId}`)).data as BoardDetail).cards;
  assert.deepEqual([card.title, card.assigneeId], ['유연근무제 신청', mateId]);
  assert.ok(((await mate('GET', '/notices')).data as Notice[]).some((n) => n.kind === 'assigned' && n.cardId === card.id), 'who does it hears of it');

  assert.equal(app.repeats.runDue('2027-02-01'), 1);
  runs = (await template()).runs;
  assert.deepEqual(runs.map((r) => r.name), ['유연근무제 신청 2027년 2월', '유연근무제 신청 2027년 1월']);

  // Into a board there is: a card for the whole, with a subtask for each step, dated as planned.
  await save({ steps: [step(1, 1, [], { title: '신청서 받기', assigneeId: mateId }), step(2, 2, [1], { title: '승인', note: '팀장 확인' })] });
  const team = (await call('POST', '/boards', { name: '인사팀', isPublic: true })).data.id;
  assert.equal((await mate('PATCH', `/processes/${id}`, { boardId: team })).status, 403);
  const mine = ((await mate('GET', '/boards')).data as { id: number; isPersonal: boolean }[]).find((b) => b.isPersonal)!.id;
  assert.equal((await save({ boardId: mine })).status, 404, 'not the own board of someone else');
  assert.equal((await save({ boardId: team })).status, 200);
  assert.equal((await template()).boardId, team);
  assert.equal(app.repeats.runDue('2027-03-01'), 1);
  const board = (await call('GET', `/boards/${team}`)).data as BoardDetail;
  const whole = board.cards.find((c) => c.parentId === null)!;
  const subtasks = board.cards.filter((c) => c.parentId === whole.id);
  // The 1st of March is a holiday, so the work begins on the 2nd.
  assert.deepEqual([whole.title, whole.assigneeId, whole.startDate, whole.dueDate, whole.process], ['유연근무제 신청 2027년 3월', me, '2027-03-02', '2027-03-04', null]);
  assert.deepEqual(subtasks.map((c) => [c.title, c.assigneeId, c.startDate, c.dueDate]), [['신청서 받기', mateId, '2027-03-02', '2027-03-02'], ['승인', null, '2027-03-03', '2027-03-04']]);
  assert.equal(((await call('GET', '/boards')).data as { id: number; isProcess: boolean }[]).find((b) => b.id === team)!.isProcess, false, 'still a board of its own kind');
  runs = (await template()).runs;
  assert.deepEqual([runs[0].boardId, runs[0].cardNumber, runs[0].cards, runs[0].done], [team, whole.number, 2, 0]);
  // Made by hand, it can go elsewhere than the template says.
  const made = (await call('POST', `/processes/${id}/run`, { name: '임시', startDate: '2027-03-08', boardId: null, isPublic: true })).data;
  assert.equal(made.cardNumber, undefined);
  assert.notEqual(made.boardId, team);

  // What is not repeated does not run by itself.
  await save({ isRepeated: false });
  assert.deepEqual(pick(await template(), ['isRepeated', 'repeat', 'nextRun']), { isRepeated: false, repeat: null, nextRun: null });
  assert.equal(app.repeats.runDue('2027-04-01'), 0);
});

test('what the AI writes in a guide leaves out the rules that the team has written there already', () => {
  const own = '배포는 화요일과 목요일에만 합니다. 결제 관련 카드에는 PG사 이름을 적습니다.';
  const text = [
    '## 이 보드가 하는 일', '- 웹사이트를 개선합니다.',
    '## 정해진 규칙과 결정', '- 배포는 화요일과 목요일에만 진행합니다.', '* 결제 관련 이슈에는 PG사 이름을 명시해야 합니다. (기존 지침)',
    '## 새 카드에 적을 것', '- 결제 오류: PG사 이름, 에러 유형 등 구체적인 정보를 포함할 것. (#2)',
  ].join('\n');
  assert.equal(withoutOwn(text, own), ['## 이 보드가 하는 일', '- 웹사이트를 개선합니다.', '## 새 카드에 적을 것', '- 결제 오류: PG사 이름, 에러 유형 등 구체적인 정보를 포함할 것. (#2)'].join('\n'));
  assert.equal(withoutOwn(text, ''), text, 'when the team has written nothing');
});

test('a board closed once its work is over is read and searched, changed by nobody, and out of 내 작업 and the calendar', async () => {
  const { client, call, boardId } = await withBoard();
  const mate = await joiner(client, call)(member);
  const columns = (await call('GET', `/boards/${boardId}`)).data.columns as { id: number; isDone: boolean }[];
  const [todo, done] = [columns[0].id, columns.find((k) => k.isDone)!.id];
  const add = async (title: string, columnId: number, more: object = {}) => (await call('POST', `/boards/${boardId}/cards`, { columnId, title, ...more })).data.id as number;
  const given = await add('남은 일', todo, { assigneeId: mate.id, dueDate: '2026-12-10' });
  const loose = await add('담당 없는 일', todo);
  const finished = await add('끝난 일', done);
  const ownOf = async (who: typeof call) => ((await who('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  const mine = async () => ((await mate.call('GET', `/boards/${await ownOf(mate.call)}`)).data as BoardDetail).cards.map((c) => c.title);
  const calendar = async () => [...new Set(((await mate.call('GET', '/calendar?from=2026-12-01&to=2027-01-01')).data.items as { title: string }[]).map((i) => i.title))];
  assert.deepEqual(await mine(), ['남은 일']);
  assert.deepEqual(await calendar(), ['남은 일']);

  // Its owners close it; nobody else does. Not one's own board, nor a board of documents.
  assert.equal((await mate.call('POST', `/boards/${boardId}/close`, {})).status, 403);
  assert.equal((await call('POST', `/boards/${await ownOf(call)}/close`, {})).status, 400);
  const docs = (await call('POST', '/boards', { name: '위키', kind: 'docs', isPublic: true })).data.id as number;
  assert.equal((await call('POST', `/boards/${docs}/close`, {})).status, 400);
  assert.deepEqual((await call('POST', `/boards/${boardId}/close`, {})).data, { moved: 0 });
  assert.equal((await call('POST', `/boards/${boardId}/close`, {})).status, 409);

  const detail = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  assert.ok(detail.board.closedAt);
  assert.equal(detail.canWork, false, 'not even for its owner');
  assert.equal(detail.cards.length, 3, 'all there, to read');
  assert.ok(((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.id === boardId)!.closedAt);
  assert.deepEqual(await mine(), [], 'no longer in 내 작업');
  assert.deepEqual(await calendar(), []);
  const refused = await call('PATCH', `/cards/${given}`, { title: '고침' });
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /종료된 보드/);
  assert.equal((await call('POST', `/boards/${boardId}/cards`, { columnId: todo, title: '새 일' })).status, 403);
  assert.equal((await mate.call('POST', `/cards/${given}/comments`, { body: '아직 남았어요' })).status, 403);
  assert.equal((await call('POST', `/boards/${boardId}/labels`, { name: '급함', color: 'red' })).status, 403);
  const elsewhere = (await call('POST', '/boards', { name: '다음 분기', isPublic: true })).data.id as number;
  const there = (await call('POST', `/boards/${elsewhere}/cards`, { columnId: (await call('GET', `/boards/${elsewhere}`)).data.columns[0].id, title: '옮길 일' })).data.id as number;
  assert.equal((await call('POST', `/cards/${there}/board`, { boardId })).status, 403, 'nothing goes into it');
  // Still found, and still told of on its own.
  assert.deepEqual(((await mate.call('GET', `/search?q=${encodeURIComponent('남은 일')}`)).data as SearchHit[]).map((h) => h.id), [given]);
  assert.equal((await mate.call('GET', `/cards/${given}`)).status, 200);

  // Opened again, as it was.
  assert.equal((await mate.call('DELETE', `/boards/${boardId}/close`)).status, 403);
  assert.equal((await call('DELETE', `/boards/${boardId}/close`)).status, 200);
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).canWork, true);
  assert.deepEqual(await mine(), ['남은 일']);

  // Closed with what is left going on in another board, the cards that are done staying.
  assert.deepEqual((await call('POST', `/boards/${boardId}/close`, { moveTo: elsewhere })).data, { moved: 2 });
  assert.deepEqual(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.map((c) => c.id), [finished]);
  assert.deepEqual(((await call('GET', `/boards/${elsewhere}`)).data as BoardDetail).cards.map((c) => c.id).toSorted(), [given, loose, there].toSorted());
  assert.deepEqual(await mine(), ['남은 일'], 'it goes on, so it is in 내 작업 again');
  // A board closed takes nothing in when it is closed, and a board of documents takes no cards that were work.
  const other = (await call('POST', '/boards', { name: '또 다른 일', isPublic: true })).data.id as number;
  assert.equal((await call('POST', `/boards/${other}/close`, { moveTo: boardId })).status, 403);
  assert.equal((await call('POST', `/boards/${other}/close`, { moveTo: docs })).status, 404);
});

test('the record of a board for its result page: every card linked, who did what, and what was said, as the user sees it', async () => {
  const { client, call, boardId } = await withBoard();
  const mate = await joiner(client, call)(member);
  const columns = (await call('GET', `/boards/${boardId}`)).data.columns as { id: number; isDone: boolean }[];
  const add = async (title: string, columnId: number, more: object = {}) => (await call('POST', `/boards/${boardId}/cards`, { columnId, title, ...more })).data as { id: number; number: number };
  const done = await add('로그인 고침', columns.find((k) => k.isDone)!.id, { assigneeId: mate.id, description: toRichText('세션 저장소를 바꿨다', []) });
  const left = await add('문서 정리', columns[0].id);
  await mate.call('POST', `/cards/${done.id}/comments`, { body: '토큰 만료는 30분으로 정했습니다' });
  await call('POST', `/boards/${boardId}/close`, {});
  const record = await mate.call('GET', `/boards/${boardId}/result-facts`);
  assert.equal(record.status, 200);
  const { facts, name } = record.data as { facts: string; name: string };
  assert.equal(name, ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).board.name);
  assert.match(facts, new RegExp(`- 주소: /b/${boardId}\n`));
  assert.match(facts, /\(종료\)/);
  assert.match(facts, /카드: 완료 1장, 끝나지 않음 1장/);
  assert.match(facts, /# 사람별 완료\n- [^\n]+: 1장/);
  assert.ok(facts.includes(`[#${done.number} 로그인 고침](/b/${boardId}/${done.number})`));
  assert.ok(facts.indexOf(`[#${left.number} 문서 정리]`) > facts.indexOf('# 끝나지 않은 카드'));
  assert.match(facts, /본문: 세션 저장소를 바꿨다/);
  assert.match(facts, /토큰 만료는 30분으로 정했습니다/);
  // Not of a board of documents, nor of one the user does not see.
  const docs = (await call('POST', '/boards', { name: '위키', kind: 'docs', isPublic: true })).data.id as number;
  assert.equal((await call('GET', `/boards/${docs}/result-facts`)).status, 400);
  const hidden = (await call('POST', '/boards', { name: '비밀', isPublic: false })).data.id as number;
  assert.equal((await mate.call('GET', `/boards/${hidden}/result-facts`)).status, 404);
});

test('an import goes on only into a board that who sends it works on: no other admin adds to one they cannot see', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boss = await joiner(client, call)({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const source = 'http://jira.example.com/jira';
  const issue = { key: 'ABC-1', title: '이슈', description: toRichText('본문', []), stage: 'todo', priority: 'medium', startDate: null, dueDate: null, doneDate: null, assignee: null, comments: [] };
  const { id, boardId } = (await call('POST', '/imports/jira', { source, project: 'ABC', name: '비밀 프로젝트' })).data;
  assert.deepEqual((await call('POST', `/imports/${id}/issues`, { issues: [issue] })).data, { added: 1 });
  // While it is public, the 서브관리자 works on it, and may go on with it.
  assert.equal((await boss.call('GET', `/imports/jira?source=${encodeURIComponent(source)}&project=ABC`)).data.boardId, boardId);
  await call('PUT', `/boards/${boardId}/public`, { isPublic: false });
  assert.equal((await boss.call('GET', `/imports/jira?source=${encodeURIComponent(source)}&project=ABC`)).data, null, 'not even its name');
  for (const [path, data] of [[`/imports/${id}/issues`, { issues: [{ ...issue, key: 'ABC-2' }] }], [`/imports/${id}/parents`, { pairs: [] }], [`/imports/${id}/finish`, {}]] as const) {
    assert.equal((await boss.call('POST', path, data)).status, 404, path);
  }
  const file = await boss.call('POST', `/imports/${id}/files?key=ABC-1&attachment=1&sha256=${'0'.repeat(64)}&name=a.txt`, 'x');
  assert.equal(file.status, 404);
  // Their own import of it is a board of their own.
  const theirs = (await boss.call('POST', '/imports/jira', { source, project: 'ABC', name: '팀장의 보드' })).data;
  assert.equal(theirs.isResumed, false);
  assert.notEqual(theirs.boardId, boardId);
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.length, 1, 'nothing more came into the private one');
});

test('who only looks at a board starts no process into it', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boss = await joiner(client, call)({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const boardId = (await call('POST', '/boards', { name: '보는 보드', isPublic: false })).data.id as number;
  await call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'viewer' });
  assert.equal((await boss.call('GET', `/boards/${boardId}`)).status, 200, 'they see it');
  const processId = (await boss.call('POST', '/processes', { name: '월간 점검' })).data.id as number;
  assert.equal((await boss.call('POST', `/processes/${processId}/run`, { name: '12월 점검', startDate: '2026-12-01', boardId, isPublic: true })).status, 403);
  assert.equal((await boss.call('PATCH', `/processes/${processId}`, { boardId })).status, 403);
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.length, 0);
  // Put in as a member, they may.
  await call('PUT', `/boards/${boardId}/members/users/${boss.id}`, { role: 'member' });
  assert.equal((await boss.call('PATCH', `/processes/${processId}`, { boardId })).status, 200);
});

test('a project of Jira comes in as a board of its own, once, and an import cut off goes on from where it was', async () => {
  const { app, client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const token = (await call('POST', '/invites')).data.token;
  const mate = client();
  await mate('POST', `/invites/${token}`, member);
  const mateId = (await mate('GET', '/me')).data.user.id as number;
  const source = 'http://jira.example.com/jira';
  const issue = (n: number, more: object = {}) => ({
    key: `ABC-${n}`, title: `이슈 ${n}`, description: toRichText(`본문 ${n}`, []), stage: (['todo', 'doing', 'done'] as const)[n % 3], priority: 'medium',
    startDate: '2026-09-01', dueDate: null, doneDate: n % 3 === 2 ? '2026-10-02' : null, assignee: null, comments: [], ...more,
  });

  // Admins only: 서브관리자 too, not 일반멤버.
  assert.equal((await mate('POST', '/imports/jira', { source, project: 'ABC', name: '사전 협의' })).status, 403);
  const boss = await joiner(client, call)({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  assert.equal((await boss.call('GET', `/imports/jira?source=${encodeURIComponent(source)}&project=XYZ`)).status, 200);
  assert.equal((await boss.call('POST', '/imports/jira', { source, project: 'XYZ', name: '팀장이 가져온 보드' })).status, 200);
  assert.equal((await call('GET', `/imports/jira?source=${encodeURIComponent(source)}&project=ABC`)).data, null);
  const start = await call('POST', '/imports/jira', { source, project: 'ABC', name: '사전 협의' });
  assert.equal(start.status, 200);
  assert.equal(start.data.isResumed, false);
  const { id, boardId } = start.data;

  const first = await call('POST', `/imports/${id}/issues`, {
    issues: [
      issue(1, { assignee: 'MEMBER@example.com', comments: ['Jira · 박민수 · 2026-10-01 10:00\n첫 댓글', 'Jira · 김서연 · 2026-10-01 11:00\n둘째'] }),
      issue(2),
      issue(3, { assignee: 'nobody@example.com' }),
    ],
  });
  assert.deepEqual(first.data, { added: 3 });
  // Sent again, as after a cut: nothing twice.
  // A picture stands for an attachment by its number until the attachment is in, of this issue or another.
  const pictures = { type: 'doc', content: [{ type: 'image', attrs: { file: 'jira_103', name: '_thumb_103.png' } }, { type: 'image', attrs: { file: 'jira_999', name: '없는 그림.png' } }] };
  assert.deepEqual((await call('POST', `/imports/${id}/issues`, { issues: [issue(1), issue(4, { description: pictures })] })).data, { added: 1 });
  const board = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  assert.equal(board.board.name, '사전 협의');
  assert.deepEqual(board.columns.map((c) => c.name), ['할 일', '진행 중', '완료']);
  const card = (key: number) => board.cards.find((c) => c.title === `이슈 ${key}`)!;
  assert.equal(board.cards.length, 4);
  assert.deepEqual([1, 2, 3, 4].map((n) => board.columns.findIndex((c) => c.id === card(n).columnId)), [1, 2, 0, 1]);
  assert.equal(card(1).assigneeId, mateId, 'given to the one with that email, who works on the board through the organization');
  assert.equal(card(3).assigneeId, null);
  assert.equal(card(2).doneDate, '2026-10-02');
  assert.equal(card(1).commentCount, 2);
  const comments = (await call('GET', `/cards/${card(1).id}`)).data.comments;
  assert.match(comments[0].body, /^Jira · 박민수/);
  // Nobody is told of what came in.
  assert.deepEqual((await mate('GET', '/notices')).data, []);

  // Sub-tasks, once all are in. One under a sub-task cannot be, and says so.
  const linked = await call('POST', `/imports/${id}/parents`, { pairs: [{ key: 'ABC-2', parent: 'ABC-1' }, { key: 'ABC-4', parent: 'ABC-2' }, { key: 'ABC-9', parent: 'ABC-1' }] });
  assert.deepEqual(linked.data, { linked: 1, failed: ['ABC-4', 'ABC-9'] });
  assert.deepEqual((await call('POST', `/imports/${id}/parents`, { pairs: [{ key: 'ABC-2', parent: 'ABC-1' }] })).data, { linked: 0, failed: [] });

  // An attachment is kept only as the export wrote it down.
  const cookie = (await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const send = (attachment: string, body: string, hash = sha(body), key = 'ABC-1') =>
    app.request(`/api/imports/${id}/files?key=${key}&attachment=${attachment}&sha256=${hash}&name=${encodeURIComponent('보고서.txt')}`, { method: 'POST', headers: { 'x-mira': '1', cookie, 'content-type': 'text/plain' }, body });
  assert.equal((await send('101', '내용', sha('다른 내용'))).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files').get()!.n, 0, 'a broken one is not kept');
  assert.deepEqual(await (await send('101', '내용')).json(), { added: true });
  assert.deepEqual(await (await send('101', '내용')).json(), { added: false });
  assert.equal((await send('102', 'x', sha('x'), 'ABC-77')).status, 404);
  // Attachments are past the 1 MB that other requests may hold, up to the limit of files.
  const big = 'ㄱ'.repeat(1_000_000);
  assert.deepEqual(await (await send('103', big)).json(), { added: true });
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.find((c) => c.title === '이슈 1')!.fileCount, 2);

  // Started again with the same file, it goes on in the same board, and says what is in.
  const again = await call('POST', '/imports/jira', { source, project: 'ABC', name: '다른 이름' });
  assert.deepEqual([again.data.id, again.data.boardId, again.data.isResumed], [id, boardId, true]);
  assert.deepEqual(again.data.issues.sort(), ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4']);
  assert.deepEqual(again.data.files.sort(), ['101', '103']);
  assert.deepEqual((await call('GET', `/imports/jira?source=${encodeURIComponent(source)}&project=ABC`)).data, { boardId, boardName: '사전 협의', issues: 4 });
  assert.deepEqual((await call('POST', `/imports/${id}/finish`)).data, { ok: true, issues: 4 });
  const shown = JSON.parse(db.prepare("SELECT description FROM cards WHERE title = '이슈 4'").get()!.description as string);
  const file = db.prepare("SELECT id FROM files WHERE size = 3000000").get()!.id;
  assert.deepEqual(shown.content, [
    { type: 'image', attrs: { file, name: '보고서.txt' } },
    { type: 'paragraph', content: [{ type: 'text', text: '[그림: 없는 그림.png]' }] },
  ]);
  assert.ok((await call('GET', '/audit')).data.some((e: { action: string; detail: string }) => e.action === 'jira-import' && e.detail === 'ABC 4건'));

  // Once the board is deleted, the project comes in again into a new one.
  await call('DELETE', `/boards/${boardId}`);
  assert.equal((await call('POST', `/imports/${id}/issues`, { issues: [issue(5)] })).status, 404);
  const fresh = await call('POST', '/imports/jira', { source, project: 'ABC', name: '사전 협의' });
  assert.equal(fresh.data.isResumed, false);
  assert.notEqual(fresh.data.id, id);
  assert.equal(((await call('GET', `/boards/${fresh.data.boardId}`)).data as BoardDetail).cards.length, 0);
  assert.deepEqual(fresh.data.issues, []);
});

test('a board of Trello or rows of a CSV file come in as a board, with labels, and a board goes out as CSV', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const card = (key: string, more: object = {}) => ({
    key, title: `카드 ${key}`, description: toRichText(`본문 ${key}`, []), stage: 'todo', priority: 'medium',
    startDate: null, dueDate: null, doneDate: null, assignee: null, comments: [], ...more,
  });
  // A source that is not an address is only one of those named.
  assert.equal((await call('POST', '/imports/jira', { source: 'asana', project: 'x', name: 'x' })).status, 400);
  const start = await call('POST', '/imports/jira', { source: 'trello', project: '5f1a2b3c4d', name: '홈페이지 개편' });
  assert.equal(start.status, 200);
  const { id, boardId } = start.data;
  const labels = [{ name: '디자인', color: 'blue' }, { name: '급함', color: 'red' }];
  assert.deepEqual((await call('POST', `/imports/${id}/issues`, {
    issues: [card('a1', { labels, priority: 'high', dueDate: '2026-12-24', assignee: admin.email }), card('b2', { labels: [labels[0]], stage: 'done', doneDate: '2026-12-01' }), card('c3')],
  })).data, { added: 3 });
  await call('POST', `/imports/${id}/parents`, { pairs: [{ key: 'c3', parent: 'a1' }] });
  assert.deepEqual((await call('POST', `/imports/${id}/finish`)).data, { ok: true, issues: 3 });
  const board = (await call('GET', `/boards/${boardId}`)).data as BoardDetail;
  assert.deepEqual(board.labels.map((l) => [l.name, l.color]), [['급함', 'red'], ['디자인', 'blue']], 'one label for each name');
  assert.equal(board.cards.find((c) => c.title === '카드 a1')!.labelIds.length, 2);
  assert.ok((await call('GET', '/audit')).data.some((e: { action: string; detail: string }) => e.action === 'board-import' && e.detail === 'Trello · 홈페이지 개편 · 3건'));

  // Out as CSV: with a BOM for Excel, the names of the columns as the import reads them, and a cell kept from being a formula.
  const a1 = board.cards.find((c) => c.title === '카드 a1')!;
  await call('PATCH', `/cards/${board.cards.find((c) => c.title === '카드 b2')!.id}`, { title: '=SUM(A1:A2), "따옴표"' });
  const cookie = (await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
  const res = await app.request(`/api/boards/${boardId}/export.csv`, { headers: { cookie } });
  assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.match(res.headers.get('content-disposition')!, /filename\*=UTF-8''%ED%99%88/);
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
  assert.equal(text[0], '﻿');
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(lines[0], '번호,제목,상태,우선순위,담당자,담당자 이메일,시작일,마감일,완료일,라벨,상위 번호,설명,링크');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith(`${a1.number},카드 a1,할 일,높음,${admin.name},admin@example.com,,2026-12-24,,"디자인, 급함",,본문 a1,http`), lines[1]);
  assert.ok(lines[2].includes(`,"'=SUM(A1:A2), ""따옴표""",완료,보통,`), lines[2]);
  assert.ok(lines[3].includes(`,${a1.number},본문 c3,`), lines[3]);
  const english = new TextDecoder().decode(await (await app.request(`/api/boards/${boardId}/export.csv?lang=en`, { headers: { cookie } })).arrayBuffer());
  assert.match(english, /^Number,Title,Status,Priority,Assignee,Assignee email,/);

  // Someone else's own board is not theirs to take out.
  const token = (await call('POST', '/invites')).data.token;
  const mate = client();
  await mate('POST', `/invites/${token}`, member);
  const own = ((await mate('GET', '/boards')).data as { id: number; isPersonal: boolean }[]).find((b) => b.isPersonal)!;
  assert.equal((await app.request(`/api/boards/${own.id}/export.csv`, { headers: { cookie } })).status, 404);
});

test('of the admins there were, the first becomes the 슈퍼관리자', () => {
  const roles = (users: string) => {
    const db = new DatabaseSync(':memory:');
    migrate(db, 45);
    db.exec(`INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES ${users}`);
    migrate(db);
    return db.prepare('SELECT role FROM users ORDER BY id').all().map((r) => r.role);
  };
  assert.deepEqual(roles(`(1, 'A', 'a@example.com', '', 'admin', ''), (2, 'B', 'b@example.com', '', 'admin', ''), (3, 'C', 'c@example.com', '', 'member', '')`), ['super', 'admin', 'member']);
  assert.deepEqual(roles(`(1, 'A', 'a@example.com', '', 'member', ''), (2, 'B', 'b@example.com', '', 'admin', ''), (3, 'C', 'c@example.com', '', 'admin', '')`), ['member', 'super', 'admin']);
});

test('a database behind the migrations is told apart, so that the server backs it up before changing it', () => {
  const path = join(mkdtempSync(join(temp, 'behind-')), 'mira.db');
  assert.equal(isBehind(path), false, 'none yet');
  const old = new DatabaseSync(path);
  migrate(old, 50);
  old.close();
  assert.equal(isBehind(path), true);
  openDb(path).close();
  assert.equal(isBehind(path), false);
});

test('the health of the server needs no login and says its version', async () => {
  const { client } = setup();
  const { status, data } = await client()('GET', '/health');
  assert.equal(status, 200);
  assert.deepEqual(data, { ok: true, version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version });
});

test('a new server starts with the AI on only where a model answers to talk with, and it is turned on only so', async () => {
  const before = process.env.AI_SETUP_CHECK;
  delete process.env.AI_SETUP_CHECK;
  let models: { id: string; type?: string }[] = [];
  const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: models })));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  try {
    const offline = setup().client();
    await offline('POST', '/setup', admin);
    assert.equal((await offline('GET', '/ai/feature')).data.enabled, false);
    const refused = await offline('PATCH', '/ai/feature', { enabled: true });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /^AI 서버에 연결할 수 없습니다/);
    assert.equal((await offline('GET', '/ai/feature')).data.enabled, false);

    // As on a computer where LM Studio has only embedding models.
    models = [{ id: 'text-embedding-nomic-embed-text-v1.5', type: 'embeddings' }, { id: 'text-embedding-bge-m3', type: 'embeddings' }];
    const embeddingOnly = setup({ url, embedModel: 'text-embedding-bge-m3' }).client();
    await embeddingOnly('POST', '/setup', admin);
    assert.equal((await embeddingOnly('GET', '/ai/feature')).data.enabled, false);
    assert.match((await embeddingOnly('PATCH', '/ai/feature', { enabled: true })).data.error, /대화용 모델이 없습니다/);

    models = [{ id: 'google/gemma-4-e4b' }];
    const chatOnly = setup({ url, embedModel: 'text-embedding-bge-m3' }).client();
    await chatOnly('POST', '/setup', admin);
    assert.equal((await chatOnly('GET', '/ai/feature')).data.enabled, true);
    assert.equal((await chatOnly('GET', '/ai/features')).data.search, false, 'no search by meaning without the embedding model');
    assert.equal((await chatOnly('GET', '/ai/features')).data.summaries, true);

    models = [{ id: 'google/gemma-4-e4b' }, { id: 'text-embedding-bge-m3', type: 'embeddings' }];
    const both = setup({ url, embedModel: 'text-embedding-bge-m3' }).client();
    await both('POST', '/setup', admin);
    assert.equal((await both('GET', '/ai/features')).data.search, true);
    // Turned off, it comes on again while the model is there.
    assert.equal((await both('PATCH', '/ai/feature', { enabled: false })).data.enabled, false);
    assert.equal((await both('PATCH', '/ai/feature', { enabled: true })).data.enabled, true);
  } finally {
    server.close();
    process.env.AI_SETUP_CHECK = before;
  }
});

test('search by meaning is turned on only where the embedding model is, and says why it finds nothing', async () => {
  const before = process.env.AI_SETUP_CHECK;
  delete process.env.AI_SETUP_CHECK;
  let models: { id: string; type?: string }[] = [{ id: 'google/gemma-4-e4b' }];
  const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: models })));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const call = setup({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, embedModel: 'text-embedding-bge-m3' }).client();
    await call('POST', '/setup', admin);
    assert.equal((await call('GET', '/ai/features')).data.search, false);
    const refused = await call('PATCH', '/ai/features', { search: true });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /임베딩 모델\(bge-m3\)이 없어/);
    assert.equal((await call('PATCH', '/ai/features', { chat: false })).status, 200, 'the others change as before');
    models = [...models, { id: 'text-embedding-bge-m3', type: 'embeddings' }];
    assert.equal((await call('PATCH', '/ai/features', { search: true })).data.search, true);
  } finally {
    server.close();
    process.env.AI_SETUP_CHECK = before;
  }
  // Where no AI server answers.
  const offline = setup().client();
  await offline('POST', '/setup', admin);
  assert.deepEqual((await offline('GET', '/search/similar?q=결제 오류')).data, { unavailable: 'offline' });
});

test('the 슈퍼관리자 chooses the embedding model among those on the server, once it makes one, and every card is read again', async () => {
  const before = process.env.AI_SETUP_CHECK;
  delete process.env.AI_SETUP_CHECK;
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ data: [{ id: 'google/gemma-4-e4b' }, { id: 'text-embedding-bge-m3', type: 'embeddings' }, { id: 'multilingual-e5-large' }, { id: 'qwen3-embedding-0.6b' }] }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const { model, input } = JSON.parse(text) as { model: string; input: string[] };
    asked.push(model);
    if (model === 'qwen3-embedding-0.6b') return res.writeHead(404).end('{"error":"model not found"}');
    res.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0.5] })) }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const { client } = setup({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, embedModel: 'text-embedding-bge-m3' });
    const call = client();
    await call('POST', '/setup', admin);
    const models = (await call('GET', '/ai/models')).data;
    assert.deepEqual(models.models.map((m: { id: string }) => m.id), ['google/gemma-4-e4b'], 'embedding models are not offered to talk with');
    assert.deepEqual(models.embeddings, ['text-embedding-bge-m3', 'multilingual-e5-large', 'qwen3-embedding-0.6b']);
    assert.deepEqual([models.embedModel, models.embedChosen, models.embedDefault], ['text-embedding-bge-m3', null, 'text-embedding-bge-m3']);

    const refused = await call('PATCH', '/ai/embed-model', { chosen: 'qwen3-embedding-0.6b' });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /임베딩을 만들 수 없습니다/);
    assert.equal((await call('GET', '/ai/models')).data.embedModel, 'text-embedding-bge-m3');

    const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
    const columnId = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns[0].id;
    await call('POST', `/boards/${boardId}/cards`, { columnId, title: '결제 실패' });
    await new Promise((done) => setTimeout(done, 1800));
    asked.length = 0;
    assert.equal((await call('PATCH', '/ai/embed-model', { chosen: 'multilingual-e5-large' })).status, 200);
    assert.deepEqual([(await call('GET', '/ai/models')).data.embedModel, (await call('GET', '/ai/models')).data.embedChosen], ['multilingual-e5-large', 'multilingual-e5-large']);
    await new Promise((done) => setTimeout(done, 300));
    assert.ok(asked.filter((m) => m === 'multilingual-e5-large').length >= 2, 'tried, then every card read again with it');
    assert.equal((await call('GET', '/ai/features')).data.search, true);
    assert.equal((await call('PATCH', '/ai/embed-model', { chosen: null })).status, 200);
    assert.equal((await call('GET', '/ai/models')).data.embedModel, 'text-embedding-bge-m3', 'back to the server\'s own');
    const member = client();
    assert.equal((await member('PATCH', '/ai/embed-model', { chosen: null })).status, 401);
  } finally {
    server.close();
    process.env.AI_SETUP_CHECK = before;
  }
});

test('a 슈퍼관리자 sees and changes every team board without being on it, but not the own boards of people', async () => {
  const { client } = setup();
  const boss = client();
  await boss('POST', '/setup', admin);
  const join = async (who: typeof member) => {
    const other = client();
    await other('POST', `/invites/${(await boss('POST', '/invites')).data.token}`, who);
    return { call: other, id: (await other('GET', '/me')).data.user.id as number };
  };
  const mate = await join(member);
  const lead = await join({ name: '팀장', email: 'lead@example.com', password: 'password-3' });
  await boss('PATCH', `/users/${lead.id}`, { role: 'admin' });

  // A private board only the mate is on, which another 서브관리자 made for them.
  const other = await join({ name: '다른 팀장', email: 'other@example.com', password: 'password-4' });
  await boss('PATCH', `/users/${other.id}`, { role: 'admin' });
  const secret = (await other.call('POST', '/boards', { name: '동료만', isPublic: false })).data.id as number;
  await other.call('PUT', `/boards/${secret}/members/users/${mate.id}`, { role: 'owner' });
  await mate.call('DELETE', `/boards/${secret}/members/users/${other.id}`);
  const detail = (who: typeof boss) => who('GET', `/boards/${secret}`);
  const { columns: [todo] } = (await detail(mate.call)).data as BoardDetail;
  const card = (await mate.call('POST', `/boards/${secret}/cards`, { columnId: todo.id, title: '동료 일' })).data.id as number;
  await mate.call('PATCH', `/cards/${card}`, { assigneeId: mate.id });
  const said = (await mate.call('POST', `/cards/${card}/comments`, { body: '지울 말' })).data.id as number;

  assert.equal((await detail(lead.call)).status, 404, 'a 관리자 sees only the boards they are on');
  assert.equal((await detail(boss)).status, 200);
  assert.equal(((await detail(boss)).data as BoardDetail).isOwner, true, 'and runs it');
  assert.ok(((await boss('GET', '/boards')).data as BoardItem[]).some((b) => b.id === secret));
  // The card is the mate's, and a 슈퍼관리자 may still do anything with it.
  assert.equal((await boss('PATCH', `/cards/${card}`, { title: '고친 일' })).status, 200);
  assert.equal((await boss('POST', `/cards/${card}/move`, { columnId: ((await detail(boss)).data as BoardDetail).columns[1].id })).status, 200);
  assert.equal((await lead.call('DELETE', `/comments/${said}`)).status, 404, 'a 관리자 not on the board has nothing of it to take away');
  assert.equal((await boss('DELETE', `/comments/${said}`)).status, 200, 'any comment on a team board');
  assert.equal((await boss('PATCH', `/boards/${secret}`, { name: '이름 바꿈' })).status, 200);

  // The own board of the mate stays theirs.
  const own = ((await mate.call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  assert.equal((await boss('GET', `/boards/${own}`)).data.cards?.length ?? 0, 0);
  const { columns: [ownTodo] } = (await mate.call('GET', `/boards/${own}`)).data as BoardDetail;
  const mine = (await mate.call('POST', `/boards/${own}/cards`, { columnId: ownTodo.id, title: '내 할 일' })).data.id as number;
  assert.equal((await boss('GET', `/cards/${mine}`)).status, 404);
  assert.equal((await boss('PATCH', `/cards/${mine}`, { title: 'x' })).status, 404);

  // Settings of the system are the 슈퍼관리자's; the people a 서브관리자 brought in, theirs too.
  for (const path of ['/backups', '/storage', '/ai/server', '/ai/models', '/summary-batch', '/admin/mail']) assert.equal((await lead.call('GET', path)).status, 403, path);
  assert.equal((await lead.call('PUT', '/admin/otp', { required: true })).status, 403);
  assert.equal((await lead.call('POST', '/agents', { name: '봇' })).status, 403);
  assert.equal((await lead.call('GET', '/audit')).status, 200);
  assert.equal((await lead.call('POST', `/users/${mate.id}/reset`)).status, 403, 'whom the 슈퍼관리자 brought in is theirs to look after');
  const theirs = client();
  await theirs('POST', `/invites/${(await lead.call('POST', '/invites')).data.token}`, { name: '새 팀원', email: 'new@example.com', password: 'password-5' });
  const theirsId = (await theirs('GET', '/me')).data.user.id as number;
  assert.equal((await lead.call('POST', `/users/${theirsId}/reset`)).status, 200);
  assert.equal((await lead.call('PATCH', `/users/${theirsId}`, { active: false })).status, 200);
});

test('a board that does not open says whether it was deleted or the user is no longer in it', async () => {
  const { client, call } = await withBoard();
  const join = joiner(client, call);
  const mate = await join(member);
  const mateId = (await mate.call('GET', '/me')).data.user.id as number;
  const shut = (await call('POST', '/boards', { name: '비밀', isPublic: true })).data.id;
  await call('PUT', `/boards/${shut}/public`, { isPublic: false });
  const refused = await mate.call('GET', `/boards/${shut}`);
  assert.equal(refused.status, 404);
  assert.match(refused.data.error, /볼 권한이 없습니다/);
  assert.equal((await call('PUT', `/boards/${shut}/members/users/${mateId}`, { role: 'member' })).status, 200);
  assert.equal((await mate.call('GET', `/boards/${shut}`)).status, 200);
  await call('DELETE', `/boards/${shut}`);
  const gone = await mate.call('GET', `/boards/${shut}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.data.error, '보드가 삭제되었습니다.');
});

test('who is new is met by 도움말 once, by itself, and who was there before is not', async () => {
  const { call, client } = await withBoard();
  assert.equal((await call('GET', '/me')).data.greet, undefined, 'not where it is off');
  process.env.HELP_GREETING = 'on';
  const mate = client();
  try {
    await mate('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  } finally {
    process.env.HELP_GREETING = 'off';
  }
  assert.equal((await mate('GET', '/me')).data.greet, true);
  assert.equal((await mate('POST', '/me/greeted')).status, 200);
  assert.equal((await mate('GET', '/me')).data.greet, undefined, 'once');
});

test('links on the top bar: a 슈퍼관리자 keeps them for the team, a 서브관리자 for who they brought in', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const join = joiner(client, call);
  const lead = await join({ name: '팀장', email: 'lead@example.com', password: 'password-3' }, { role: 'admin' });
  const other = await join({ name: '다른 팀장', email: 'other@example.com', password: 'password-4' }, { role: 'admin' });
  const mate = await join(member, undefined, lead.call);
  const outsider = await join({ name: '외주', email: 'out@example.com', password: 'password-5' }, { boardId: (await lead.call('POST', '/boards', { name: '외주 보드', isPublic: true })).data.id }, lead.call);
  const names = async (who: typeof call) => ((await who('GET', '/links')).data as SystemLink[]).map((l) => `${l.isTeamWide ? '팀' : l.ownerName}:${l.name}${l.canEdit ? '*' : ''}`);

  assert.equal((await call('POST', '/links', { name: '그룹웨어', url: 'https://gw.example.com' })).status, 200);
  assert.equal((await lead.call('POST', '/links', { name: '디자인 서버', url: 'http://10.0.0.5:8080/' })).status, 200);
  assert.equal((await other.call('POST', '/links', { name: '회계', url: 'https://acc.example.com' })).status, 200);
  assert.equal((await mate.call('POST', '/links', { name: '내 것', url: 'https://x.example.com' })).status, 403, '일반멤버는 등록하지 못함');
  for (const url of ['javascript:alert(1)', 'gw.example.com', 'https:// 띄어쓰기']) {
    assert.equal((await call('POST', '/links', { name: '나쁜 주소', url })).status, 400, url);
  }

  assert.deepEqual(await names(mate.call), ['팀:그룹웨어', '팀장:디자인 서버'], '팀 전체와 데려온 사람의 것만');
  assert.deepEqual(await names(lead.call), ['팀:그룹웨어', '팀장:디자인 서버*']);
  assert.deepEqual(await names(other.call), ['팀:그룹웨어', '다른 팀장:회계*']);
  assert.deepEqual(await names(call), ['팀:그룹웨어*', '다른 팀장:회계*', '팀장:디자인 서버*'], '슈퍼관리자는 모두 보고 고침');
  assert.deepEqual(await names(outsider.call), [], '외부는 보지 못함');

  const id = (name: string) => names(call).then(async () => ((await call('GET', '/links')).data as SystemLink[]).find((l) => l.name === name)!.id);
  assert.equal((await other.call('PATCH', `/links/${await id('디자인 서버')}`, { name: '내 것으로', url: 'https://x.example.com' })).status, 403, '남의 것은 고치지 못함');
  assert.equal((await lead.call('PATCH', `/links/${await id('디자인 서버')}`, { name: '디자인', url: 'http://10.0.0.6/' })).status, 200);
  assert.equal((await call('DELETE', `/links/${await id('회계')}`)).status, 200, '슈퍼관리자는 남의 것도 지움');
  assert.deepEqual(await names(lead.call), ['팀:그룹웨어', '팀장:디자인*']);
  assert.deepEqual(await names(other.call), ['팀:그룹웨어']);
  const log = ((await call('GET', '/audit')).data as { action: string; detail: string }[]).filter((e) => e.action.startsWith('link-')).map((e) => `${e.action} ${e.detail}`);
  assert.deepEqual(log.toSorted(), ['link-add 그룹웨어', 'link-add 디자인 서버', 'link-add 회계', 'link-delete 회계', 'link-edit 디자인'].toSorted());
});

test('a label in flight is discarded and recomputed when the title changes', { timeout: 10000 }, async () => {
  let release!: (res: ServerResponse) => void;
  const pending = new Promise<ServerResponse>((resolve) => { release = resolve; });
  const llm = await fakeLlm((request, res) => {
    if (request.input) return res.end(JSON.stringify({ data: [] }));
    if (request.messages[1].content.includes('예산 정리')) return release(res);
    res.end(chunk({ content: '수리' }, 'stop'));
  }, [{ id: 'small', type: 'llm', state: 'loaded' }], 20);
  try {
    const id = (await llm.call('POST', '/boards', { name: 'B', isPublic: true })).data.id;
    const board = async () => (await llm.call('GET', '/boards/' + id)).data as BoardDetail;
    const card = (await llm.call('POST', '/boards/' + id + '/cards', { columnId: (await board()).columns[0].id, title: '예산 정리' })).data;
    const response = await pending;
    assert.equal((await llm.call('PATCH', '/cards/' + card.id, { title: '프린터 고장 수리' })).status, 200);
    response.end(chunk({ content: '재무' }, 'stop'));
    for (let i = 0; i < 100 && !(await board()).cards[0].labelIds.length; i++) await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual((await board()).labels.map((l) => l.name), ['수리']);
  } finally {
    llm.close();
  }
});

test('someone puts boards among their favorites, which are theirs alone, and takes them out again', async () => {
  const { client, call, boardId } = await withBoard();
  const jun = client();
  await jun('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const other = (await call('POST', '/boards', { name: '문서', kind: 'docs', isPublic: true })).data.id as number;
  const hidden = (await call('POST', '/boards', { name: '비밀', isPublic: false })).data.id as number;
  const starred = async (who: typeof call) => ((await who('GET', '/boards')).data as BoardItem[]).filter((b) => b.starredAt).map((b) => b.id);
  assert.deepEqual(await starred(call), []);
  assert.equal((await call('PUT', `/boards/${other}/star`)).status, 200);
  assert.equal((await call('PUT', `/boards/${boardId}/star`)).status, 200);
  assert.equal((await call('PUT', `/boards/${boardId}/star`)).status, 200, 'twice is once');
  assert.deepEqual((await starred(call)).toSorted(), [boardId, other].toSorted());
  assert.deepEqual(await starred(jun), [], 'not for anybody else');
  // Own boards are at the top anyway; one the user does not see is none of theirs.
  const own = ((await call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  assert.equal((await call('PUT', `/boards/${own}/star`)).status, 400);
  assert.equal((await jun('PUT', `/boards/${hidden}/star`)).status, 404);
  assert.equal((await call('DELETE', `/boards/${other}/star`)).status, 200);
  assert.deepEqual(await starred(call), [boardId]);
  // A board deleted is no favorite any more.
  await call('DELETE', `/boards/${boardId}`);
  assert.deepEqual(await starred(call), []);
});

test('someone puts pages of a board of documents among their favorites, theirs alone, in the order they starred them', async () => {
  const { client, call, boardId } = await withBoard();
  const jun = client();
  await jun('POST', `/invites/${(await call('POST', '/invites')).data.token}`, member);
  const docs = (await call('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true })).data.id as number;
  const columnId = (await call('GET', `/boards/${docs}`)).data.columns[0].id;
  const page = async (title: string) => (await call('POST', `/boards/${docs}/cards`, { columnId, title })).data.id as number;
  const [setup, backup] = [await page('설치 안내'), await page('백업')];
  const starred = async (who: typeof call) => ((await who('GET', `/boards/${docs}`)).data as BoardDetail).starred;
  assert.deepEqual(await starred(call), []);
  assert.equal((await call('PUT', `/cards/${backup}/star`)).status, 200);
  await new Promise((done) => setTimeout(done, 5));
  assert.equal((await call('PUT', `/cards/${setup}/star`)).status, 200);
  assert.equal((await call('PUT', `/cards/${setup}/star`)).status, 200, 'twice is once');
  assert.deepEqual(await starred(call), [backup, setup]);
  assert.deepEqual(await starred(jun), [], 'not for anybody else');
  // Only pages, and of boards the user sees; a board of work tells of none.
  const work = (await call('POST', `/boards/${boardId}/cards`, { columnId: (await call('GET', `/boards/${boardId}`)).data.columns[0].id, title: '일' })).data.id as number;
  assert.equal((await call('PUT', `/cards/${work}/star`)).status, 400);
  assert.equal((await call('GET', `/boards/${boardId}`)).data.starred, undefined);
  const hidden = (await call('POST', '/boards', { name: '비밀 문서', kind: 'docs', isPublic: false })).data.id as number;
  const secret = (await call('POST', `/boards/${hidden}/cards`, { columnId: (await call('GET', `/boards/${hidden}`)).data.columns[0].id, title: '비밀' })).data.id as number;
  assert.equal((await jun('PUT', `/cards/${secret}/star`)).status, 404);
  assert.equal((await call('DELETE', `/cards/${backup}/star`)).status, 200);
  assert.deepEqual(await starred(call), [setup]);
  // A page thrown away is no favorite any more.
  await call('DELETE', `/cards/${setup}`);
  assert.deepEqual(await starred(call), []);
});

test('a deleted card goes to the trash of its board with all on it, and comes back as it was', async () => {
  const { db, app, call, boardId, board, todo, add, filesDir } = await withBoard();
  const a = await add('A');
  await call('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: '하위', parentId: a.id });
  const label = (await call('POST', `/boards/${boardId}/labels`, { name: '버그', color: 'red' })).data.id;
  const other = (await call('POST', `/boards/${boardId}/labels`, { name: '곧 지움', color: 'blue' })).data.id;
  await call('PATCH', `/cards/${a.id}`, { labelIds: [label, other] });
  await call('POST', `/cards/${a.id}/comments`, { body: '봤다' });
  const cookie = (await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
  const file = (await (await app.request(`/api/cards/${a.id}/files?name=a.txt`, { method: 'POST', headers: { 'x-mira': '1', cookie, 'content-type': 'text/plain' }, body: '내용' })).json()).id as string;
  const onDisk = () => readdirSync(filesDir, { recursive: true }).length;
  const files = onDisk();

  assert.equal((await call('DELETE', `/cards/${a.id}`)).status, 200);
  assert.deepEqual((await board()).cards.map((c) => c.title), []);
  const [item] = (await call('GET', `/boards/${boardId}/trash`)).data as TrashItem[];
  assert.deepEqual({ ...item, id: 0, deletedAt: '' }, { id: 0, number: a.number, title: 'A', subtasks: 1, deletedBy: (await call('GET', '/me')).data.user.id, deletedAt: '', mayRestore: true });
  assert.equal(onDisk(), files, 'its files are kept while it is in the trash');

  // The board goes on meanwhile: a card made now may take the id it had, and a label it had is let go.
  const b = await add('B');
  await call('DELETE', `/labels/${other}`);
  const back = await call('POST', `/trash/${item.id}/restore`);
  assert.equal(back.status, 200);
  assert.equal(back.data.number, a.number);
  const cards = (await board()).cards;
  assert.deepEqual(cards.map((c) => c.title).sort(), ['A', 'B', '하위']);
  const restored = cards.find((c) => c.title === 'A')!;
  assert.equal(restored.id, back.data.cardId);
  assert.notEqual(restored.id, b.id);
  assert.equal(cards.find((c) => c.title === '하위')!.parentId, restored.id);
  assert.deepEqual(restored.labelIds, [label]);
  const detail = (await call('GET', `/cards/${restored.id}`)).data;
  assert.deepEqual(detail.comments.map((c: { body: string }) => c.body), ['봤다']);
  assert.equal((await call('GET', `/files/${file}`)).data, '내용');
  assert.deepEqual((await call('GET', `/boards/${boardId}/trash`)).data, []);

  // A card whose column is gone comes back in the first one.
  const extra = Number(db.prepare("INSERT INTO columns (board_id, name, position) VALUES (?, '잠시', 9)").run(boardId).lastInsertRowid);
  const c = await add('C', extra);
  await call('DELETE', `/cards/${c.id}`);
  db.prepare('DELETE FROM columns WHERE id = ?').run(extra);
  const [trashed] = (await call('GET', `/boards/${boardId}/trash`)).data as TrashItem[];
  const again = (await call('POST', `/trash/${trashed.id}/restore`)).data;
  assert.equal((await board()).cards.find((x) => x.id === again.cardId)!.columnId, (await board()).columns[0].id);

  // Deleted for good, and after 30 days on its own, with its files.
  await call('DELETE', `/cards/${b.id}`);
  const [gone] = (await call('GET', `/boards/${boardId}/trash`)).data as TrashItem[];
  assert.equal((await call('DELETE', `/trash/${gone.id}`)).status, 200);
  assert.equal((await call('POST', `/trash/${gone.id}/restore`)).status, 404);
  await call('DELETE', `/cards/${restored.id}`);
  db.prepare('UPDATE card_trash SET deleted_at = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString());
  assert.deepEqual((await call('GET', `/boards/${boardId}/trash`)).data, []);
  assert.equal(onDisk(), files - 1);
});

test('a login in use goes on: it ends 30 days after it was last used, renewed once a day', async () => {
  const { db, app } = setup();
  await app.request('/api/setup', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) });
  const cookie = (await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
  const me = () => app.request('/api/me', { headers: { cookie } });
  const ends = () => (db.prepare('SELECT MAX(expires_at) AS e FROM sessions').get() as { e: number }).e;
  const day = 86_400_000;

  assert.equal((await me()).headers.get('set-cookie'), null, 'not on every request');
  // As if it had begun 20 days ago.
  db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() + 10 * day);
  const renewed = await me();
  assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get('set-cookie') ?? '', /Max-Age=2592000/);
  assert.ok(Math.abs(ends() - (Date.now() + 30 * day)) < 60_000);
  assert.equal((await me()).headers.get('set-cookie'), null);
  // One unused for 30 days is over.
  db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
  assert.equal((await (await me()).json()).user, null);
});

test('notices do not pile up: done with the card, done after 60 days, deleted after 180, and at most 200 waiting', async () => {
  const { db, client, call, add, board } = await withBoard();
  const jun = client();
  await jun('POST', `/invites/${(await call('POST', '/invites')).data.token}`, { name: '박준호', email: 'jun@example.com', password: 'password-2' });
  const junId = (await jun('GET', '/me')).data.user.id as number;
  const notices = async () => (await jun('GET', '/notices')).data as Notice[];
  const card = await add('A');
  await call('POST', `/cards/${card.id}/comments`, { body: '@박준호 봐 주세요' });
  assert.deepEqual((await notices()).map((n) => n.isDone), [false]);
  const done = (await board()).columns.find((c) => c.isDone)!;
  await call('POST', `/cards/${card.id}/move`, { columnId: done.id });
  assert.deepEqual((await notices()).map((n) => [n.isRead, n.isDone]), [[true, true]], 'the work on the card is over');

  // Many, and old: as if left for months.
  const other = await add('B');
  const day = 86_400_000;
  const put = db.prepare("INSERT INTO notices (user_id, actor_id, card_id, kind, created_at, is_read, is_done) VALUES (?, 1, ?, 'body', ?, ?, ?)");
  for (let i = 0; i < 250; i++) put.run(junId, other.id, new Date(Date.now() - i * 60_000).toISOString(), 0, 0);
  put.run(junId, other.id, new Date(Date.now() - 70 * day).toISOString(), 0, 0);
  put.run(junId, other.id, new Date(Date.now() - 200 * day).toISOString(), 1, 1);
  const count = (sql: string) => (db.prepare(`SELECT COUNT(*) AS n FROM notices WHERE user_id = ? AND ${sql}`).get(junId) as { n: number }).n;
  const shown = await notices();
  assert.equal(shown.filter((n) => !n.isDone).length, 200);
  assert.equal(count('is_done = 0'), 250, 'the newest 200 are shown, the rest wait');
  assert.equal(count(`created_at < '${new Date(Date.now() - 180 * day).toISOString()}'`), 0, 'long done, deleted');
  assert.equal(count(`is_done = 1 AND created_at < '${new Date(Date.now() - 60 * day).toISOString()}'`), 1, 'long undone, done');
});

test('알림 메일: on a weekday morning, to who chose it, the notices not read since the last one', async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail: Mailer = { from: 'team@example.com', async send(to, subject, text) { sent.push({ to, subject, text }); } };
  const { db, app, client } = setup(undefined, undefined, mail);
  const call = client();
  await call('POST', '/setup', admin);
  const me = (await call('GET', '/me')).data;
  assert.equal(me.canMailNotices, true);
  assert.equal((await client()('GET', '/me')).data.canMailNotices, undefined, 'not before logging in');
  const boardId = (await call('POST', '/boards', { name: '제품', isPublic: true })).data.id;
  const [todo] = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).columns;
  const card = (await call('POST', `/boards/${boardId}/cards`, { columnId: todo.id, title: '견적서' })).data;
  const tell = (at: Date, kind = 'comment') =>
    db.prepare('INSERT INTO notices (user_id, actor_id, card_id, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(me.user.id, me.user.id, card.id, kind, at.toISOString());
  // A Monday and the days after it, by the clock of the server.
  const monday = new Date(2026, 11, 28, 8, 0);
  const at = (days: number, hour: number) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + days, hour);
  tell(at(0, 7));

  assert.equal(await app.noticeMail.sendDue(at(0, 10)), 0, 'only to who chose it');
  await call('PATCH', '/me/settings', { noticeMail: true });
  assert.equal(await app.noticeMail.sendDue(at(0, 8)), 0, 'not before nine');
  assert.equal(await app.noticeMail.sendDue(at(0, 10)), 1);
  assert.equal(sent[0].to, admin.email.toLowerCase());
  assert.equal(sent[0].subject, '[Mira Task] 읽지 않은 알림 1개');
  assert.match(sent[0].text, new RegExp(`님이 댓글에서 나를 언급: 제품 #${card.number} 견적서\\n  http://localhost/b/${boardId}/${card.number}`));
  assert.equal(await app.noticeMail.sendDue(at(0, 11)), 0, 'once a day');

  // The next day, only what came since; nothing when all is read.
  tell(at(0, 15), 'assigned');
  assert.equal(await app.noticeMail.sendDue(at(1, 9)), 1);
  assert.match(sent[1].text, /읽지 않은 알림이 1개 있습니다[\s\S]*나에게 카드를 맡김/);
  tell(at(1, 12));
  await call('POST', '/notices/read', {});
  assert.equal(await app.noticeMail.sendDue(at(2, 9)), 0);
  // Not on a weekend.
  tell(at(4, 12));
  assert.equal(await app.noticeMail.sendDue(at(5, 10)), 0);
  assert.equal(await app.noticeMail.sendDue(at(7, 9)), 1, 'on Monday, with the weekend');
  await call('PATCH', '/me/settings', { noticeMail: false });
  tell(at(7, 12));
  assert.equal(await app.noticeMail.sendDue(at(8, 9)), 0);
});

test('the 슈퍼관리자 gives the SMTP account in the page: taken once the server takes it, kept over a restart, and back to .env when cleared', async () => {
  const sent: { to: string; subject: string; text: string; via: string }[] = [];
  const tried: SmtpConfig[] = [];
  const make: MakeMailer = (config) => ({
    from: config.from ?? config.user,
    async send(to, subject, text) { sent.push({ to, subject, text, via: config.host }); },
    async verify() {
      tried.push(config);
      if (config.host === 'blocked.example.com') throw Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' });
      if (config.pass !== 'app-pass') throw new Error('535 Authentication failed');
    },
  });
  const db = openDb(':memory:');
  const filesDir = mkdtempSync(join(temp, 'files-'));
  const app = createApp(db, filesDir, undefined, undefined, null, null, undefined, make);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, data: await res.json() as any };
    };
  };
  const call = client();
  await call('POST', '/setup', admin);
  assert.deepEqual((await call('GET', '/admin/mail')).data, { from: null, source: null, smtp: null });
  assert.equal((await client()('GET', '/me')).data.canMailPassword, undefined);

  const account = { host: 'smtp.example.com', port: 587, secure: false, user: 'team@example.com' };
  const wrong = await call('PUT', '/admin/mail', { ...account, pass: 'nope' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /SMTP 서버에 연결하지 못했습니다.*535 Authentication failed/);
  assert.equal((await call('GET', '/admin/mail')).data.source, null, 'a wrong one changes nothing');
  const blocked = await call('PUT', '/admin/mail', { ...account, host: 'blocked.example.com', pass: 'app-pass' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /SMTP 서버가 응답하지 않습니다.*방화벽.*\(Connection timeout\)/, 'a port no one answers is told as one a firewall may block');
  assert.equal((await call('GET', '/admin/mail')).data.source, null);

  const right = await call('PUT', '/admin/mail', { ...account, pass: 'app-pass', from: 'noreply@example.com' });
  assert.equal(right.status, 200);
  assert.deepEqual(right.data, { from: 'noreply@example.com', source: 'admin', smtp: { ...account, from: 'noreply@example.com' } });
  assert.equal(JSON.stringify(right.data).includes('app-pass'), false, 'the password is not sent back');
  assert.equal((await client()('GET', '/me')).data.canMailPassword, true, 'on at once');
  assert.equal((await call('GET', '/me')).data.canMailNotices, true);

  // The password is kept for the same server and account, not given to another.
  assert.equal((await call('PUT', '/admin/mail', { ...account, port: 465, secure: true })).status, 200);
  assert.equal(tried.at(-1)!.pass, 'app-pass');
  assert.equal((await call('PUT', '/admin/mail', { ...account, user: 'other@example.com' })).status, 400);

  const test = await call('POST', '/admin/mail/test');
  assert.deepEqual([test.status, sent.at(-1)!.to, sent.at(-1)!.subject], [200, admin.email.toLowerCase(), '[Mira Task] 테스트 메일']);

  // Kept over a restart.
  const again = createApp(db, filesDir, undefined, undefined, null, null, undefined, make);
  const login = await again.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await (await again.request('/api/admin/mail', { headers: { cookie } })).json()).source, 'admin');

  // Cleared: the one of .env, here none.
  assert.deepEqual((await call('DELETE', '/admin/mail')).data, { from: null, source: null, smtp: null });
  assert.equal((await call('POST', '/admin/mail/test')).status, 400);
  assert.equal((await client()('GET', '/me')).data.canMailPassword, undefined);
});

test('the SMTP password is kept sealed with a key beside the database: not in the database or its backups, sealed when kept before, and given again without the key', async () => {
  const used: string[] = [];
  const make: MakeMailer = (config) => ({ from: config.user, async send() { used.push(config.pass); }, async verify() {} });
  const dataDir = mkdtempSync(join(temp, 'data-'));
  const filesDir = join(dataDir, 'files');
  const db = openDb(':memory:');
  const kept = () => (db.prepare("SELECT value FROM settings WHERE key = 'smtp'").get() as { value: string }).value;
  const account = { host: 'smtp.example.com', port: 465, secure: true, user: 'team@example.com', pass: 'app-pass-secret' };

  // Kept as it was before passwords were sealed: sealed as the server starts, and used all the same.
  db.prepare("INSERT INTO settings (key, value) VALUES ('smtp', ?)").run(JSON.stringify(account));
  const app = createApp(db, filesDir, undefined, undefined, null, null, undefined, make);
  assert.equal(kept().includes('app-pass-secret'), false);
  assert.deepEqual(Object.keys(JSON.parse(kept())).sort(), ['host', 'port', 'sealed', 'secure', 'user']);
  assert.equal(statSync(join(dataDir, 'secrets.key')).mode & 0o777, 0o600);
  const login = async (on: typeof app) => {
    const res = await on.request('/api/setup', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) });
    const cookie = res.headers.get('set-cookie')?.split(';')[0]
      ?? (await on.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify(admin) })).headers.get('set-cookie')!.split(';')[0];
    return (method: string, path: string, body?: unknown) => on.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  const call = await login(app);
  assert.equal((await call('POST', '/admin/mail/test')).status, 200);
  assert.equal(used.at(-1), 'app-pass-secret');

  // Given in the page, it is sealed too, and opens again after a restart.
  assert.equal((await call('PUT', '/admin/mail', { ...account, pass: 'new-pass-secret' })).status, 200);
  assert.equal(kept().includes('new-pass-secret'), false);
  const again = createApp(db, filesDir, undefined, undefined, null, null, undefined, make);
  assert.equal((await (await login(again))('POST', '/admin/mail/test')).status, 200);
  assert.equal(used.at(-1), 'new-pass-secret');

  // A copy of the database without the key, as on another server: nothing to send with, and the account is given again.
  rmSync(join(dataDir, 'secrets.key'));
  const elsewhere = createApp(db, filesDir, undefined, undefined, null, null, undefined, make);
  const there = await login(elsewhere);
  assert.deepEqual(await (await there('GET', '/admin/mail')).json(), { from: null, source: null, smtp: null });
  assert.equal((await there('PUT', '/admin/mail', { ...account, pass: undefined })).status, 400, 'no password to keep');
  assert.equal((await there('PUT', '/admin/mail', { ...account, pass: 'given-again' })).status, 200);
  assert.equal((await there('POST', '/admin/mail/test')).status, 200);
  assert.equal(used.at(-1), 'given-again');
});

test('the address in the links of mails is taken from the logins of a 슈퍼관리자 only, not from any Host someone sends', async () => {
  const { app, client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  await joiner(client, call)(member);
  const origin = () => (db.prepare("SELECT value FROM settings WHERE key = 'origin'").get() as { value: string } | undefined)?.value;
  const logIn = (who: { email: string; password: string }, host: string) => app.request('http://' + host + '/api/login', {
    method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json', host },
    body: JSON.stringify({ email: who.email, password: who.password }),
  });
  assert.equal((await logIn(admin, 'task.example.com')).status, 200);
  assert.equal(origin(), 'http://task.example.com');
  assert.equal((await logIn(member, 'evil.example')).status, 200);
  assert.equal(origin(), 'http://task.example.com', 'a member who makes up the Host changes nothing');
});

test('a webhook may not go to the computer of the server itself, nor to the metadata of a cloud machine; the LAN stays open', async () => {
  const { isClosedAddress, isClosedHost } = await import('../server/webhooks.ts');
  for (const ip of ['127.0.0.1', '127.8.9.1', '0.0.0.0', '169.254.169.254', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', 'fe80::1']) assert.equal(isClosedAddress(ip), true, ip);
  for (const ip of ['192.168.1.20', '10.0.0.5', '172.16.3.4', '8.8.8.8', '2606:4700::1111', '::ffff:c0a8:114']) assert.equal(isClosedAddress(ip), false, ip);
  for (const url of ['http://localhost:1234/v1', 'http://LOCALHOST/', 'http://app.localhost/', 'http://127.0.0.1:4000/api', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]:4000/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/']) assert.equal(isClosedHost(url), true, url);
  for (const url of ['https://hooks.example.com/a', 'http://192.168.0.10:5678/webhook', 'http://n8n.lan/hook']) assert.equal(isClosedHost(url), false, url);
  // Opened for a receiver on the server's own computer, the metadata stays closed.
  process.env.WEBHOOK_LOCAL = 'on';
  try {
    for (const url of ['http://localhost:5678/webhook', 'http://127.0.0.1:5678/', 'http://[::1]:5678/']) assert.equal(isClosedHost(url), false, url);
    for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://[fe80::1]/']) assert.equal(isClosedHost(url), true, url);
  } finally {
    delete process.env.WEBHOOK_LOCAL;
  }

  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '웹훅', isPublic: true })).data.id;
  const refused = await call('POST', `/boards/${boardId}/webhooks`, { url: 'http://127.0.0.1:1234/v1/chat/completions', events: ['card.created'] });
  assert.equal(refused.status, 400);
  assert.equal(refused.data.error, '서버 자신의 주소나 클라우드 메타데이터 주소로는 보낼 수 없습니다.');
  // A name that is looked up to such a place is caught when it is sent, and not tried again.
  const hook = (await call('POST', `/boards/${boardId}/webhooks`, { url: 'http://localtest.mira.test/hook', events: ['card.created'] })).data;
  const real = app.webhooks.fetch;
  let reached = 0;
  // The look-up answers 127.0.0.1 for the name, as a name made to point there would.
  const { createRequire, syncBuiltinESMExports } = await import('node:module');
  const dns = createRequire(import.meta.url)('node:dns/promises');
  const was = dns.lookup;
  dns.lookup = async () => [{ address: '127.0.0.1', family: 4 }];
  syncBuiltinESMExports();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => { reached++; return new Response(''); }) as typeof fetch;
  try {
    const row = app.webhooks['x'].get('SELECT * FROM webhooks WHERE id = ?', hook.id)!;
    assert.equal(isClosedHost(row.url), false);
    const said = await real(row.url, {}).then(() => 'sent', (e: Error) => e.constructor.name);
    assert.equal(said, 'ClosedAddress');
    assert.equal(reached, 0, 'nothing went out');
  } finally {
    dns.lookup = was;
    syncBuiltinESMExports();
    globalThis.fetch = origFetch;
  }
});

// ---- What the outside review of 0.2.17 found, kept from coming back. ----

test('the list of processes tells a guest from outside nothing, and of runs only those on boards the user sees', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const hidden = (await call('POST', '/boards', { name: '비밀 보드' })).data.id;
  const open = (await call('POST', '/boards', { name: '공개 보드', isPublic: true })).data.id;
  const template = (await call('POST', '/processes', { name: '인수합병 절차' })).data.id;
  for (const [boardId, name] of [[hidden, '비밀 인수 건'], [open, '공개 건']] as const) {
    const run = db.prepare("INSERT INTO process_runs (board_id, process_id, name, steps, start_date, started_by, created_at) VALUES (?, ?, ?, 1, '2026-12-29', 1, 'now')").run(boardId, template, name).lastInsertRowid;
    const columnId = (await call('GET', `/boards/${boardId}`)).data.columns[0].id;
    const card = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '단계' })).data.id;
    db.prepare('UPDATE cards SET run_id = ? WHERE id = ?').run(run, card);
  }
  const runsOf = (list: Process[]) => list.flatMap((p) => p.runs.map((r) => r.name));
  assert.deepEqual(runsOf((await call('GET', '/processes')).data).sort(), ['공개 건', '비밀 인수 건']);
  const mate = await joiner(client, call)(member);
  const theirs = (await mate.call('GET', '/processes')).data as Process[];
  assert.deepEqual(theirs.map((p) => p.name), ['인수합병 절차'], 'the team sees the templates');
  assert.deepEqual(runsOf(theirs), ['공개 건'], 'not what is run on a board they do not see');
  const guest = await joiner(client, call)({ name: '외부', email: 'guest@partner.com', password: 'password-3' }, { boardId: open });
  assert.deepEqual((await guest.call('GET', '/processes')).data, [], 'a guest from outside, nothing');
});

/** Logs in without the helper, for the cookie itself, as a stream of events needs it. */
async function cookieOf(app: ReturnType<typeof setup>['app'], who: { email: string; password: string }) {
  const res = await app.request('/api/login', { method: 'POST', headers: { 'x-mira': '1', 'content-type': 'application/json' }, body: JSON.stringify({ email: who.email, password: who.password }) });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
}
/** Whether a stream of events ends within a while. */
async function ends(reader: ReadableStreamDefaultReader<Uint8Array>, ms = 2000) {
  const timeout = new Promise<'open'>((r) => setTimeout(() => r('open'), ms));
  const done = (async () => { for (;;) { const { done } = await reader.read(); if (done) return 'ended' as const; } })();
  return Promise.race([done, timeout]);
}

test('the events of a login that has ended stop at once: an account turned off, a login taken away elsewhere', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = await joiner(client, call)(member);
  const first = await cookieOf(app, member);
  const second = await cookieOf(app, member);
  const one = (await app.request('/api/events', { headers: { cookie: first } })).body!.getReader();
  const two = (await app.request('/api/events', { headers: { cookie: second } })).body!.getReader();
  await one.read();
  await two.read();
  // The other browser logs the first one out.
  assert.equal((await app.request('/api/me/sessions/others', { method: 'DELETE', headers: { 'x-mira': '1', cookie: second } })).status, 200);
  assert.equal(await ends(one), 'ended');
  // Turned off, the account is told nothing more.
  assert.equal((await call('PATCH', `/users/${mate.id}`, { active: false })).status, 200);
  assert.equal(await ends(two), 'ended');
});

test('an SSO login of an address takes over an account whose address nobody showed was theirs, and shuts out whoever made it', async () => {
  const { oidc, as } = provider();
  const { client, db } = setup(undefined, undefined, null, oidc);
  const call = client();
  await call('POST', '/setup', admin);
  // Without mail to check it, someone joins by a link as the address of someone else, who has not joined yet.
  const taker = await joiner(client, call)({ name: '가로채기', email: 'ceo@example.com', password: 'password-7' });
  assert.equal(db.prepare('SELECT email_verified FROM users WHERE id = ?').get(taker.id)!.email_verified, 0);
  await taker.call('POST', '/me/tokens', { name: '몰래', canWrite: true, days: null });
  // and puts the app's codes on it, so that whoever logs in later is asked for them, and has a login waiting for its code.
  const { secret } = (await taker.call('POST', '/me/otp/setup')).data;
  assert.equal((await taker.call('POST', '/me/otp', { code: codeAt(fromBase32(secret), stepAt(Date.now())) })).status, 200);
  db.prepare('UPDATE users SET otp_step = -1').run();
  const waiting = await client()('POST', '/login', { email: 'ceo@example.com', password: 'password-7' });
  assert.equal(waiting.data.otp, true);
  // The one whose address it is logs in by SSO, as the login server vouches.
  const owner = client();
  assert.equal(await as(owner, { sub: 'ceo-1', email: 'ceo@example.com', email_verified: true }), '/', 'straight in, not asked for the codes of someone else');
  assert.equal((await client()('POST', '/login/otp', { ticket: waiting.data.ticket, code: codeAt(fromBase32(secret), stepAt(Date.now())) })).status, 401, 'nor is the login waiting for them let in');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'sso-takeover' AND user_id = ?").get(taker.id), 'the admins can see it was taken over');
  assert.equal((await owner('GET', '/me')).data.user.id, taker.id);
  assert.equal((await taker.call('GET', '/me')).data.user, null, 'the one who made it is logged out');
  assert.equal((await client()('POST', '/login', { email: 'ceo@example.com', password: 'password-7' })).status, 401, 'and their password works no more');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?').get(taker.id)!.n, 0);
  assert.equal(db.prepare('SELECT email_verified FROM users WHERE id = ?').get(taker.id)!.email_verified, 1);
  // An account whose address is its own is linked as before, with its password.
  const mate = await joiner(client, call)(member);
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(mate.id);
  assert.equal(await as(client(), { sub: 'm-1', email: member.email, email_verified: true }), '/');
  assert.equal((await client()('POST', '/login', { email: member.email, password: member.password })).status, 200);
});

test('an API token cannot reach the webhooks by writing the number of the board another way, nor anything by such a number', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '보드', isPublic: true })).data.id;
  const { token } = (await call('POST', '/me/tokens', { name: '쓰기', canWrite: true, days: null })).data;
  for (const id of [`${boardId}`, `+${boardId}`, `0x${boardId}`, `${boardId}e0`, `%20${boardId}`, `${boardId}.0`]) {
    const res = await app.request(`/api/boards/${id}/webhooks`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://hooks.example.com/a', events: ['card.created'] }) });
    assert.ok([403, 404].includes(res.status), `${id}: ${res.status}`);
  }
  assert.equal((await call('GET', `/boards/0x${boardId}`)).status, 404, 'a number is written in digits');
  assert.equal((await call('GET', `/boards/${boardId}`)).status, 200);
  assert.equal((await call('GET', '/imports/jira')).status === 404, false, 'a name there is still a name');
});

test('only what someone logged in did puts off an update by itself, not requests of anyone else', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const before = app.lastChange();
  await new Promise((r) => setTimeout(r, 5));
  await client()('POST', '/login', { email: 'nobody@example.com', password: 'wrong-password' });
  await app.request('/api/boards', { method: 'POST', body: '{}' });
  await client()('POST', '/boards', { name: '로그인 없이' });
  const other = client();
  await other('POST', '/login', admin);
  await other('POST', '/notices/read', {});
  await other('POST', '/logout');
  assert.equal(app.lastChange(), before, 'nor a login, the notices read, a logout');
  await call('POST', '/boards', { name: '로그인해서' });
  assert.ok(app.lastChange() > before);
});

test('logins sent at once are not all worked out before the first is known wrong, and the server says when it is too busy', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const tries = await Promise.all(Array.from({ length: 20 }, () => client()('POST', '/login', { email: admin.email, password: 'wrong-password' })));
  const wrong = tries.filter((t) => t.status === 401).length;
  assert.ok(wrong <= 10, `at most the limit was checked: ${wrong}`);
  assert.equal(tries.filter((t) => t.status === 429).length, 20 - wrong);
  // A server set up already answers so before working out any password.
  assert.equal((await client()('POST', '/setup', { ...admin, email: 'other@example.com' })).status, 409);
  const { hashPassword, Busy } = await import('../server/auth.ts');
  const many = await Promise.allSettled(Array.from({ length: 110 }, () => hashPassword('password-1')));
  assert.ok(many.some((m) => m.status === 'rejected' && m.reason instanceof Busy), 'past the queue, busy');
  assert.ok(many.filter((m) => m.status === 'fulfilled').length >= 100);
});

test('uploads at once hold the room they need, and one that goes on past the room it said is stopped', async () => {
  const { FileStore, DiskFull, SPACE_FLOOR } = await import('../server/files.ts');
  const MB = 1024 ** 2;
  let free = SPACE_FLOOR + 10 * MB;
  class Small extends FileStore { room() { return { free, total: free * 2 }; } }
  const dir = mkdtempSync(join(temp, 'room-'));
  const store = new Small(dir);
  const slow = (size: number) => {
    let sent = 0;
    return new ReadableStream<Uint8Array>({
      async pull(ctl) {
        if (sent >= size) return ctl.close();
        await new Promise((r) => setTimeout(r, 5));
        const n = Math.min(MB, size - sent);
        sent += n;
        free -= n;
        ctl.enqueue(new Uint8Array(n));
      },
    }) as any;
  };
  const kept: string[] = [];
  const first = store.add(slow(6 * MB), 50 * MB, (id) => kept.push(id), 6 * MB);
  await assert.rejects(store.add(slow(6 * MB), 50 * MB, () => {}, 6 * MB), DiskFull, 'the first holds its room');
  await first;
  assert.equal(kept.length, 1);
  // One that says nothing of its size holds the most a file may be.
  free = SPACE_FLOOR + 10 * MB;
  await assert.rejects(store.add(slow(MB), 20 * MB, () => {}), DiskFull);
  // One that says less than it is, stopped on the way.
  await assert.rejects(store.add(slow(30 * MB), 50 * MB, () => {}, MB), DiskFull);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.part')), [], 'nothing left behind');
  // What those that failed held is given back.
  free = SPACE_FLOOR + 10 * MB;
  await store.add(slow(6 * MB), 50 * MB, (id) => kept.push(id), 6 * MB);
  assert.equal(kept.length, 2);
});

// ---- What the review of 0.2.19 found, kept from coming back. ----

test('an account an SSO login takes over keeps none of the logins elsewhere linked to it before', async () => {
  const { oidc, as } = provider();
  const { client, db } = setup(undefined, undefined, null, oidc);
  const call = client();
  await call('POST', '/setup', admin);
  const taker = await joiner(client, call)({ name: '가로채기', email: 'ceo@example.com', password: 'password-7' });
  // Who made it had linked a login of their own elsewhere to it.
  db.prepare("INSERT INTO user_logins (user_id, issuer, subject, created_at) VALUES (?, 'https://id.example.com', 'taker-1', 'now')").run(taker.id);
  assert.equal(await as(client(), { sub: 'taker-1', email: 'taker@example.com', email_verified: true }), '/', 'it works before');
  assert.equal(await as(client(), { sub: 'ceo-1', email: 'ceo@example.com', email_verified: true }), '/');
  assert.equal((await as(client(), { sub: 'taker-1', email: 'taker@example.com', email_verified: true })).startsWith('/#sso-error='), true, 'and not after');
  assert.deepEqual(db.prepare('SELECT subject FROM user_logins WHERE user_id = ?').all(taker.id).map((r) => r.subject), ['ceo-1']);
});

test('a password being worked out while an SSO login takes the account over lets no one in, nor sets a new one', async () => {
  const { oidc, as } = provider();
  const { client } = setup(undefined, undefined, null, oidc);
  const call = client();
  await call('POST', '/setup', admin);
  const taker = await joiner(client, call)({ name: '가로채기', email: 'ceo@example.com', password: 'password-7' });
  const { hashPassword } = await import('../server/auth.ts');
  // Passwords others are logging in with, so that these wait their turn till the account has been taken over.
  const queue = () => Array.from({ length: 12 }, () => hashPassword('password-1').catch(() => {}));
  const busy = queue();
  const login = client()('POST', '/login', { email: 'ceo@example.com', password: 'password-7' });
  const change = taker.call('PATCH', '/me', { password: 'password-8', currentPassword: 'password-7' });
  assert.equal(await as(client(), { sub: 'ceo-1', email: 'ceo@example.com', email_verified: true }), '/');
  await Promise.all(busy);
  assert.equal((await login).status, 401, 'the old password, checked before, lets no one in');
  assert.equal((await change).status, 401, 'nor sets another');
  for (const password of ['password-7', 'password-8']) assert.equal((await client()('POST', '/login', { email: 'ceo@example.com', password })).status, 401, password);
});

test('the events of a login that has run out stop before the next one, which it is not told', async () => {
  const { app, client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = await joiner(client, call)(member);
  const cookie = await cookieOf(app, member);
  const reader = (await app.request('/api/events', { headers: { cookie } })).body!.getReader();
  await reader.read();
  db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(Date.now() - 1, mate.id);
  await call('POST', '/boards', { name: '새 보드', isPublic: true });
  const told: string[] = [];
  const decoder = new TextDecoder();
  const read = (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return 'ended'; told.push(decoder.decode(value)); } })();
  assert.equal(await Promise.race([read, new Promise((r) => setTimeout(() => r('open'), 2000))]), 'ended');
  assert.deepEqual(told.filter((t) => t.includes('data: {')), [], 'nothing of what changed');
});

// ---- What the review of 0.2.21 found, kept from coming back. ----

test('who only looks at a board, and anyone on a closed one, cannot change or delete its labels', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '보드' })).data.id;
  const columnId = (await call('GET', `/boards/${boardId}`)).data.columns[0].id;
  const labelId = (await call('POST', `/boards/${boardId}/labels`, { name: '긴급', color: 'red' })).data.id;
  const cardId = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '카드', labelIds: [labelId] })).data.id;
  db.prepare('INSERT OR IGNORE INTO card_labels (card_id, label_id, position) VALUES (?, ?, 0)').run(cardId, labelId);
  const look = await joiner(client, call)(member);
  assert.equal((await call('PUT', `/boards/${boardId}/members/users/${look.id}`, { role: 'viewer' })).status, 200);
  assert.equal((await look.call('PATCH', `/labels/${labelId}`, { name: '바뀜' })).status, 403);
  assert.equal((await look.call('DELETE', `/labels/${labelId}`)).status, 403);
  assert.equal(db.prepare('SELECT name FROM labels WHERE id = ?').get(labelId)!.name, '긴급');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM card_labels WHERE label_id = ?').get(labelId)!.n, 1, 'the card keeps it');
  // Closed, nobody changes it, its owner neither.
  assert.equal((await call('POST', `/boards/${boardId}/close`, {})).status, 200);
  assert.equal((await call('PATCH', `/labels/${labelId}`, { name: '바뀜' })).status, 403);
  assert.equal((await call('DELETE', `/labels/${labelId}`)).status, 403);
  assert.equal((await call('DELETE', `/boards/${boardId}/close`)).status, 200);
  assert.equal((await call('PATCH', `/labels/${labelId}`, { name: '바뀜' })).status, 200, 'opened again, it is');
});

test('turning on the code from an app ends the other logins of the account, made with the password alone', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const { secret: mine } = (await call('POST', '/me/otp/setup')).data;
  await call('POST', '/me/otp', { code: codeAt(fromBase32(mine), stepAt(Date.now())) });
  assert.equal((await call('PUT', '/admin/otp', { required: true })).status, 200);
  const boss = await joiner(client, call)({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  // Another browser, logged in with the password alone, is let do no admin work.
  const other = client();
  assert.equal((await other('POST', '/login', { email: 'boss@example.com', password: 'password-3' })).status, 200);
  assert.equal((await other('POST', '/invites')).status, 403);
  const { secret } = (await boss.call('POST', '/me/otp/setup')).data;
  assert.equal((await boss.call('POST', '/me/otp', { code: codeAt(fromBase32(secret), stepAt(Date.now())) })).status, 200);
  assert.equal((await other('POST', '/invites')).status, 401, 'nor once the account has the code');
  assert.equal((await other('GET', '/audit')).status, 401);
  assert.equal((await boss.call('POST', '/invites')).status, 200, 'the browser that showed the code goes on');
});

test('the own board of someone else opens only to who was given something on it, and tells no one else whose it is', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const open = (await call('POST', '/boards', { name: '공개', isPublic: true })).data.id;
  const mate = await joiner(client, call)(member);
  const guest = await joiner(client, call)({ name: '외부', email: 'guest@partner.com', password: 'password-3' }, { boardId: open });
  const theirs = ((await mate.call('GET', '/boards')).data as BoardItem[]).find((b) => b.isPersonal)!.id;
  assert.equal((await guest.call('GET', `/boards/${theirs}`)).status, 404, 'not to a guest from outside');
  assert.equal((await call('GET', `/boards/${theirs}`)).status, 404, 'nor to anyone given nothing there');
  // Given a card there, they see it, and no more.
  const columnId = (await mate.call('GET', `/boards/${theirs}`)).data.columns[0].id;
  const mine = (await mate.call('POST', `/boards/${theirs}/cards`, { columnId, title: '나만 보는 것' })).data.id;
  const given = (await mate.call('POST', `/boards/${theirs}/cards`, { columnId, title: '부탁' })).data.id;
  db.prepare('UPDATE cards SET assignee_id = ? WHERE id = ?').run(guest.id, given);
  const seen = await guest.call('GET', `/boards/${theirs}`);
  assert.equal(seen.status, 200);
  assert.deepEqual(seen.data.cards.map((c: { id: number }) => c.id), [given]);
  assert.notEqual(mine, given);
});

test('a login waiting for a new password or for the code from the app goes on no more once the password, the app or the account changed', async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail: Mailer = { from: 'team@example.com', async send(to, subject, text) { sent.push({ to, subject, text }); } };
  const { client, db } = setup(undefined, undefined, mail);
  const boss = client();
  await boss('POST', '/setup', admin);
  const token = (await boss('POST', '/invites')).data.token;
  const asked = await client()('POST', `/invites/${token}`, member);
  await client()('POST', `/invites/${token}/verify`, { ticket: asked.data.ticket, code: /인증번호: (\d{6})/.exec(sent.at(-1)!.text)![1] });
  const owner = client();
  await owner('POST', '/login', member);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  // Someone got in with a password mailed to them, and waits to set their own; the owner sets a new one meanwhile.
  await client()('POST', '/password/forgot', { email: member.email });
  await settle();
  const mailed = /임시 비밀번호: (\S+)/.exec(sent.at(-1)!.text)![1];
  const waiting = client();
  const wait = await waiting('POST', '/login', { email: member.email, password: mailed });
  assert.equal(wait.data.newPassword, true);
  assert.equal((await owner('PATCH', '/me', { password: 'password-owner', currentPassword: member.password })).status, 200);
  assert.equal((await waiting('POST', '/login/password', { ticket: wait.data.ticket, password: 'password-taken' })).status, 401);
  assert.equal((await waiting('GET', '/me')).data.user, null);

  // With the app: the password is right, the code is to come; the password changes, and the code lets no one in.
  const { secret } = (await owner('POST', '/me/otp/setup')).data;
  await owner('POST', '/me/otp', { code: codeAt(fromBase32(secret), stepAt(Date.now())) });
  const code = () => { db.prepare('UPDATE users SET otp_step = -1').run(); return codeAt(fromBase32(secret), stepAt(Date.now())); };
  const other = client();
  const first = await other('POST', '/login', { email: member.email, password: 'password-owner' });
  assert.equal(first.data.otp, true);
  assert.equal((await owner('PATCH', '/me', { password: 'password-again', currentPassword: 'password-owner' })).status, 200);
  assert.equal((await other('POST', '/login/otp', { ticket: first.data.ticket, code: code() })).status, 401, 'after a new password');
  // Nor once the account is turned off.
  const memberId = (await owner('GET', '/me')).data.user.id;
  const third = await other('POST', '/login', { email: member.email, password: 'password-again' });
  assert.equal(third.data.otp, true);
  assert.equal((await boss('PATCH', `/users/${memberId}`, { active: false })).status, 200);
  assert.equal((await other('POST', '/login/otp', { ticket: third.data.ticket, code: code() })).status, 401, 'after turned off');
  assert.equal((await other('GET', '/me')).data.user, null);
});

test('a file on its way when the account is turned off is not kept', async () => {
  const { app, client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boardId = (await call('POST', '/boards', { name: '보드', isPublic: true })).data.id;
  const columnId = (await call('GET', `/boards/${boardId}`)).data.columns[0].id;
  const mate = await joiner(client, call)(member);
  const cardId = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '카드', assigneeId: mate.id })).data.id;
  const cookie = await cookieOf(app, member);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      if (sent === 1) await held;
      if (sent === 2) return ctl.close();
      sent++;
      ctl.enqueue(new Uint8Array(1024));
    },
  });
  const upload = app.request(`/api/cards/${cardId}/files?name=a.bin`, { method: 'POST', headers: { 'x-mira': '1', cookie, 'content-type': 'application/octet-stream' }, body, duplex: 'half' } as RequestInit);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await call('PATCH', `/users/${mate.id}`, { active: false })).status, 200);
  release();
  const res = await upload;
  assert.equal(res.status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files').get()!.n, 0);
});

// ---- What the third review of 0.2.21 found, kept from coming back. ----

test('an import reaches only the cards still on its board, not one moved since to a board the importer does not see', async () => {
  const { client, db } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const boss = await joiner(client, call)({ name: '팀장', email: 'boss@example.com', password: 'password-3' }, { role: 'admin' });
  const source = 'http://jira.example.com/jira';
  const issue = (key: string) => ({ key, title: key, description: toRichText('본문', []), stage: 'todo', priority: 'medium', startDate: null, dueDate: null, doneDate: null, assignee: null, comments: [] });
  const { id, boardId } = (await boss.call('POST', '/imports/jira', { source, project: 'ABC', name: '가져온 보드' })).data;
  assert.deepEqual((await boss.call('POST', `/imports/${id}/issues`, { issues: [issue('ABC-1'), issue('ABC-2')] })).data, { added: 2 });
  const moved = db.prepare("SELECT c.id FROM import_items i JOIN cards c ON c.id = i.card_id WHERE i.source_id = 'ABC-1'").get()!.id as number;
  // The 슈퍼관리자 takes one into a private board of their own.
  const hidden = (await call('POST', '/boards', { name: '비밀' })).data.id;
  assert.equal((await call('POST', `/cards/${moved}/board`, { boardId: hidden })).status, 200);
  assert.equal(db.prepare('SELECT board_id FROM cards WHERE id = ?').get(moved)!.board_id, hidden);
  const parents = await boss.call('POST', `/imports/${id}/parents`, { pairs: [{ key: 'ABC-1', parent: 'ABC-2' }, { key: 'ABC-2', parent: 'ABC-1' }] });
  assert.deepEqual(parents.data, { linked: 0, failed: ['ABC-1', 'ABC-2'] });
  assert.equal(db.prepare('SELECT parent_id FROM cards WHERE id = ?').get(moved)!.parent_id, null);
  assert.equal((await boss.call('POST', `/imports/${id}/files?key=ABC-1&attachment=1&sha256=${'0'.repeat(64)}&name=a.txt`, 'x')).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files WHERE card_id = ?').get(moved)!.n, 0);
  // Sent again, it is in already: not made a second time.
  assert.deepEqual((await boss.call('POST', `/imports/${id}/issues`, { issues: [issue('ABC-1')] })).data, { added: 0 });
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.length, 1);
  assert.equal((await boss.call('POST', `/imports/${id}/finish`, {})).status, 200);
});

test('the process of a closed board is not changed, by its owner neither', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const { id } = (await call('POST', '/processes', { name: '온보딩' })).data;
  await call('PATCH', `/processes/${id}`, { steps: [step(1, 1, []), step(2, 1, [1])] });
  const { boardId } = (await call('POST', `/processes/${id}/run`, { name: '1회차', startDate: '2026-01-05', isPublic: true })).data;
  const steps = ((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.filter((c) => c.process).map((c) => ({ id: c.id }));
  assert.equal((await call('POST', `/boards/${boardId}/close`, {})).status, 200);
  const change = await call('POST', `/boards/${boardId}/process`, { steps: [...steps, { id: -1, title: '추가', days: 1, after: [] }], remove: [] });
  assert.equal(change.status, 403);
  assert.equal(((await call('GET', `/boards/${boardId}`)).data as BoardDetail).cards.length, 2);
  assert.equal((await call('DELETE', `/boards/${boardId}/close`)).status, 200);
  assert.equal((await call('POST', `/boards/${boardId}/process`, { steps, remove: [] })).status, 200, 'opened again, it is');
});

test('an AI request says which part of the AI it is, so that one turned off is never asked', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  assert.equal((await call('POST', '/ai', { system: 'S', prompt: 'P' })).status, 400, 'not without saying it');
  assert.equal((await call('POST', '/ai', { system: 'S', prompt: 'P', feature: 'chat' })).status, 400, 'nor a part asked elsewhere');
  assert.equal((await call('PATCH', '/ai/features', { writing: false })).status, 200);
  assert.equal((await call('POST', '/ai', { system: 'S', prompt: 'P', feature: 'writing' })).status, 403);
});

test('a comment is not taken back on a closed board, nor from a card its writer no longer sees', async () => {
  const { client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const mate = await joiner(client, call)(member);
  const boardId = (await call('POST', '/boards', { name: '보드', isPublic: true })).data.id;
  const columnId = (await call('GET', `/boards/${boardId}`)).data.columns[0].id;
  const cardId = (await call('POST', `/boards/${boardId}/cards`, { columnId, title: '카드' })).data.id;
  const mine = (await mate.call('POST', `/cards/${cardId}/comments`, { body: '첫 댓글' })).data.id;
  const second = (await mate.call('POST', `/cards/${cardId}/comments`, { body: '둘째 댓글' })).data.id;
  assert.equal((await call('POST', `/boards/${boardId}/close`, {})).status, 200);
  assert.equal((await mate.call('DELETE', `/comments/${mine}`)).status, 403, 'closed');
  assert.equal((await call('DELETE', `/boards/${boardId}/close`)).status, 200);
  assert.equal((await mate.call('DELETE', `/comments/${mine}`)).status, 200, 'open again');
  // Off the board, nothing of it is theirs to touch.
  assert.equal((await call('PUT', `/boards/${boardId}/public`, { isPublic: false })).status, 200);
  assert.equal((await mate.call('DELETE', `/comments/${second}`)).status, 404);
});

/**
 * Every write route of a board's things, as the server's code has them, called by who should be refused: a view-only
 * member of a private board, the owner of a closed one, a guest from outside on a public board, and a read-only API
 * token. A route made later is called too. Each is sent with an empty body, and again with one that the owner could
 * use when the empty one was refused for its form or went through: what goes through is a hole, but what is allowed.
 */
test('no write route of a board lets through who only looks, a closed board, a guest from outside or a read-only token', async () => {
  const { app, client } = setup();
  const call = client();
  await call('POST', '/setup', admin);
  const dir = new URL('../server/routes/', import.meta.url);
  const routes = [...new Set(readdirSync(dir).flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/app\.(post|patch|put|delete)\('(\/api\/(?:boards|cards|columns|labels|comments|files|versions|trash|webhooks)\/:id[^']*)'/g)].map((m) => `${m[1]} ${m[2]}`)))]
    .map((r) => r.split(' ') as [string, string]);
  assert.ok(routes.length > 40, `${routes.length} routes`);
  const rank = ([m, p]: [string, string]) => (m !== 'delete' ? 1 : p === '/api/boards/:id/close' ? 3 : p === '/api/boards/:id' ? 4 : 2);
  routes.sort((x, y) => rank(x) - rank(y));
  const owner = await joiner(client, call)({ name: '오너', email: 'owner@example.com', password: 'password-3' }, { role: 'admin' });
  const look = await joiner(client, call)(member);
  const things = async (name: string, isPublic: boolean) => {
    const board = (await owner.call('POST', '/boards', { name, isPublic })).data.id as number;
    const [todo, doing] = (await owner.call('GET', `/boards/${board}`)).data.columns;
    const label = (await owner.call('POST', `/boards/${board}/labels`, { name: '라벨', color: 'red' })).data.id;
    const card = (await owner.call('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '카드' })).data.id;
    const gone = (await owner.call('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '지운 카드' })).data.id;
    await owner.call('PATCH', `/cards/${card}`, { description: toRichText('하나', []) });
    await owner.call('PATCH', `/cards/${card}`, { description: toRichText('둘', []) });
    const comment = (await owner.call('POST', `/cards/${card}/comments`, { body: '댓글' })).data.id;
    const version = (await owner.call('GET', `/cards/${card}/versions`)).data[0].id;
    const webhook = (await owner.call('POST', `/boards/${board}/webhooks`, { url: 'https://hooks.example.com/x', events: ['card.created'] })).data.id;
    await owner.call('DELETE', `/cards/${gone}`);
    const trash = (await owner.call('GET', `/boards/${board}/trash`)).data[0]?.id;
    return { board, todo: todo.id, doing: doing.id, label, card, comment, version, webhook, trash, file: 'x' };
  };
  const hidden = await things('비공개', false);
  assert.equal((await owner.call('PUT', `/boards/${hidden.board}/members/users/${look.id}`, { role: 'viewer' })).status, 200);
  const closed = await things('종료', true);
  const open = await things('공개', true);
  const guestsOwn = (await owner.call('POST', '/boards', { name: '게스트의', isPublic: false })).data.id;
  const guest = await joiner(client, call)({ name: '외부', email: 'guest@partner.com', password: 'password-4' }, { boardId: guestsOwn }, owner.call);
  assert.equal((await owner.call('POST', `/boards/${closed.board}/close`, {})).status, 200);
  const { token } = (await owner.call('POST', '/me/tokens', { name: '읽기', canWrite: false, days: 30 })).data;
  const byToken = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  type Things = Awaited<ReturnType<typeof things>>;
  const fill = (path: string, t: Things) => path.replace(/^\/api/, '')
    .replace(':id', String({ boards: t.board, cards: t.card, columns: t.todo, labels: t.label, comments: t.comment, files: t.file, versions: t.version, trash: t.trash, webhooks: t.webhook }[path.split('/')[2]]))
    .replace(':userId', String(owner.id)).replace(':groupId', '1').replace(':kind', 'board').replace(':week', '2026-12-28');
  const bodyOf = (route: string, t: Things): object | undefined => ({
    'patch /api/boards/:id': { name: '바뀜' }, 'patch /api/boards/:id/guide': { text: null }, 'post /api/boards/:id/cards': { columnId: t.todo, title: '새' },
    'post /api/boards/:id/labels': { name: '새', color: 'blue' }, 'post /api/boards/:id/columns': { name: '칸' }, 'post /api/boards/:id/process': { steps: [], remove: [] },
    'post /api/boards/:id/webhooks': { url: 'https://hooks.example.com/y', events: ['card.created'] }, 'put /api/boards/:id/public': { isPublic: true }, 'post /api/boards/:id/move-out': { passphrase: 'pass-phrase-1' },
    'put /api/boards/:id/members/users/:userId': { role: 'member' }, 'put /api/boards/:id/members/groups/:groupId': { role: 'member' },
    'put /api/boards/:id/summaries/:kind': { facts: '사실', text: '요약' }, 'put /api/boards/:id/work-report': { text: '보고' }, 'put /api/boards/:id/chat': { turns: [] },
    'patch /api/cards/:id': { title: '바뀐 카드' }, 'post /api/cards/:id/move': { columnId: t.doing }, 'post /api/cards/:id/board': { boardId: t.board },
    'post /api/cards/:id/comments': { body: '새 댓글' }, 'put /api/cards/:id/report-notes/:week': { text: '메모' }, 'patch /api/columns/:id': { name: '칸2' },
    'post /api/columns/:id/move': { direction: 1 }, 'patch /api/labels/:id': { name: '라벨2' }, 'patch /api/webhooks/:id': { active: false },
  } as Record<string, object>)[route];
  // What each may do: their own things, comments where they may comment, and running a closed board.
  const own = ['put /api/boards/:id/star', 'delete /api/boards/:id/star', 'put /api/cards/:id/star', 'delete /api/cards/:id/star', 'put /api/boards/:id/chat',
    'put /api/boards/:id/summaries/:kind', 'post /api/cards/:id/collab/presence', 'post /api/boards/:id/chat', 'post /api/boards/:id/ask'];
  const allowed: Record<string, string[]> = {
    viewer: [...own, 'post /api/cards/:id/comments'],
    closed: [...own, 'patch /api/boards/:id', 'patch /api/boards/:id/guide', 'put /api/boards/:id/public', 'put /api/boards/:id/members/users/:userId',
      'delete /api/boards/:id/members/users/:userId', 'delete /api/boards/:id/members/groups/:groupId', 'post /api/boards/:id/webhooks', 'patch /api/webhooks/:id',
      'post /api/webhooks/:id/ping', 'delete /api/webhooks/:id', 'delete /api/boards/:id/close', 'delete /api/boards/:id',
      // Reads it all, to send it to another server.
      'post /api/boards/:id/move-out'],
    guest: [], token: [],
  };
  const through: string[] = [];
  for (const [who, send, t] of [['viewer', look.call, hidden], ['closed', owner.call, closed], ['guest', guest.call, open], ['token', byToken, hidden]] as const) {
    for (const [method, path] of routes) {
      const route = `${method} ${path}`;
      let r = await send(method.toUpperCase(), fill(path, t), {});
      const again = bodyOf(route, t);
      if (r.status === 400 || (r.status < 300 && method !== 'delete' && again)) r = await send(method.toUpperCase(), fill(path, t), again ?? {});
      if ((r.status < 300 || r.status === 400) && !allowed[who].includes(route)) through.push(`${who} ${r.status} ${route}`);
    }
  }
  assert.deepEqual(through, []);
});
