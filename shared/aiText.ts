import { daysUntil, formatDay, PRIORITY_NAMES } from './format.ts';
import { type Card, type Column, stageOf, type User } from './types.ts';

/**
 * How Mira Task is written for the AI, the same in every feature that asks it, on the server and in the browser: who
 * said what, the AI itself apart from the people, where a card is, and when it is due. The facts come counted, as a
 * small model reckons days and parts badly.
 */

/**
 * The context of the model, in tokens: the most that gemma-4-e4b takes. LM Studio has to load it with that much
 * (Context Length in its settings for the model), which the admins see where they choose the model.
 */
export const CONTEXT = 131_072;
/** Of it, what is kept for the answer. The longest, a board guide, takes about a thousand. */
export const ANSWER = 1536;
/** Characters of Korean text in a token, a little under the least that e4b was measured at (1.55–1.82). */
export const PER_TOKEN = 1.5;
/**
 * The most characters that one request to the AI has, its system prompt and prompt together. The same for every
 * feature, which fills it with as much as it has to say: what there is more of is cut, and said to be.
 */
export const PROMPT_LIMIT = Math.floor((CONTEXT - ANSWER) * PER_TOKEN);

/** What is left of the limit for what can be cut, after the parts that cannot. */
export const roomAfter = (...fixed: (string | false | null | undefined | 0)[]) => PROMPT_LIMIT - fixed.reduce<number>((n, t) => n + (t ? t.length + 2 : 0), 0);

/** A text cut to a size, with … where it is cut. */
export const cut = (text: string, size: number) => (text.length > size ? `${text.slice(0, Math.max(0, size - 1))}…` : text);

/**
 * Shares a room among parts of a prompt by their weights. A part that needs less than its share takes what it needs,
 * and the others share what it leaves. `make(size)` writes a part in at most `size` characters; `Infinity` for all of it.
 * The parts come back in their order, each to be joined to the next by an empty line.
 */
export function share(room: number, parts: [weight: number, make: (size: number) => string][]): string[] {
  const wants = parts.map(([, make]) => make(Infinity).length);
  const sizes = parts.map(() => 0);
  let left = room - parts.length * 2;
  let open = parts.map((_, i) => i);
  while (open.length) {
    const weight = open.reduce((n, i) => n + parts[i][0], 0);
    const fits = open.filter((i) => wants[i] <= (left * parts[i][0]) / weight);
    if (!fits.length) {
      for (const i of open) sizes[i] = Math.max(0, Math.floor((left * parts[i][0]) / weight));
      break;
    }
    for (const i of fits) {
      sizes[i] = wants[i];
      left -= wants[i];
    }
    open = open.filter((i) => !fits.includes(i));
  }
  return parts.map(([, make], i) => (sizes[i] >= wants[i] ? make(Infinity) : make(sizes[i])));
}

/** The first of some lines that fit in `size`, with a last line that says how many are left out. */
export function linesThatFit(lines: string[], size: number, more = (n: number) => `- 그 밖에 ${n}개 더 있음`): string[] {
  const kept = firstThatFit(lines, size);
  if (kept.length === lines.length) return kept;
  const shown = firstThatFit(lines, size - more(lines.length).length - 1);
  return [...shown, more(lines.length - shown.length)];
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * When something happened, to the minute: what lets the AI tell what came before what, such as a comment written
 * after it last answered. A day without a time is told as a day.
 */
export function momentText(at: string): string {
  if (at.length <= 10) return formatDay(at);
  const d = new Date(at);
  return `${formatDay(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** What day and time it is, which the AI does not know. */
export const todayLine = () => {
  const now = new Date();
  return `오늘은 ${now.toLocaleDateString('ko-KR', { dateStyle: 'full' })}이고, 지금은 ${pad(now.getHours())}:${pad(now.getMinutes())}입니다.`;
};
/** A prompt without the line of `todayLine`, to tell whether what it asks has changed: the time changes every minute. */
export const withoutToday = (prompt: string) => prompt.replace(/오늘은 [^\n]*?이고, 지금은 \d{2}:\d{2}입니다\. ?/g, '');
/** The first line of a prompt: the day, and who reads the answer, or asks. */
export const opening = (name: string, role = '읽는 사람') => `${todayLine()} ${role}은 ${name}입니다.`;

/** What the AI said before. The AI that answers is always the one that wrote it: it has one face, Mira's. */
export const SELF = '나(AI)';
/** What someone asked the AI, which was not asked of the one who reads. */
export const ASKED_AI = 'AI에게 물음';
/** Who asks now, when that is told apart from the rest. */
export const ASKER = '지금 물은 사람';

/** Said in every prompt that has comments in it. */
export const SELF_RULE = `- '${SELF}'로 적힌 말은 당신(AI)이 전에 쓴 답입니다. 다른 사람의 의견, 확인, 요청처럼 쓰지 말고, 당신의 이름도 쓰지 마세요. 그 답은 상황을 아는 데만 쓰세요.
- '${ASKED_AI}'이 붙은 말은 사람이 AI에게 물은 것입니다. 읽는 사람에게 온 요청으로 쓰지 마세요.`;

/**
 * Said in every prompt that carries a conversation, or an answer given before: a small model reads what was said then
 * as if it were still so, and does not follow what changed in between. Where a card is, on the board, comes first.
 */
/** Said with the question to a board when it names a period (see periodPart in server/chat.ts): the list above is the answer, and no days are to be counted again. */
export const PERIOD_RULE = "질문이 기간 안의 카드를 묻는다면 '# 질문의 기간'에 미리 고른 카드와 개수를 그대로 답하세요. 날짜를 다시 계산하지 말고, 그 목록에 없는 카드는 더하지 마세요. 목록이 '없음'이면 그 기간에 그런 카드가 없다고 답하세요.";

export const NOW_RULE = `- 카드가 할 일, 진행 중, 완료 중 어디에 있는지는 지금 주어진 카드의 상태가 사실입니다. '지금까지의 대화'에서 한 답과 다르면 그 사이에 바뀐 것이니, 카드의 상태를 따르세요. 완료된 카드는 남은 일로 세지 마세요.
- 대화, 댓글, 카드에 적힌 시각은 그 일이 있었던 때입니다. 당신의 앞선 답보다 나중에 달린 댓글이나 바뀐 카드가 있으면 앞선 답을 되풀이하지 말고 그것을 근거로 답하세요. 앞선 답과 달라졌으면 그 사이에 무엇이 생겼는지 밝히세요.`;

/** One turn of a conversation with the AI, and when it was said. Older ones were kept without the time. */
export interface Turn {
  role: 'me' | 'ai';
  text: string;
  at?: string;
}

/** A turn as the AI reads it in '지금까지의 대화': when, who, and what. */
export const talkLine = (t: Turn) => `${t.at ? `[${momentText(t.at)}] ` : ''}${t.role === 'me' ? '사용자' : '도우미'}: ${flat(t.text)}`;

/** The people, as the AI is to read of them. `asker`: who asks now, which is marked. */
export function people(users: User[], asker?: number) {
  const agents = users.filter((u) => u.isAgent);
  const name = (id: number) => users.find((u) => u.id === id)?.name ?? '알 수 없음';
  const isAI = (id: number) => agents.some((a) => a.id === id);
  const callsAI = (text: string) => agents.some((a) => text.includes(`@${a.name}`));
  return {
    agents,
    name,
    isAI,
    callsAI,
    /** Who is to do it. The AI does no cards. */
    assignee: (id: number | null) => (id === null ? '담당자 없음' : `담당 ${name(id)}${id === asker ? `(${ASKER})` : ''}`),
    /** Who wrote something, with what tells it apart. `isLast`: the AI's own latest answer, for what it said "just now". */
    writer(id: number, text = '', isLast = false) {
      if (isAI(id)) return isLast ? `${SELF.slice(0, -1)}, 바로 앞의 내 답)` : SELF;
      const marks = [id === asker && ASKER, callsAI(text) && ASKED_AI].filter(Boolean);
      return marks.length ? `${name(id)}(${marks.join(', ')})` : name(id);
    },
  };
}
export type People = ReturnType<typeof people>;

/** Who may be given work: people still here, and never the AI, which does no cards. */
export const workers = (users: User[]) => users.filter((u) => u.active && !u.isAgent);

/** A comment in one line: who wrote it, when, and what. */
export const commentLine = (p: People, m: { userId: number; text: string; at?: string }) =>
  `${p.writer(m.userId, m.text)}${m.at ? `, ${momentText(m.at)}` : ''}: ${flat(m.text)}`;

const STAGE_WORDS = { todo: '시작 전', doing: '진행 중', done: '완료' };

/** Where a card is, in plain words, and the name of its column when that says more. */
export function stageText(columns: Column[], columnId: number): string {
  const word = STAGE_WORDS[stageOf(columns, columnId)];
  const name = columns.find((k) => k.id === columnId)?.name;
  return !name || ['할 일', '진행 중', '완료', word].includes(name) ? word : `${word}(${name} 컬럼)`;
}

/** When it is due, and how far off that is, counted. Null without a due date. */
export function dueText(due: string | null, isDone: boolean): string | null {
  if (!due) return null;
  const at = `마감 ${formatDay(due)}`;
  if (isDone) return at;
  const days = daysUntil(due);
  return days > 0 ? `${at}, ${days}일 남음` : days === 0 ? `${at}, 오늘` : `${at}, ${-days}일 지남`;
}

/** What is told of a card, each in the same words in every feature. A fact that is not there is false. */
export const cardSays = {
  name: (c: Pick<Card, 'number' | 'title'>) => `#${c.number} ${c.title}`,
  /** On someone's own board, where it is from. */
  board: (c: Pick<Card, 'from'>) => !!c.from && `${c.from.boardName} 보드`,
  step: (c: Pick<Card, 'process'>) => !!c.process && `${c.process.total}단계 중 ${c.process.step}단계`,
  subtaskOf: (parent: Pick<Card, 'number'>) => `#${parent.number}의 하위 작업`,
  started: (day: string) => `시작 ${formatDay(day)}`,
  finished: (day: string) => `완료 ${formatDay(day)}`,
  priority: (c: Pick<Card, 'priority'>) => c.priority !== 'medium' && `우선순위 ${PRIORITY_NAMES[c.priority]}`,
  labels: (names: string[]) => names.length > 0 && `라벨 ${names.join(', ')}`,
  checklist: (c: Pick<Card, 'checkDone' | 'checkTotal'>) => c.checkTotal > 0 && `체크리스트 ${c.checkDone}/${c.checkTotal}`,
  subtasks: (done: number, total: number) => `하위 작업 ${done}/${total}`,
  /** When it was last written on, moved or commented, for what came after an answer. */
  changed: (c: Pick<Card, 'updatedAt'>) => !!c.updatedAt && `최근 변경 ${momentText(c.updatedAt)}`,
};

/** A card in one line of a list: its facts, those that there are, apart. */
export const cardLine = (...facts: (string | false | null | undefined | 0)[]) => `- ${facts.filter(Boolean).join(' | ')}`;

/** Spaces and lines as one space. */
export const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The first of some texts that fit together in `size`. */
export function firstThatFit(texts: string[], size: number): string[] {
  const kept: string[] = [];
  let used = 0;
  for (const t of texts) {
    if (used + t.length > size) break;
    kept.push(t);
    used += t.length + 1;
  }
  return kept;
}

/** The last of them that fit, newest first, given back in their order. */
export function lastThatFit(texts: string[], size: number): string[] {
  return firstThatFit(texts.toReversed(), size).reverse();
}

/**
 * Cards in a list under a heading, in `size` characters: those still to do apart from those done, so that a done card
 * is not taken for one to do. Those to do come first, and are the last to be cut; each part says how many it leaves out.
 */
export function cardList(heading: string, toDo: string[], done: string[], size: number): string {
  const listed = firstThatFit([...toDo, ...done], size - heading.length - 80);
  const part = (name: string, lines: string[], shown: string[]) => `## ${name} (${lines.length}개${shown.length < lines.length ? ` 중 ${shown.length}개` : ''})\n${shown.join('\n') || '없음'}`;
  return [
    `# ${heading} (${toDo.length + done.length}개)`,
    part('아직 끝나지 않은 카드', toDo, listed.slice(0, toDo.length)),
    part('끝난 카드', done, listed.slice(toDo.length)),
  ].join('\n');
}

const GLANCE = 10; // cards a line of the glance names; the rest it counts
/**
 * What a small model misses when it reads a long list of cards: the ones that are late and the ones that nobody does,
 * counted beforehand. `toDo` are the cards that are not done. Empty when there is nothing to tell.
 */
export function glanceOf(toDo: Pick<Card, 'number' | 'title' | 'dueDate' | 'assigneeId'>[]): string {
  const names = (cards: typeof toDo, more: (c: (typeof toDo)[number]) => string = () => '') => {
    const shown = cards.slice(0, GLANCE).map((c) => `#${c.number} ${c.title}${more(c)}`);
    return `${cards.length}개${cards.length ? ` — ${shown.join(', ')}${cards.length > GLANCE ? ` 외 ${cards.length - GLANCE}개` : ''}` : ''}`;
  };
  const late = toDo.filter((c) => c.dueDate && daysUntil(c.dueDate) < 0).toSorted((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const today = toDo.filter((c) => c.dueDate && daysUntil(c.dueDate) === 0);
  const nobody = toDo.filter((c) => c.assigneeId === null);
  return [
    '# 한눈에 보기 (아직 끝나지 않은 카드만, 아래 목록에서 센 것)',
    `- 마감이 지난 카드: ${names(late, (c) => ` (${-daysUntil(c.dueDate!)}일 지남)`)}`,
    `- 오늘 마감인 카드: ${names(today)}`,
    `- 담당자가 없는 카드: ${names(nobody)}`,
  ].join('\n');
}

/** A bounded index of open cards. Only use the cards already visible to the caller. */
export function deadlineIndex(cards: Pick<Card, 'number' | 'dueDate' | 'assigneeId'>[], who: (id: number | null) => string) {
  const groups = new Map<number | null, number[][]>();
  for (const c of cards) {
    const buckets = groups.get(c.assigneeId) ?? [[], [], []];
    const i = !c.dueDate ? 2 : daysUntil(c.dueDate) < 0 ? 0 : 1;
    buckets[i].push(c.number);
    groups.set(c.assigneeId, buckets);
  }
  const rows = Array.from(groups, ([id, buckets]) => buckets.map((nums, i) => {
    const label = ['마감 지남', '마감 안 지남', '마감일 없음'][i];
    const ids = nums.slice(0, GLANCE).map((n) => '#' + n).join(', ');
    const more = nums.length > GLANCE ? ' 외 ' + (nums.length - GLANCE) + '개' : '';
    return who(id) + ' / ' + label + ' : ' + (ids || '없음') + more;
  }).join('\n'));
  return linesThatFit(rows, 3000, () => '(나머지 담당자는 카드 목록 참고)').join('\n');
}
