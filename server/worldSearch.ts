// Looking in every world before one is chosen (worlds.ts). A question is not given to the world that its words seem to
// be of: each world in view is looked in first, by the code and without the AI, for what it has of the question now,
// and says it in a line, as one looks at a room before saying what is in it. The AI then reads the question over what
// was found and chooses the world that answers it, and those whose facts the answer needs besides, as a question asks
// of two things at once: who has a card, and how to give it to another. What those others hold is told in the answer
// too, briefly, each with the rights of the one who asks applied first.
import { flat, momentText } from '../shared/aiText.ts';
import { localDay } from '../shared/dates.ts';
import { formatDay } from '../shared/format.ts';
import type { User } from '../shared/types.ts';
import { seenCards } from './access.ts';
import { activityFacts, activityGlance } from './activityWorld.ts';
import { wordsOf } from './chat.ts';
import type { Ctx } from './ctx.ts';
import { cardNow, memoryFacts, memoryGlance } from './miraMemory.ts';
import { calendarFacts, calendarGlance } from './calendarWorld.ts';
import { changesSeen, toldOf } from './omegaRead.ts';
import { teamFacts, teamGlance } from './teamWorld.ts';
import { WORLDS, type WorldKey } from './worlds.ts';

/** The most of a world's facts told besides those of the world that answers; and of a board, the cards. */
export const BRIEF = 1500;
const CARDS = 4;
const RECORDS = 2;

type X = Pick<Ctx, 'all' | 'get' | 'online' | 'meaning'>;

/** What each world has of a question, in a line; and what one has besides, as told where another world answers. */
export interface Looked {
  lines: Partial<Record<WorldKey, string>>;
  /** The worlds that the question names by what it says, as code reads it. */
  cues: WorldKey[];
  /** The worlds where something the question names was found: a card by its title, a person, a talk; only of these is the AI's reading taken to need one besides. */
  hits: WorldKey[];
  brief(world: WorldKey): string | null;
}

/**
 * The worlds a question names by its words, whatever the AI reads it as: how something is done is the manual's, who
 * has Mira Task open the team's, what was asked before the memory's, who moved or changed a card the record's.
 */
const CUES: [WorldKey, RegExp][] = [
  ['use', /어떻게 (?:하|해|켜|끄|바꾸|바꿔|만들|쓰|보|찾|붙|지우|옮기|정하)|하려면|바꾸려면|방법/],
  ['team', /접속|들어와 있|온라인|열어 두/],
  ['memory', /물어(?:봤|본)|물었|알려 ?(?:준|줬)|말해 ?(?:준|줬)|지난번|아까 말|(?:내가|제가)[^?]*(?:말 ?했|얘기 ?했|이야기 ?했)|뭐라고 (?:했|답)|나눈 (?:대화|이야기)/],
  ['activity', /누가[^?]*(?:옮겼|바꿨|지웠|만들었)|(?:옮긴|바꾼|지운|만든) 사람|최근에 한|요즘 한/],
  // Not a card named 회의록: a meeting asked of as one there is.
  ['calendar', /일정|캘린더|달력|스케줄|약속|휴일|쉬는 날|(?:회의|미팅)(?:가|이)? ?(?:있|언제|몇 시)/],
];
/** How something is done, which the manual says: '일정 추가는 어떻게 해?' is not of what is in one's calendar. */
const HOW = /어떻게|하려면|려면|싶어|방법/;
/** A word without the particle after it, as a title has it: 닫기는 is 닫기 there. */
const PARTICLE = /(?:에서|으로|은|는|이|가|을|를|도|만|의|에|로|과|와)$/;
const bare = (w: string) => (w.length > 2 ? w.replace(PARTICLE, '') : w);
/**
 * That a question asks what is on the board now, by the state of its cards, and asks it rather than how to find it:
 * '마감 지난 카드 있어?', not '마감 지난 카드는 어떻게 찾아?'.
 */
const BOARD_STATE = /(?:마감|기한)이? ?지난|늦어진|담당자가? ?없|급한|우선순위가? ?높|진행 ?중|완료된|끝난 (?:일|카드)/;
/** Which states it asks of; when none of these, all of them. */
const LATE = /(?:마감|기한)이? ?지난|늦어진/;
const NOBODY = /담당자가? ?없/;
const URGENT = /급한|우선순위가? ?높/;
const ASKS_WHAT = /있어|있나|있는지|있으면|있다면|뭐야|뭐지|무엇|몇 ?개|누가|누구|알려|정리/;
/** The most cards of each state told. */
const STATE = 5;

/** Text cut at a line, within a size, saying that there was more. */
export function within(text: string, size = BRIEF): string {
  if (text.length <= size) return text;
  let out = '';
  for (const line of text.split('\n')) {
    if (out.length + line.length + 1 > size - 12) break;
    out += `${out ? '\n' : ''}${line}`;
  }
  return `${out}\n(…더 있음)`;
}

/** The cards of the board in view that the question names, by number, words, the person who has them or meaning. */
async function cardsOf(x: X, me: User, question: string, boardId: number) {
  const seen = seenCards(me.id);
  const cards = x.all<{ id: number; number: number; title: string; assignee: string | null; due_date: string | null; priority: string; is_done: number }>(
    `SELECT c.id, c.number, c.title, u.name AS assignee, c.due_date, c.priority, k.is_done FROM cards c JOIN columns k ON k.id = c.column_id
     LEFT JOIN users u ON u.id = c.assignee_id WHERE c.board_id = ? AND ${seen.sql}`, boardId, ...seen.args);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const words = wordsOf(question).map(bare);
  const numbers = [...question.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  const q = question.replace(/\s+/g, '');
  const score = new Map<number, number>();
  // Named: by its number, or by at least half of the words of its title.
  const named = new Set<number>();
  for (const c of cards) {
    const title = c.title.toLowerCase();
    const met = words.filter((w) => title.includes(w)).length;
    const own = title.split(/\s+/).filter((w) => w.length >= 2);
    if (numbers.includes(c.number) || (own.length && own.filter((t) => words.some((w) => t.includes(w))).length * 2 >= own.length)) named.add(c.id);
    const n = (numbers.includes(c.number) ? 100 : 0) + 2 * met + (c.assignee && q.includes(c.assignee.replace(/\s+/g, '')) ? 1 : 0);
    if (n) score.set(c.id, n);
  }
  // By meaning only where the words met none: else the nearest by meaning are of other things as often.
  if (!score.size) {
    const similar = (await x.meaning.find(question, (id) => byId.has(id), 2).catch(() => null)) ?? [];
    similar.forEach((s, i) => score.set(s.cardId, 0.5 - i / 10));
  }
  const best = Math.max(0, ...score.values());
  // The board as it is now, of its cards not done, where the question asks of that.
  const today = localDay();
  const open = cards.filter((c) => !c.is_done);
  const line = (c: (typeof cards)[number]) => `#${c.number} ${flat(c.title)} (${c.assignee ? `담당 ${c.assignee}` : '담당자 없음'}${c.due_date ? `, 마감 ${formatDay(c.due_date)}` : ''})`;
  const part = (heading: string, of: typeof cards) => [`## ${heading} (${of.length}개)`, ...(of.length ? of.slice(0, STATE).map((c) => `- ${line(c)}`) : ['- 없음'])];
  // Only the states it asks of, as a small model told of others writes of them too.
  const asked = [LATE, NOBODY, URGENT].map((r) => r.test(question));
  const all = !asked.some(Boolean);
  const state = BOARD_STATE.test(question) && ASKS_WHAT.test(question) ? [
    `카드 ${cards.length}개 가운데 완료 ${cards.length - open.length}개, 남은 것 ${open.length}개. 오늘은 ${formatDay(today)}입니다.`,
    ...(all || asked[0] ? part('마감이 지난 카드', open.filter((c) => c.due_date && c.due_date < today)) : []),
    ...(all || asked[1] ? part('담당자가 없는 카드', open.filter((c) => !c.assignee)) : []),
    ...(all || asked[2] ? part('우선순위가 긴급이나 높음인 카드', open.filter((c) => c.priority === 'urgent' || c.priority === 'high')) : []),
  ] : null;
  return { state, count: cards.length, found: [...score].toSorted((a, b) => b[1] - a[1]).slice(0, CARDS).map(([id]) => id), byWords: best >= 1, named: named.size > 0 };
}

/**
 * Every world in view looked in for a question, by the code: what each has of it, in a line. Not the manual, whose
 * pages the AI's reading of the question finds from its contents (help.ts).
 */
export async function lookInWorlds(x: X, me: User, question: string, worlds: WorldKey[], boardId?: number): Promise<Looked> {
  const lines: Partial<Record<WorldKey, string>> = {};
  const board = worlds.includes('board') && boardId !== undefined ? await cardsOf(x, me, question, boardId) : null;
  if (board) {
    const found = board.found.slice(0, 2).map((id) => cardNow(x, id, false)).filter(Boolean);
    lines.board = found.length && board.byWords ? found.join(' / ') : `카드 ${board.count}개, 질문의 낱말과 맞는 카드 없음${found.length ? ` (뜻이 가까운 것: ${found[0]})` : ''}`;
  }
  const hits: WorldKey[] = board?.named ? ['board'] : [];
  const glanced = { team: teamGlance, activity: activityGlance, memory: memoryGlance, calendar: calendarGlance } as const;
  for (const w of ['team', 'activity', 'memory', 'calendar'] as const) {
    if (!worlds.includes(w)) continue;
    const { line, hit } = glanced[w](x, me, question);
    lines[w] = line;
    if (hit) hits.push(w);
  }
  // Who does the cards the question names, and whether they have Mira Task open now, joined here: told the card in one
  // place and the team in another, a small model names someone else as online. Only where it asks who does them: of
  // '완료로 옮긴 사람', the one who does it is answered instead.
  const holders = () => {
    if (!board?.named || !/맡|담당/.test(question)) return null;
    const on = x.online();
    on.add(me.id);
    const lines = board.found.slice(0, 2).flatMap((id) => {
      const c = x.get<{ number: number; title: string; assignee_id: number | null; name: string | null }>(
        'SELECT c.number, c.title, c.assignee_id, u.name FROM cards c LEFT JOIN users u ON u.id = c.assignee_id WHERE c.id = ?', id);
      if (!c) return [];
      const who = c.assignee_id === null || !c.name ? '담당자 없음' : `담당 ${c.name}님${c.assignee_id === me.id ? '(묻는 사람)' : ''}, 지금 ${on.has(c.assignee_id) ? '접속해 있음' : '접속해 있지 않음'}`;
      return [`- #${c.number} ${flat(c.title)}: ${who}`];
    });
    return lines.length ? ['## 질문에 나온 카드의 담당자와 지금 접속해 있는지 (서버가 확인함)', ...lines].join('\n') : null;
  };
  const brief = (world: WorldKey): string | null => {
    if (world === 'team') {
      // Under its heading, which is put by that of what was found besides.
      const [head, ...rest] = teamFacts(x, me).split('\n');
      return within([head, holders(), ...rest].filter(Boolean).join('\n'));
    }
    if (world === 'activity') return within(activityFacts(x, me, question));
    if (world === 'memory') return within(memoryFacts(x, me, question));
    if (world === 'calendar') return within(calendarFacts(x, me, question));
    if (world === 'board' && board) {
      // The cards it names, as they are now, with the latest of what was done to them, as 오메가 has it.
      const name = (id: number | null, by: string) => (id === null ? (by === 'ai' ? 'AI' : '서버') : x.get<{ name: string }>('SELECT name FROM users WHERE id = ?', id)?.name ?? '알 수 없는 사람');
      const told = board.found.flatMap((id) => {
        const line = cardNow(x, id);
        if (!line) return [];
        const records = changesSeen(x, me.id, '0000', '9999', [id]).map((e) => ({ e, said: toldOf(e) })).filter((r) => r.said).slice(-RECORDS);
        return [`- ${line}`, ...records.map(({ e, said }) => `  기록 ${momentText(e.at)}: ${name(e.actor_id, e.by)}님이 ${said!.doing}, ${said!.change}`)];
      });
      // Asked of the state of the board and naming no card, the cards its words meet besides are not what it asks.
      if (board.state && !board.named) return within(['# 이 보드의 카드 (서버가 확인한 사실)', ...board.state].join('\n'));
      const online = cues.includes('team') ? holders() : null;
      return within(['# 이 보드의 카드 (서버가 확인한 사실)', ...(online ? [online] : []), ...(board.state ?? []), ...(told.length ? [board.state ? '## 질문의 낱말과 맞는 카드' : '', ...told].filter(Boolean) : board.state ? [] : ['- 질문에 맞는 카드를 찾지 못했습니다.'])].join('\n'));
    }
    return null;
  };
  const cues = CUES.filter(([w, cue]) => worlds.includes(w) && cue.test(question) && (w !== 'calendar' || !HOW.test(question))).map(([w]) => w);
  if (board?.named || board?.state) cues.push('board');
  // What was said with Mira only where the question asks of it: a talk that only shares words with it moves the
  // reading, and changes with every answer.
  // Nor one's calendar, which has something on most days, whatever is asked.
  return { lines, cues, hits: hits.filter((w) => !['memory', 'calendar'].includes(w) || cues.includes(w)), brief };
}

/**
 * What the worlds were found to have of what the question names, as the AI reads it over them: only where something
 * was, as lines of nothing found, and of how many there are, shown to a small model, move its reading of the rest.
 */
export function lookedText(looked: Pick<Looked, 'lines' | 'hits'> | null, worlds: WorldKey[]): string {
  if (!looked) return '';
  return worlds.filter((w) => looked.hits.includes(w) && looked.lines[w]).map((w) => `- ${WORLDS[w].name}: ${flat(looked.lines[w]!).slice(0, 160)}`).join('\n');
}

/** How the AI is told to use what another world holds, beside the facts of the world it answers from. */
export const ALSO_RULE = `- '# 함께 찾은 것'도 서버가 확인한 사실이니, 위에서 말한 근거와 함께 씁니다. 질문이 그 세계의 일도 물으면 첫 줄에 그것부터 답하고(예: '마감이 지난 카드는 #5 보고서 제출입니다.'), 다음 줄부터 본래의 답을 쓰세요. 질문이 묻지 않은 것은 쓰지 마세요.`;

/**
 * A world's prompt with what other worlds hold put in before the question: each in its own part, named by its world.
 * The system is told that those are facts too.
 */
export function withAlso(made: { system: string; prompt: string }, briefs: { world: WorldKey; text: string }[]) {
  if (!briefs.length) return made;
  const part = briefs.map((b) => `# 함께 찾은 것: ${WORLDS[b.world].name}\n${b.text.replace(/^# [^\n]*\n/, '')}`).join('\n\n');
  const at = made.prompt.lastIndexOf('# 질문\n');
  const prompt = at < 0 ? `${made.prompt}\n\n${part}` : `${made.prompt.slice(0, at)}${part}\n\n${made.prompt.slice(at)}`;
  return { system: `${made.system}\n${ALSO_RULE}`, prompt };
}
