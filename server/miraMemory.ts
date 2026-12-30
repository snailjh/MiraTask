// 미라의 기억: the world of what one has said with Mira (worlds.ts). Every question asked of her and every answer is
// kept, for the one who asked only, with the number of the world then (오메가) and the cards the answer named. What it
// said is what was said then; what is so is the world now. So a talk is told with the cards it named as they are now,
// and what changed since, as 오메가 has it; and a talk of a board or a card that one may no longer see is not told.
import { cut, flat, momentText, opening, SELF_RULE, talkLine, type Turn } from '../shared/aiText.ts';
import { daysFrom, localDay, periodOf } from '../shared/dates.ts';
import { formatDay } from '../shared/format.ts';
import { wordsOf } from './chat.ts';
import type { User } from '../shared/types.ts';
import { seenBoard, seenCards } from './access.ts';
import type { Ctx } from './ctx.ts';
import { worldNow } from './omega.ts';
import { changesSeen, toldOf } from './omegaRead.ts';
import { WORLDS, type WorldKey } from './worlds.ts';

const TALK = 800;
/** What is kept of an answer, and what of it Mira reads again. */
const KEPT = 4000;
const READ = 500;
/** The talks looked through, and those told. */
const LOOKED = 60;
const TOLD = 6;
/** The cards named in one answer that are kept, and the changes of each told. */
const NAMED = 10;
const CHANGES = 4;

export const MEMORY_SYSTEM = `당신은 묻는 사람이 전에 미라와 나눈 대화를 기억해 답하는 도우미입니다. 아래 '# 나와 나눈 이야기'만 근거로 답하세요.
- '미라의 답 (그때)'는 그때 한 말입니다. '그 카드의 지금'과 '그 뒤 바뀐 것'이 지금의 사실입니다. 둘이 다르면 지금의 사실로 답하고, 그때와 달라졌다고 말하세요.
- 기억에 없는 대화는 지어내지 마세요. 찾는 대화가 없으면 그런 대화는 기억에 없다고 말하세요.
- 카드는 '#12 제목'처럼 번호와 제목으로 쓰세요.
- 사람은 '박준호님'처럼 이름에 '님'을 붙이고, 묻는 사람에게는 이름 대신 직접 말하듯 쓰세요.
- 한국어 존댓말로 짧고 분명하게 답하세요. 여럿을 들 때는 줄마다 '- '로 시작하세요. 굵은 글씨, 표, 제목은 쓰지 마세요.
${SELF_RULE}`;

type Reader = Pick<Ctx, 'all' | 'get' | 'run'>;
export interface Talk { id: number; at: string; world: WorldKey; boardId: number | null; question: string; answer: string }
type TalkRow = { id: number; at: string; world: WorldKey; board_id: number | null; world_no: number; question: string; answer: string; cards: string };

/** The cards that an answer names, as '#12 제목', of those the one who asks sees: of the board in view first. */
function namedIn(x: Pick<Ctx, 'all'>, userId: number, answer: string, boardId: number | null): number[] {
  const said = [...answer.matchAll(/#(\d+)\s*([^\n#]{0,80})/g)].map((m) => ({ number: Number(m[1]), after: flat(m[2]) }));
  if (!said.length) return [];
  const cards = seenCards(userId);
  const found = new Set<number>();
  for (const s of said.slice(0, 3 * NAMED)) {
    const rows = x.all<{ id: number; title: string; board_id: number }>(
      `SELECT c.id, c.title, c.board_id FROM cards c JOIN boards b ON b.id = c.board_id WHERE c.number = ? AND b.manual IS NULL AND ${cards.sql}`, s.number, ...cards.args);
    // By its title after the number, of the board in view first; else, of the board in view, the card of that number.
    const titled = rows.filter((r) => s.after.startsWith(flat(r.title)));
    const pick = titled.find((r) => r.board_id === boardId) ?? titled[0] ?? rows.find((r) => r.board_id === boardId) ?? (rows.length === 1 ? rows[0] : undefined);
    if (pick) found.add(pick.id);
    if (found.size >= NAMED) break;
  }
  return [...found];
}

/** Keeps what was asked and answered, with the world it was asked in. */
export function keepTalk(x: Reader, me: User, talk: { world: WorldKey; boardId: number | null; question: string; answer: string; factsHash?: string }) {
  const answer = talk.answer.trim();
  if (!answer) return;
  const cards = namedIn(x, me.id, answer, talk.boardId);
  x.run('INSERT INTO mira_talks (user_id, at, world, board_id, world_no, question, answer, cards, facts_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    me.id, new Date().toISOString(), talk.world, talk.boardId, worldNow(x), cut(talk.question.trim(), 600), cut(answer, KEPT), JSON.stringify(cards), talk.factsHash ?? null);
}

/** A question as it is asked again: its words, as Mira is given them. */
const askedAs = (question: string) => flat(question);
/** The talks looked through for one of the same question. */
const SAME = 20;

/**
 * The answer given before to the same question of the same world, as one asks it again: of the same board in view,
 * and from facts whose hash is the same, the rights applied as they are now. The world as it was is the world as it
 * is, so what was said of it is said again; where anything Mira was told has changed, null, and she answers anew.
 */
export function sameAnswer(x: Pick<Ctx, 'all'>, userId: number, question: string, boardId: number | null, factsHash: string): { at: string; answer: string } | null {
  const asked = askedAs(question);
  return x.all<{ at: string; question: string; answer: string }>(
    'SELECT at, question, answer FROM mira_talks WHERE user_id = ? AND facts_hash = ? AND board_id IS ? ORDER BY id DESC LIMIT ?', userId, factsHash, boardId, SAME)
    .find((r) => askedAs(r.question) === asked) ?? null;
}

/** What one has said with Mira, the latest first, as they see it: all of it, which is theirs. */
export const talksOf = (x: Pick<Ctx, 'all'>, userId: number, limit = 200): Talk[] =>
  x.all<TalkRow>('SELECT * FROM mira_talks WHERE user_id = ? ORDER BY id DESC LIMIT ?', userId, limit)
    .map((r) => ({ id: r.id, at: r.at, world: r.world, boardId: r.board_id, question: r.question, answer: r.answer }));

/** Forgets one talk, or all of them. */
export function forget(x: Pick<Ctx, 'run'>, userId: number, id?: number) {
  if (id === undefined) x.run('DELETE FROM mira_talks WHERE user_id = ?', userId);
  else x.run('DELETE FROM mira_talks WHERE user_id = ? AND id = ?', userId, id);
}

/** A card as it is now, in a line, for one who sees it, with its board's name or without; null where it is no more. */
export function cardNow(x: Pick<Ctx, 'get'>, id: number, withBoard = true) {
  const c = x.get<{ number: number; title: string; board: string; column: string; is_done: number; assignee: string | null; due_date: string | null }>(
    `SELECT c.number, c.title, b.name AS board, k.name AS "column", k.is_done, u.name AS assignee, c.due_date FROM cards c
     JOIN boards b ON b.id = c.board_id JOIN columns k ON k.id = c.column_id LEFT JOIN users u ON u.id = c.assignee_id WHERE c.id = ?`, id);
  if (!c) return null;
  return `#${c.number} ${flat(c.title)}${withBoard ? ` (${c.board} 보드)` : ''} · ${c.is_done ? '완료' : `'${c.column}' 열`} · ${c.assignee ? `담당 ${c.assignee}` : '담당자 없음'}${c.due_date ? ` · 마감 ${formatDay(c.due_date)}` : ''}`;
}

/**
 * The talks with Mira that one may see now, those nearest to the question first, with how many words they share. Where
 * the question names a time, as 오늘 or 어제, only the talks of then, the latest first: the code knows when each was,
 * and a talk that says 오늘 is not of today for that.
 */
function talksNear(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string, size = TOLD) {
  const rows = x.all<TalkRow>('SELECT * FROM mira_talks WHERE user_id = ? ORDER BY id DESC LIMIT ?', me.id, LOOKED);
  const cards = seenCards(me.id);
  const sees = (id: number) => !!x.get(`SELECT 1 FROM cards c WHERE c.id = ? AND ${cards.sql}`, id, ...cards.args);
  const exists = (id: number) => !!x.get('SELECT 1 FROM cards WHERE id = ?', id);
  const seesBoard = (id: number) => !!x.get(`SELECT 1 FROM boards b WHERE b.id = ? AND ${seenBoard('b')}`, id, me.id);
  // Not of a board or a card that one may no longer see: what was said of it then is not said again.
  const kept = rows.filter((r) => (r.board_id === null || seesBoard(r.board_id)) && (JSON.parse(r.cards) as number[]).every((id) => !exists(id) || sees(id)));
  const period = periodOf(question);
  const then = period ? kept.filter((r) => { const day = localDay(new Date(r.at)); return day >= period.from && day <= period.to; }) : kept;
  // Those that share words with the question first, then the latest; not the words of the time, which it is of already.
  const words = wordsOf(question).filter((w) => !period || !period.said.includes(w));
  const shared = (r: TalkRow) => words.filter((w) => `${r.question} ${r.answer}`.includes(w)).length;
  const near = then.map((r, i) => ({ r, n: shared(r), i })).toSorted((a, b) => b.n - a.n || a.i - b.i).slice(0, size);
  return { kept: kept.length, near, period, then: then.length };
}

/**
 * What was said with Mira as it is first looked in for a question (worldSearch.ts), in a line: the talk nearest to it,
 * where one shares words with it. A hit where it shares two.
 */
export function memoryGlance(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string): { line: string; hit: boolean } {
  const { kept, near, period, then } = talksNear(x, me, question, 1);
  if (!kept) return { line: '남은 대화 없음', hit: false };
  const [best] = near;
  if (period) return best ? { line: `${period.said} 나눈 대화 ${then}개, 가장 최근 ${momentText(best.r.at)} 물음: ${cut(flat(best.r.question), 60)}`, hit: true } : { line: `${period.said} 나눈 대화 없음`, hit: false };
  return best.n
    ? { line: `${momentText(best.r.at)} 물음: ${cut(flat(best.r.question), 60)}`, hit: best.n >= 2 }
    : { line: `남은 대화 ${kept}개, 질문과 겹치는 낱말 없음`, hit: false };
}

/** The talks with Mira that the question may be about, as one may see them now, each with its cards as they are now. */
export function memoryFacts(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string): string {
  const { near, period, then } = talksNear(x, me, question);
  const told = near.map((t) => t.r).toSorted((a, b) => a.at.localeCompare(b.at));
  const now = new Date().toISOString();
  const parts = told.map((r) => {
    const named = (JSON.parse(r.cards) as number[]);
    const lines = [
      `## ${momentText(r.at)} (${daysFrom(localDay(new Date(r.at)))}) · ${WORLDS[r.world]?.name ?? r.world}에서 물음`,
      `물음: ${flat(r.question)}`,
      `미라의 답 (그때): ${cut(flat(r.answer), READ)}`,
    ];
    if (named.length) {
      lines.push('그 카드의 지금:');
      for (const id of named) {
        const line = cardNow(x, id);
        if (!line) { lines.push('- 지금은 없는 카드 (지워짐)'); continue; }
        lines.push(`- ${line}`);
        const since = changesSeen(x, me.id, r.at, now, [id]).map((e) => ({ e, said: toldOf(e) })).filter((c) => c.said).slice(0, CHANGES);
        for (const { e, said } of since.toReversed()) {
          const who = e.actor_id === null ? (e.by === 'ai' ? 'AI' : '서버') : x.get<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actor_id)?.name ?? '알 수 없는 사람';
          lines.push(`  그 뒤 바뀐 것: ${momentText(e.at)} ${who}님이 ${said!.doing}, ${said!.change}`);
        }
      }
    }
    return lines.join('\n');
  });
  return [
    '# 나와 나눈 이야기 (서버에 남은 기록)',
    period
      ? `묻는 사람이 ${period.said}, ${formatDay(period.from)}${period.to !== period.from ? `부터 ${formatDay(period.to)}까지` : ''}에 미라와 나눈 대화는 ${then}개입니다. ${then > told.length ? `그 가운데 질문과 가까운 ${told.length}개를` : '모두'} 오래된 것부터 적었습니다.`
      : `묻는 사람이 미라와 나눈 대화 가운데 이 질문과 가까운 것 ${told.length}개입니다. 오래된 것부터 적었습니다.`,
    ...(parts.length ? parts : ['- 남은 대화가 없습니다.']),
    '## 알 수 없는 것',
    '- 기억을 끈 동안의 대화와 지운 대화',
    '- 지금 볼 수 없는 보드나 카드에 관한 대화',
  ].join('\n');
}

/** What the AI is told to answer a question about what was said with Mira from. */
export function memoryPrompt(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string, turns: Turn[]) {
  const talk = turns.map(talkLine).join('\n').slice(-TALK);
  const prompt = [
    opening(me.name, '묻는 사람'),
    memoryFacts(x, me, question),
    talk && `# 지금까지의 대화\n${talk}`,
    `# 질문\n${flat(question).slice(0, 600)}`,
  ].filter(Boolean).join('\n\n');
  return { system: MEMORY_SYSTEM, prompt };
}
