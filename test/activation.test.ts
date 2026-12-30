import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { activationOf, activeText, agoText } from '../server/activation.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-active-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

test('the cards that moved of late are read first when a question names none, by what the world kept of them', async () => {
  const told: string[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text || '{}');
    if (!request.messages) return res.writeHead(404).end('{}');
    told.push(request.messages[1].content);
    const line = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
    res.end(line({ content: '답입니다.' }) + line({}, 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), { url: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1` } as never, undefined, null, null);
  let cookie = '';
  const admin = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return type.includes('json') && !type.includes('ndjson') ? res.json() : res.text();
  };
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const me = (db.prepare("SELECT id FROM users WHERE name = '관리자'").get() as { id: number }).id;
  const board = (await admin('POST', '/boards', { name: '운영', isPublic: true })).id;
  const [todo] = (await admin('GET', `/boards/${board}`)).columns;
  const made = async (title: string) => (await admin('POST', `/boards/${board}/cards`, { columnId: todo.id, title })).id as number;
  const [backup, alarm, logs, report, quiet] = [await made('백업 점검'), await made('경보 정리'), await made('로그 정책'), await made('보고서'), await made('조용한 일')];
  db.prepare('UPDATE world_events SET at = ?').run(ago(20));
  db.prepare('UPDATE cards SET created_at = ?').run(ago(20));

  // A comment three days ago, a priority changed now, a talk of yesterday, a due date near, and an old change.
  await admin('POST', `/cards/${backup}/comments`, { body: '백업이 실패했습니다.' });
  db.prepare('UPDATE world_events SET at = ? WHERE card_id = ? AND kind = ?').run(ago(3), backup, 'comment');
  await admin('PATCH', `/cards/${alarm}`, { priority: 'high' });
  db.prepare('INSERT INTO mira_talks (user_id, at, world, board_id, world_no, question, answer, cards) VALUES (?, ?, ?, ?, 0, ?, ?, ?)')
    .run(me, ago(1), 'board', board, '로그 정책 어때?', '#3 로그 정책은 할 일에 있습니다.', JSON.stringify([logs]));
  await admin('PATCH', `/cards/${report}`, { dueDate: new Date(Date.now() + DAY).toISOString().slice(0, 10) });
  await admin('PATCH', `/cards/${quiet}`, { title: '조용한 일' + ' ' });
  db.prepare('UPDATE world_events SET at = ? WHERE card_id = ? AND at > ?').run(ago(10), quiet, ago(11));
  db.prepare('UPDATE world_events SET at = ? WHERE card_id = ? AND at > ?').run(ago(20), report, ago(21));

  const x = { all: <T>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as T[] };
  const cards = (await admin('GET', `/boards/${board}`)).cards;
  const active = activationOf(x, me, board, cards, () => false, true);
  assert.deepEqual([...active.keys()], [alarm, backup, logs], 'the newest first; the old change and the due date alone wake nothing');
  assert.deepEqual(active.get(alarm)!.why, ['우선순위 바뀜 (오늘)']);
  assert.deepEqual(active.get(backup)!.why, ['댓글 1개 (3일 전)']);
  assert.deepEqual(active.get(logs)!.why, ['미라에게 물어본 카드 (어제)']);
  assert.ok(!activationOf(x, me, board, cards, () => false, false).has(logs), 'the talks count only as one keeps them');
  db.prepare('UPDATE mira_talks SET at = ?').run(new Date().toISOString());
  assert.ok(!activationOf(x, me, board, cards, () => false, true).has(logs), 'nor those of today, which would move the world one asks of again');
  db.prepare('UPDATE mira_talks SET at = ?').run(ago(1));
  const morning = new Date().setHours(8, 0, 0, 0);
  assert.equal(agoText(new Date(morning - 9 * 3_600_000).toISOString(), morning), '어제', 'by the calendar: last night is yesterday');
  assert.equal(agoText(new Date(morning - 3_600_000).toISOString(), morning), '오늘');
  const text = activeText(active, (id) => `#${cards.find((c: { id: number }) => c.id === id).number}`);
  assert.match(text, /^# 요즘 움직인 카드 \(최근 7일[^\n]*\)\n- #2 — 우선순위 바뀜 \(오늘\)\n- #1 — 댓글 1개 \(3일 전\)\n- #3 — 미라에게 물어본 카드 \(어제\)$/);

  // Asked how things stand, Mira is told of them; asked of one card by its name, not.
  await admin('POST', `/boards/${board}/chat`, { question: '요즘 신경 써야 할 일은?', turns: [] });
  assert.match(told.at(-1)!, /# 요즘 움직인 카드[^\n]*\n- #2 경보 정리 — 우선순위 바뀜 \(오늘\)\n- #1 백업 점검 — 댓글 1개 \(3일 전\)\n\n/, 'not the talk, which the board chat does not keep');
  assert.match(told.at(-1)!, /# 질문과 관련된 카드의 내용\n[^\n]*#2 경보 정리/, 'the most alive card read first');
  await admin('POST', `/boards/${board}/chat`, { question: '보고서 언제까지야?', turns: [] });
  assert.doesNotMatch(told.at(-1)!, /요즘 움직인 카드/);
});
