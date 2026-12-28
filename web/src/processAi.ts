import { moveStep, allBefore, inOrder, MAX_DAYS, MAX_STEPS, plan, withoutDetours, withoutSlack, withSlack, type Step } from '../../shared/process.ts';
import type { User } from '../../shared/types.ts';
import { cut, flat, lastThatFit, roomAfter, talkLine, type Turn, workers } from '../../shared/aiText.ts';

export type { Turn };

export const SYSTEM = `당신은 회사의 업무 프로세스를 함께 설계하는 도우미입니다. 요청을 듣고 업무를 단계로 나누어 표로 씁니다.
답은 반드시 아래 형식으로만 쓰세요.

답: 무엇을 만들었거나 바꿨는지 한두 문장. 한국어 존댓말.
번호 | 단계 이름 | 구분 | 담당자 | 일수 | 선행 | 할 일

형식을 지킨 예:
답: 사무실 이전 절차를 8단계로 만들었습니다. 계약, 내부 공사, 이사가 전체 일정을 정하고, 나머지는 그동안 여유 있게 진행합니다.
1 | 새 사무실 계약 | 핵심 |  | 5 | - | 조건을 확인하고 임대차 계약서에 서명합니다.
2 | 이사 업체 선정 | 일반 |  | 3 | - | 세 곳에서 견적을 받아 비교합니다.
3 | 내부 공사 | 핵심 |  | 10 | 1 | 도면을 확정하고 벽과 조명을 시공합니다.
4 | 가구 주문 | 일반 |  | 4 | 1 | 필요한 수량을 세어 주문하고 배송일을 잡습니다.
5 | 인터넷 설치 | 일반 |  | 2 | 1 | 통신사에 설치를 신청하고 속도를 확인합니다.
6 | 주소 변경 안내 | 일반 |  | 1 | 1 | 거래처와 관공서에 새 주소를 알립니다.
7 | 이사 | 핵심 |  | 1 | 2,3,4,5 | 짐을 옮기고 빠진 물건이 없는지 확인합니다.
8 | 이전 사무실 정리 | 핵심 |  | 2 | 7 | 원상 복구하고 열쇠를 돌려줍니다.

규칙:
- 단계 이름은 짧은 명사형으로 씁니다. 번호는 1부터 차례로 붙입니다.
- 일수는 그 단계에 걸리는 근무일로, 1 이상의 정수입니다.
- 선행은 먼저 끝나야 하는 단계의 번호입니다. 여러 개면 쉼표로 나누고, 없으면 - 를 씁니다. 바로 앞 단계만 적습니다.
- 모든 단계를 한 줄로 잇지 마세요. 앞 단계의 결과물이 없으면 시작할 수 없을 때만 선행으로 적고, 기다릴 필요가 없는 단계는 같은 선행을 적어 동시에 진행하게 합니다.
- 구분에는 핵심 또는 일반을 적습니다. 핵심은 늦어지면 전체 일정이 늦어지는 단계이고, 일반은 핵심 단계를 하는 동안 여유 있게 하는 작업입니다. 예약, 안내, 서식, 참고 자료, 비품, 보관처럼 곁들여 하는 일이 일반입니다.
- 어떤 단계를 크리티컬 패스에서 빼거나 여유를 달라고 하면 그 단계의 구분을 일반으로, 크리티컬 패스에 넣어 달라고 하면 핵심으로 바꿉니다.
- 일수는 일의 양에 맞게 단계마다 따로 정합니다. 동시에 진행하는 단계의 일수를 똑같이 맞추지 마세요.
- 담당자는 팀원 이름에서만 고릅니다. 요청이나 지금 표에 나온 사람만 적고, 모르면 비워 둡니다. 부서 이름은 적지 마세요.
- 지금 표가 있으면 요청한 부분만 바꾸고, 나머지 단계는 그대로 모두 다시 씁니다.
- 바꿀 것이 없는 질문이면 '답:' 줄만 씁니다.`;

const MAX_TURNS = 6;
/** Characters of the note of a step that the AI reads. What is written on the cards it does not change anyway. */
const NOTE = 60;

/** Steps as the AI reads and writes them. It knows them by their place, not by their id. */
export function toTable(steps: Step[], users: User[]): string {
  const numberOf = (id: number) => steps.findIndex((s) => s.id === id) + 1;
  const { slots } = plan(steps);
  return steps
    .map((s, i) => [i + 1, s.title, slots.get(s.id)!.slack ? '일반' : '핵심', users.find((u) => u.id === s.assigneeId)?.name ?? '', s.days, s.after.map(numberOf).join(',') || '-', cut(flat(s.note), NOTE)].join(' | '))
    .join('\n');
}

/** Comes last, as a small model heeds that best. Without it everything is in one line, where nothing has time to spare. */
const NEW = `새로 만드는 프로세스입니다. '답:' 줄에 핵심 단계를 하는 동안 여유 있게 할 일반 작업이 무엇인지 먼저 정해 쓰고, 표에 구분을 일반으로 해서 2개 이상 넣으세요.`;
/**
 * Whether an answer stopped before the end of the table: it has fewer steps than there were, and none were to go.
 * A small model now and then stops after a few lines of a long table, and the steps after them would be lost.
 */
export const isCut = (before: Step[], steps: Step[], request: string) =>
  steps.length < before.length && !/빼|삭제|지우|지워|없애|줄여|줄이|합치|합쳐|통합|제거|묶|\d+\s*(개|단계)(로|만)/.test(request);

/** Whether the request names the steps itself and wants no others. */
const isFixed = (request: string) => /순서대로|(단계|개|것)만(?![가-힣])|그대로/.test(request);

/**
 * The whole table is always said, and the AI writes it all again: that much is kept for the answer besides. The
 * conversation before gets what is left of the limit.
 */
export function toPrompt(name: string, steps: Step[], users: User[], me: User, turns: Turn[], request: string): string {
  const head = [`프로세스 이름: ${name}`, `팀원: ${workers(users).map((u) => u.name).join(', ')}`, `요청하는 사람: ${me.name}`].join('\n\n');
  const rest = [
    steps.length ? `지금 표:\n${toTable(steps, users)}` : '지금 표는 비어 있습니다.',
    `요청: ${request}`,
    !steps.length && !isFixed(request) && NEW,
  ].filter(Boolean).join('\n\n');
  const answer = steps.length ? toTable(steps, users) : '';
  const said = lastThatFit(turns.slice(-MAX_TURNS).map(talkLine), roomAfter(SYSTEM, head, rest, answer) - 20);
  return [head, said.length && `지금까지의 대화:\n${said.join('\n')}`, rest].filter(Boolean).join('\n\n');
}

/** Whether the user has spoken of a person, or left it to the AI whom to choose. Otherwise it makes assignees up. */
export function assignable(words: string, me: User): (user: User) => boolean {
  if (/담당(자)?(를|을|도|은|는)?\s*(알아서|적당히|나눠|나누어|배정|정해|채워)/.test(words)) return () => true;
  const isMe = /(^|[\s,])(나|내|저|제)(가|는|를|한테|에게|로)?(?=[\s,.]|$)/.test(words);
  return (u) => words.includes(u.name) || (u.name.length > 2 && words.includes(u.name.slice(-2))) || (isMe && u.id === me.id);
}

/**
 * Reads an answer, also one that is still being written. Mistakes a small model makes are put right:
 * links to steps that do not exist or that lead in a circle are dropped, and what it calls side work gets time to spare.
 */
export function readAnswer(answer: string, users: User[], before: Step[], mayAssign: (user: User) => boolean): { reply: string; steps: Step[] } {
  const reply: string[] = [];
  const steps: Step[] = [];
  const side: number[] = [];
  /** What was side work until now. */
  const raised: number[] = [];
  const { slots } = plan(before);
  for (const raw of answer.replace(/\*\*|```\w*/g, '').split('\n')) {
    const line = raw.trim().replace(/^\|\s*|\s*\|$/g, '');
    const cells = line.split('|').map((c) => c.trim());
    const id = Number(/^#?(\d+)\.?$/.exec(cells[0])?.[1]);
    const kind = /^(핵심|일반)/.test(cells[2] ?? '') ? cells.splice(2, 1)[0] : '';
    if (cells.length >= 5 && id) {
      const [, title, person, days, after, ...note] = cells;
      if (!title || steps.length >= MAX_STEPS || steps.some((s) => s.id === id)) continue;
      const known = before.find((s) => s.title === title);
      if (kind.startsWith('일반')) side.push(id);
      else if (kind && known && slots.get(known.id)!.slack) raised.push(id);
      const assignee = workers(users).find((u) => u.name === person.replace(/님$/, ''));
      steps.push({
        id,
        title: title.slice(0, 200),
        note: note.join('|').trim() || known?.note || '',
        assigneeId: assignee && (known?.assigneeId === assignee.id || mayAssign(assignee)) ? assignee.id : null,
        days: Math.min(MAX_DAYS, Math.max(1, Math.round(parseFloat(days)) || 1)),
        after: [...new Set((after.match(/\d+/g) ?? []).map(Number))].filter((n) => n !== id),
      });
    } else if (line && cells.length < 3 && !/^[-|:\s]+$/.test(line)) {
      reply.push(line.replace(/^답\s*:\s*/, ''));
    }
  }
  const linked: Step[] = steps.map((s) => ({ ...s, after: [] }));
  steps.forEach((s, i) => {
    for (const id of s.after) {
      if (linked.some((x) => x.id === id) && !allBefore(linked, id).has(s.id)) linked[i] = { ...linked[i], after: [...linked[i].after, id] };
    }
  });
  // The table does not tell which links begin together; those of steps from before stay where the link does.
  const titleOf = new Map(before.map((b) => [b.id, b.title]));
  for (const [i, s] of linked.entries()) {
    const known = before.find((b) => b.title === s.title);
    const together = (known?.together ?? []).map((id) => linked.find((x) => x.title === titleOf.get(id))?.id).filter((id): id is number => id !== undefined && s.after.includes(id));
    if (together.length) linked[i] = { ...s, together };
  }
  const sorted = withoutDetours(inOrder(linked)!);
  const relaxed = side.reduce((now, id) => withSlack(now, id) ?? now, sorted);
  // It says that it has done this, as it does not know how long everything takes together.
  for (const s of relaxed) {
    const known = before.find((b) => b.title === s.title);
    if (side.includes(s.id) && known && !slots.get(known.id)!.slack && !plan(relaxed).slots.get(s.id)!.slack) {
      reply.push(`다만 '${s.title}' 단계는 동시에 하는 일 가운데 가장 오래 걸려서 여유를 만들 수 없습니다. 크리티컬 패스에 그대로 있습니다.`);
    }
  }
  return { reply: reply.join('\n').trim(), steps: raised.reduce((now, id) => withoutSlack(now, id), relaxed) };
}

/**
 * Gives the steps of an answer the ids of those they were before. The AI numbers them anew each time.
 * One with a new name in the place of one that is gone is taken for the same step, renamed. New ones get negative ids.
 */
export function matchSteps(before: Step[], answer: Step[], source: 'local' | 'model' = 'model'): Step[] {
  if (source === 'local') return answer;
  const left = new Set(before);
  const known = new Map<number, Step>();
  const match = (s: Step, old: Step | undefined) => {
    if (!old || !left.delete(old)) return;
    known.set(s.id, old);
  };
  for (const s of answer) match(s, [...left].find((b) => b.title === s.title));
  answer.forEach((s, i) => known.has(s.id) || match(s, before[i]));
  const ids = new Map(answer.map((s, i) => [s.id, known.get(s.id)?.id ?? -i - 1]));
  // What is written on the cards is not the AI's to change here.
  return answer.map((s) => ({ ...s, id: ids.get(s.id)!, note: known.get(s.id)?.note ?? s.note, after: s.after.map((id) => ids.get(id)!) }));
}

/** A precise scheduling command should never require regenerating the whole table. */
export function parallelEdit(before: Step[], request: string): Step[] | null {
  const words = request.replace(/\s/g, '').replace(/[.!]+$/, '');
  const pair = /^(\d+)(?:단계)?(?:와|과|랑|,|하고)(\d+)단계(?:를|을|가)?(.+)$/.exec(words);
  const parallel = /^(?:동시에|병렬로)(?:진행|시작)?(?:하도록|하게|되게)?(?:바꿔|해|설정해|변경해)(?:줘|주세요)?$/;
  const sameStart = /^시작일(?:을)?같게맞춰(?:줘|주세요)?$/;
  if (pair && !parallel.test(pair[3]) && !sameStart.test(pair[3])) return null;
  if (!pair || !before.length) return null;
  const a = before[Number(pair[1]) - 1], b = before[Number(pair[2]) - 1];
  if (!a || !b || a === b) throw new Error('서로 다른 두 단계의 번호를 확인해 주세요.');
  const original = plan(before).slots;
  if (original.get(a.id)?.start === original.get(b.id)?.start) return before;
  const next = moveStep(before, b.id, { beside: a.id, isLeft: false });
  // Moving a step can detach another pair that was explicitly set to start together.
  if (before.some((old) => old.together?.some((id) =>
    !next.find((s) => s.id === old.id)?.together?.includes(id)))) {
    throw new Error('기존 함께 시작 설정이 풀리는 요청입니다. 흐름도에서 연결을 확인해 주세요.');
  }
  const { slots } = plan(next);
  if (slots.get(a.id)?.start !== slots.get(b.id)?.start) throw new Error('두 단계의 시작일 설정을 확인해 주세요.');
  return next;
}

/** Count edits after matching by title, since model row numbers are not card IDs. */
export function changedFields(before: Step[], answer: Step[], template = false): string {
  const next = matchSteps(before, answer);
  const fields = { title: '이름', days: '기간', assigneeId: '담당자' } as const;
  const changes = (Object.keys(fields) as (keyof typeof fields)[]).flatMap((key) => {
    const count = next.filter((s) => before.some((old) => old.id === s.id && old[key] !== s[key])).length;
    return count ? [fields[key] + ' ' + count + '건'] : [];
  });
  const same = (a: number[] = [], b: number[] = []) => a.length === b.length && a.every((id) => b.includes(id));
  const links = next.filter((s) => before.some((old) => old.id === s.id &&
    (!same(old.after, s.after) || !same(old.together, s.together))));
  if (links.length) changes.push('선행 관계 ' + links.length + '건');
  const added = next.filter((s) => s.id < 0).length;
  const removed = before.filter((s) => !next.some((n) => n.id === s.id)).length;
  if (added) changes.push('단계 추가 ' + added + '건');
  if (removed) changes.push('단계 삭제 ' + removed + '건');
  if (template && answer.some((s, i) => before.find((b) => b.id === next[i].id)?.note !== s.note)) changes.push('단계 설명');
  return changes.join(', ');
}
