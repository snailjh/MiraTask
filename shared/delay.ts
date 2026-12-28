import { daysApart, workdays } from './process.ts';
import type { Card, CardNote, Column } from './types.ts';
import { cardSays, commentLine, type People, SELF_RULE } from './aiText.ts';
import { formatDay } from './format.ts';
import type { Task } from './summary.ts';
import { outlook, span, toRow, type Row } from './timeline.ts';

/** How the AI is asked why a process is late. What can be worked out from the dates is told to it, as a small model gets that wrong. */
export function rootCauses(text: string, facts: string): string {
  const section = facts.split('【지연이 시작된 단계:')[1]?.split('\n【')[0];
  if (!section) return text;
  const roots = Array.from(section.matchAll(/^- #(\d+) /gm), (m) => m[1]);
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const reasons = new Map<string, string>();
  for (const line of lines) {
    const card = /^[-*•]?\s*#(\d+)\s+(.+:.+)$/.exec(line);
    if (card) reasons.set(card[1], '- #' + card[1] + ' ' + card[2]);
  }
  if (!roots.length || roots.some((id) => !reasons.has(id)) || !lines.at(-1)?.startsWith('다음에 할 일:')) return '';
  return [lines[0], ...roots.map((id) => reasons.get(id)), lines.at(-1)].join('\n');
}

export const DELAYS: Task = {
  filter: rootCauses,
  system: `당신은 업무 프로세스의 일정이 왜 늦어졌는지 팀에게 설명하는 도우미입니다. 한국어 존댓말로 아래 형식에 맞춰 쓰세요.

첫 줄: 가장 큰 원인이 된 단계와 그 까닭을 한 문장으로. 전체가 며칠 늦는지는 화면에 따로 나오니 숫자를 쓰지 마세요.
다음 줄부터: 【지연이 시작된 단계】에 있는 단계를 한 줄에 하나씩, 주어진 순서대로 쓰세요.
- #번호 제목: 왜 늦었는지와 전체 일정에 주는 영향을 1~2문장으로.
마지막 줄: '다음에 할 일:'로 시작해서, 【지금 할 수 있는 단계】 가운데 누가 어떤 단계를 먼저 시작하거나 끝내야 하는지 한 문장으로. 담당자와 단계 이름을 꼭 쓰세요.

- 본문이나 댓글에 늦어진 사정이 적혀 있으면 그 요점을 사유로 꼭 쓰세요. 누가 한 말인지도 밝히세요.
- '적힌 사유 없음'이라고 된 단계는 일정에서 알 수 있는 것만 쓰고, 담당자에게 사유를 확인해야 한다고 쓰세요. 사유를 지어내지 마세요.
- 【앞 단계 때문에 밀린 단계】는 결과이므로 원인 목록에서 제외하세요.
- '아직 시작하지 않음'이라고 된 단계를 시작했다고 쓰지 마세요.
- '여유 안에서 늦음'이라고 된 단계는 전체 일정을 늦추지 않습니다.
- 날짜, 일수, 이름은 주어진 그대로 쓰고, 주어지지 않은 원인이나 진행 상황은 쓰지 마세요.
- 사람은 '박준호님'처럼 이름에 '님'을 붙이세요.
- 누구를 탓하는 말투나, 기한을 잘 지키자는 식의 뻔한 조언은 쓰지 마세요.
- 인사말, 제목, 굵은 글씨는 쓰지 마세요.
${SELF_RULE}`,
  reminder: `이제 지연 사유를 쓰세요. 첫 줄은 가장 큰 원인 한 문장(일수 없이), 그다음은 【지연이 시작된 단계】마다 한 줄씩 '- #번호 제목: 설명', 마지막 줄은 '다음에 할 일: 설명'입니다. 【 】로 된 묶음 제목은 쓰지 말고, 다른 묶음의 단계도 따로 쓰지 마세요. 번호와 제목은 위에 적힌 그대로 옮기세요.`,
};

const MOST = 6; // steps that the AI is told of in full

interface Late {
  row: Row;
  /** What is due to the step itself, in words, and by how many working days. */
  own: string[];
  days: number;
  /** The step before it that has pushed it back. */
  by?: Row;
}

/** Why a step ends later than planned: because of one before it, because of itself, or both. */
function reasonsOf(row: Row, rows: Row[], now: string): Late | null {
  const { card, state, from, to, overdue } = row;
  const { planned } = card.process!;
  if (!from || !to || !planned.from || !planned.to || row.late <= 0) return null;
  const own: string[] = [];
  let days = 0;
  const before = rows.filter((r) => card.after.includes(r.card.id) && r.to && r.late > 0).toSorted((a, b) => (a.overdue ?? a.to!).localeCompare(b.overdue ?? b.to!)).at(-1);
  const isUnstarted = state === 'todo' && from < now && !rows.some((r) => card.after.includes(r.card.id) && r.state !== 'done');
  const start = daysApart(planned.from, isUnstarted ? now : from);
  const ownStart = start - Math.max(0, before?.late ?? 0);
  if (ownStart > 0) {
    days += ownStart;
    own.push(isUnstarted ? `시작할 수 있게 된 뒤로 ${ownStart}일이 지났는데 아직 시작하지 않음` : state === 'todo' ? `시작일을 ${ownStart}일 뒤로 미룸` : `예정보다 ${ownStart}일 늦게 시작함`);
  }
  const longer = workdays(from, isUnstarted || !overdue ? to : overdue) - workdays(planned.from, planned.to);
  if (longer > 0 && (state !== 'todo' || !overdue)) {
    days += longer;
    own.push(state === 'done' ? `계획한 ${workdays(planned.from, planned.to)}일보다 ${longer}일 더 걸림` : state === 'doing' ? `계획보다 ${longer}일 더 걸리는 중` : `기간을 ${longer}일 늘림`);
  }
  if (overdue && state === 'doing') own.push('종료일이 지났는데 아직 끝나지 않음');
  return { row, own, days, by: before };
}

/** What the AI is told about a process that is late, and the steps that it is about. Null when it is not. */
export function delaysOf(cards: Card[], columns: Column[], now: string) {
  const rows = cards.map((c) => toRow(c, columns, now));
  const found = rows.flatMap((r) => reasonsOf(r, rows, now) ?? []);
  if (!found.length) return null;
  const isFree = (l: Late) => l.row.state !== 'done' && l.row.late <= l.row.card.process!.slack;
  const roots = found.filter((l) => l.days > 0 || !l.by).toSorted((a, b) => Number(isFree(a)) - Number(isFree(b)) || b.days - a.days).slice(0, MOST);
  const pushed = found.filter((l) => !roots.includes(l));
  const isReady = (r: Row) => r.state === 'doing' || (r.state === 'todo' && !rows.some((b) => r.card.after.includes(b.card.id) && b.state !== 'done'));
  // What the whole waits for first, then what has the fewest days to spare.
  const ready = rows.filter(isReady).toSorted((a, b) => a.card.process!.slack - b.card.process!.slack).slice(0, 4);

  const facts = (notes: CardNote[], p: People) => {
    const { end, planned, late, isDone } = outlook(cards, columns, now);
    const name = ({ card }: Row) => cardSays.name(card);
    const state = { todo: '아직 시작하지 않음', doing: '진행 중', done: '완료' };
    const who = ({ card }: Row) => p.assignee(card.assigneeId);
    const said = (id: number) => notes.find((n) => n.id === id)?.comments.map((m) => `  댓글 ${commentLine(p, m)}`) ?? [];
    return [
      `전체 일정: 처음 계획은 ${planned ? formatDay(planned) : '없음'}까지, ${isDone ? '실제로' : '이대로면'} ${end ? formatDay(end) : '알 수 없음'}에 ${isDone ? '끝남' : '끝남(예상)'}. ${late > 0 ? `근무일 ${late}일 늦음` : '전체는 늦지 않음'}`,
      `【지연이 시작된 단계: ${roots.length}개】`,
      ...roots.flatMap((l) => {
        const { card } = l.row;
        const note = notes.find((n) => n.id === card.id);
        return [
          [
            `- ${name(l.row)}`,
            who(l.row),
            state[l.row.state],
            `처음 계획 ${span(card.process!.planned.from!, card.process!.planned.to!)}`,
            `${l.row.state === 'done' ? '실제' : '지금 일정'} ${span(l.row.from!, l.row.to!)}`,
            `이 단계가 처음 계획보다 ${l.row.late}일 늦음`,
            l.own.length > 0 && `일정에서 보이는 원인: ${l.own.join(', ')}`,
            l.by && `앞 단계 ${name(l.by)} 때문에도 ${l.by.late}일 밀림`,
            isFree(l) ? '여유 안에서 늦음, 전체 일정은 그대로' : '전체 일정에 영향을 줌',
            !note?.body && !note?.comments.length && '적힌 사유 없음',
          ].filter(Boolean).join(' | '),
          ...(note?.body ? [`  본문: ${note.body}`] : []),
          ...said(card.id),
        ];
      }),
      ...(pushed.length ? [`【앞 단계 때문에 밀린 단계: ${pushed.length}개】`, ...pushed.flatMap((l) => [`- ${name(l.row)} | ${who(l.row)} | ${state[l.row.state]} | ${l.row.late}일 밀림`, ...said(l.row.card.id)])] : []),
      ...(ready.length ? ['【지금 할 수 있는 단계】', ...ready.map((r) => `- ${name(r)} | ${who(r)} | ${state[r.state]} | ${r.card.process!.slack ? `여유 ${r.card.process!.slack}일` : '늦어지면 전체 일정이 늦어짐'}`)] : []),
    ].join('\n');
  };
  return { ids: [...roots, ...pushed.slice(0, MOST)].map((l) => l.row.card.id), facts };
}
