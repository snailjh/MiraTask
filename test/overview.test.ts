import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localDay } from '../shared/dates.ts';
import type { BoardDetail, BoardItem, Card, Column, Given, Notice, User } from '../shared/types.ts';
import { GIVEN, NOBODY, overviewFacts, planOverview } from '../web/src/overviewFacts.ts';

const me: User = { id: 1, name: '나', email: 'me@example.com', role: 'member', active: true, image: null, isAgent: false, hasOtp: false, invitedBy: null, isGuest: false };
const mate: User = { id: 2, name: '팀원', email: 'mate@example.com', role: 'member', active: true, image: null, isAgent: false, hasOtp: false, invitedBy: null, isGuest: false };
const users = [me, mate];
const columns: Column[] = [
  { id: 10, name: '할 일', isDone: false, color: 'gray' },
  { id: 11, name: '진행 중', isDone: false, color: 'blue' },
  { id: 12, name: '완료', isDone: true, color: 'green' },
];
const inDays = (days: number) => localDay(new Date(Date.now() + days * 86_400_000));

let next = 1;
const card = (title: string, more: Partial<Card> = {}): Card => {
  const id = next++;
  return {
    id, number: id, parentId: null, columnId: 10, title, priority: 'medium', dueDate: null, startDate: null, doneDate: null, dueFrom: null,
    createdBy: me.id, assigneeId: me.id, labelIds: [], aiLabelIds: [], checkDone: 0, checkTotal: 0, commentCount: 0, fileCount: 0,
    updatedAt: '2026-12-01T00:00:00.000Z', process: null, after: [], ...more,
  };
};
const boardOf = (cards: Card[], more: Partial<BoardDetail> = {}): BoardDetail => ({ board: { id: 1, name: '팀 보드', createdBy: me.id, isPublic: true }, columns, labels: [], cards, isOwner: true, canWork: true, members: { people: [{ userId: me.id, role: 'owner' }], groups: [], userIds: [me.id] }, ...more });
const item = (id: number, name: string, isPersonal = false): BoardItem => ({ id, name, createdBy: me.id, isPublic: true, cards: 0, openCards: 0, isProcess: false, isPersonal, isTutorial: false, people: [], groups: [], starredAt: null });
const notice = (c: Card, more: Partial<Notice> = {}): Notice => ({
  id: c.id, kind: 'comment', actorId: mate.id, cardId: c.id, cardNumber: c.number, cardTitle: c.title, boardId: 1, boardName: '팀 보드',
  text: '확인 부탁해요', isRead: false, isDone: false, createdAt: '2026-12-01T00:00:00.000Z', ...more,
});
const sum = (data: BoardDetail, boards: BoardItem[], notices: Notice[] = []) => {
  const plan = planOverview(data, boards, notices, me);
  return { plan, ...overviewFacts(plan, [], users) };
};
const names = (plan: ReturnType<typeof planOverview>) => Object.fromEntries(plan.groups.map((g) => [g.name, g.cards.map((c) => c.title)]));

test('each open card is in the first group that fits it', () => {
  const data = boardOf([
    card('누가 할지 모름', { assigneeId: null, dueDate: inDays(1) }),
    card('곧 마감', { dueDate: inDays(2) }),
    card('급함', { priority: 'urgent' }),
    card('하는 중', { columnId: 11 }),
    card('나중에'),
    card('끝남', { columnId: 12 }),
  ]);
  const { plan, facts } = sum(data, [item(1, '팀 보드')]);
  assert.deepEqual(names(plan), {
    [NOBODY]: ['누가 할지 모름'], '시작할 차례인 단계': [], '마감 임박': ['곧 마감'], '우선순위 높은 일': ['급함'], '최근 진행 중인 일': ['하는 중'], '그 밖의 할 일': ['나중에'],
  });
  assert.ok(!facts.includes('끝남'), 'what is done is not told');
  assert.match(facts, /【마감이 지났거나 가까운 일: 1개】\n- #2 곧 마감 \| 시작 전 \| 담당 나 \| 마감 [^|]+, 2일 남음/);
  assert.match(facts, new RegExp(`【${NOBODY}: 1개】\n- #1 누가 할지 모름 \\| 시작 전 \\| 담당자 미지정, 맡을 사람을 정해야 함 \\| 마감 [^|]+, 1일 남음`));
});

test('what was said to the user comes first, and its card is not told again', () => {
  const asked = card('물어본 일');
  const data = boardOf([asked, card('다른 일')]);
  const { plan, facts } = sum(data, [item(1, '팀 보드')], [notice(asked), notice(asked, { id: 99, isDone: true }), notice(asked, { id: 98, kind: 'ready' })]);
  assert.equal(plan.asked.length, 1, 'neither what is done nor that a step may start');
  assert.ok(facts.startsWith('【커뮤니케이션: 나에게 온 말】\n- #'));
  assert.match(facts, /  팀원님이 댓글에서 언급함: 확인 부탁해요/);
  assert.equal(facts.split('물어본 일').length, 2, 'once');
});

test('on the own board, cards stand under the names of their boards, and what was left to others last', () => {
  const own = card('내 일');
  const guest = card('남의 보드 일', { from: { boardId: 7, boardName: '영업', isProcess: false, parentTitle: null, labels: [], waitsFor: [] } });
  const left: Given = {
    ...card('맡긴 일', { assigneeId: mate.id, columnId: 21 }),
    from: { boardId: 8, boardName: '개발', isProcess: false, parentTitle: null, labels: [], waitsFor: [] },
    columns: [{ id: 20, name: '할 일', isDone: false, color: 'gray' }, { id: 21, name: '검토', isDone: false, color: 'blue' }],
  };
  const data = boardOf([own, guest], { board: { id: 1, name: '내 작업', createdBy: me.id, isPublic: true }, given: [left] });
  const { facts, known } = sum(data, [item(1, '내 작업', true)]);
  assert.deepEqual(
    facts.split('\n').filter((l) => l.startsWith('【')),
    ['【내 작업: 1개】', '【영업: 1개】', `【${GIVEN}, 다른 사람이 하는 중: 1개】`],
  );
  assert.match(facts, /- #\d+ 맡긴 일 \| 개발 보드 \| 진행 중\(검토 컬럼\) \| 담당 팀원/);
  assert.deepEqual(
    known.map((k) => [k.title, k.path, k.place?.name]),
    [['내 일', `/b/1/${own.number}`, '내 작업'], ['남의 보드 일', `/b/1/7-${guest.number}`, '영업'], ['맡긴 일', `/b/1/8-${left.number}`, GIVEN]],
  );
});

test('a step whose turn has come says how long it has waited', () => {
  const step = card('2단계', { process: { runId: 1, name: '출시', step: 2, total: 3, isCritical: true, slack: 0, planned: { from: null, to: null } }, dueFrom: `${inDays(-3)}T00:00:00`, after: [] });
  const { plan, facts } = sum(boardOf([step]), [item(1, '팀 보드')]);
  assert.deepEqual(names(plan)['시작할 차례인 단계'], ['2단계']);
  assert.match(facts, /3단계 중 2단계 \| 시작 전 \| 지금 시작할 차례인데 아직 시작 안 함, 시작 예정일 3일 지남 \| 담당 나 \| 늦어지면 전체 일정이 늦어지는 단계/);
});

test("the agent's comments are the AI's own answers, and what is asked of it was not asked of the user", () => {
  const agent: User = { id: 3, name: 'Mira', email: 'mira@example.com', role: 'member', active: true, image: null, isAgent: true, hasOtp: false, invitedBy: null, isGuest: false };
  const asked = card('검토할 일', { columnId: 11 });
  const data = boardOf([asked]);
  const plan = planOverview(data, [item(1, '팀 보드')], [notice(asked, { actorId: agent.id, text: '@나 디자인 단계입니다.' })], me);
  const notes = [{ id: asked.id, body: '', comments: [{ userId: me.id, text: '@Mira 검토해봐' }, { userId: agent.id, text: '@나 디자인 단계입니다.' }, { userId: mate.id, text: '시안 올렸어요' }] }];
  const { facts } = overviewFacts(plan, notes, [...users, agent]);
  assert.ok(!facts.includes('커뮤니케이션'), 'an answer of the agent is not something said to the user');
  assert.ok(!facts.includes('댓글(Mira)'));
  assert.match(facts, /  댓글 나\(AI에게 물음\): @Mira 검토해봐\n  댓글 나\(AI\): @나 디자인 단계입니다\.\n  댓글 팀원: 시안 올렸어요/);
});
