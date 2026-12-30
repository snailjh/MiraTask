import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { CALENDAR_SYSTEM, calendarDays } from '../server/calendarWorld.ts';
import { openDb } from '../server/db.ts';
import { HELP_READ_SYSTEM } from '../server/help.ts';
import { addDays, localDay } from '../shared/dates.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-calendar-'));
after(() => rmSync(temp, { recursive: true, force: true }));

test('one asks Mira of one\'s own calendar: the days asked of, what is on each, the days off, and nobody else\'s', async () => {
  const reads: string[] = [];
  const told: { system: string; prompt: string }[] = [];
  const llm = createServer(async (req, res) => {
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [{ id: 'small', type: 'llm', state: 'loaded' }] }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text || '{}');
    if (!request.messages) return res.writeHead(404).end('{}');
    const line = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
    const [{ content: system }, { content: asked }] = request.messages;
    const end = (content: string) => res.end(line({ content }) + line({}, 'stop') + 'data: [DONE]\n\n');
    if (system.startsWith(HELP_READ_SYSTEM)) {
      reads.push(asked);
      const q = asked.split('# 질문\n').at(-1);
      return end(JSON.stringify(/어떻게/.test(q) ? { need: q, pages: [], has: '없음', world: '사용법' } : /알려줘/.test(q) ? { need: '내 일정 보기', pages: ['캘린더'], has: '있음', world: '사용법' } : { need: q, pages: [], world: '내 일정' }));
    }
    told.push({ system, prompt: asked });
    end('답입니다.');
  });
  await new Promise<void>((done) => llm.listen(0, '127.0.0.1', done));
  after(() => { llm.closeAllConnections(); llm.close(); });

  const dir = mkdtempSync(join(temp, 'manual-'));
  mkdirSync(join(dir, 'ko', '01-시작'), { recursive: true });
  writeFileSync(join(dir, 'ko', '01-시작', 'index.md'), '# 시작하기\n\n[캘린더](page:캘린더)를 봅니다.\n');
  writeFileSync(join(dir, 'ko', '01-시작', '01-캘린더.md'), '# 캘린더\n\n## 하는 법\n\n1. 위쪽 막대의 내 일정을 누릅니다.\n2. 일정 추가를 누릅니다.\n');
  const db = openDb(':memory:');
  const app = createApp(db, mkdtempSync(join(temp, 'files-')), { url: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1` } as never, undefined, null, null);
  app.manual.start(dir);
  const client = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, { method, headers: { 'x-mira': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, data: type.includes('ndjson') ? (await res.text()).trim().split('\n').map((l) => JSON.parse(l)) : type.includes('json') ? await res.json() : null } as { status: number; data: any };
    };
  };
  const admin = client();
  await admin('POST', '/setup', { name: '관리자', email: 'admin@example.com', password: 'password-1' });
  const member = client();
  await member('POST', `/invites/${(await admin('POST', '/invites')).data.token}`, { name: '팀원', email: 'member@example.com', password: 'password-1' });
  const memberId = (db.prepare("SELECT id FROM users WHERE name = '팀원'").get() as { id: number }).id;
  const board = (await admin('POST', '/boards', { name: '웹', isPublic: true })).data.id;
  const [todo] = (await admin('GET', `/boards/${board}`)).data.columns;

  const today = localDay();
  const tomorrow = addDays(today, 1);
  const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
  assert.equal((await member('POST', '/calendar/events', { title: '주간 회의', start: at(today, 10), end: at(today, 11) })).status, 201);
  await member('POST', '/calendar/events', { title: '워크숍', start: tomorrow, end: addDays(tomorrow, 1) });
  await admin('POST', '/calendar/events', { title: '관리자 병원 예약', start: at(today, 14), end: at(today, 15) });
  const card = (await admin('POST', `/boards/${board}/cards`, { columnId: todo.id, title: '보고서 제출' })).data.id;
  await admin('PATCH', `/cards/${card}`, { assigneeId: memberId, dueDate: tomorrow });
  await admin('PUT', `/holidays/${tomorrow}`, { name: '창립 기념일' });

  // Of today: one's own meeting, not another's.
  const asked = await member('POST', `/boards/${board}/ask`, { question: '오늘 내 일정은?', screen: 'kanban' });
  assert.equal(asked.data[0].world, 'calendar');
  assert.match(reads.at(-1)!, /- 내 일정: 묻는 사람의 캘린더/, 'the calendar among the worlds');
  assert.match(reads.at(-1)!, /# 먼저 찾아본 것[^#]*- 내 일정: '오늘' 일정 2개/);
  const facts = told.at(-1)!;
  assert.equal(facts.system, CALENDAR_SYSTEM);
  assert.match(facts.prompt, /# 내 일정 \(서버가 확인한 사실\)\n묻는 사람의 캘린더에서 '오늘', [^\n]+입니다\.[^\n]*일정 2개\.\n## [^\n]+ · 오늘\n- 시작: 보고서 제출 \(내 카드\)\n- 10:00~11:00 주간 회의 \(개인 일정\)\n/, 'the card begun today, then the meeting');
  assert.doesNotMatch(facts.prompt, /병원/, 'nobody else\'s');

  // Of tomorrow: a day's event, the card due, and the day off.
  await member('POST', `/boards/${board}/ask`, { question: '내일 일정 있어?', screen: 'kanban' });
  // A public holiday on the same day, as on 1 January, is listed before the team's own.
  assert.match(told.at(-1)!.prompt, /## [^\n]+ · 휴일: (?:[^\n]+, )?창립 기념일\n- 하루 종일 워크숍 \(개인 일정\)\n- 마감: 보고서 제출 \(내 카드\)/);

  // Read as of the manual, as a small model reads it for the pages of 일정, where the calendar has what is asked: the
  // calendar answers, and nothing on the screen blinks.
  const read = await member('POST', '/ai/help', { question: '내일 일정 알려줘', screen: 'any' });
  assert.deepEqual([read.data[0].world, read.data[0].place], ['calendar', undefined]);
  assert.equal(told.at(-1)!.system, CALENDAR_SYSTEM);
  // Of no day, it is as the AI reads it.
  const noDay = (await member('POST', '/ai/help', { question: '일정 알려줘', screen: 'any' })).data[0];
  assert.deepEqual([noDay.world, noDay.sources.map((p: { title: string }) => p.title)], [undefined, ['캘린더']], 'the manual answers');

  // Of no day nor meeting: the calendar not among the worlds the question is read over, and not what answers.
  const work = await member('POST', `/boards/${board}/ask`, { question: '팀원이 맡은 일은?', screen: 'kanban' });
  assert.doesNotMatch(reads.at(-1)!, /- 내 일정:/);
  assert.notEqual(work.data[0].world, 'calendar');

  // How to put one in: the manual's, the calendar not looked in for it.
  await member('POST', `/boards/${board}/ask`, { question: '일정 추가는 어떻게 해?', screen: 'kanban' });
  assert.doesNotMatch(reads.at(-1)!, /# 먼저 찾아본 것[^#]*내 일정/);

  // A week from today where it names no day; no more than the calendar reads at once.
  assert.deepEqual(calendarDays('일정 알려줘', '2026-12-30'), { said: '오늘부터 7일', from: '2026-12-30', to: '2027-01-05' });
  assert.equal(calendarDays('올해 일정', '2026-12-30').to <= '2027-02-10', true);
});
