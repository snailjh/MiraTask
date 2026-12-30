// Looking in every world before one is chosen (worlds.ts). A question is not given to the world that its words seem to
// be of: each world in view is looked in first, by the code and without the AI, for what it has of the question now,
// and says it in a line, as one looks at a room before saying what is in it. The AI then reads the question over what
// was found and chooses the world that answers it, and those whose facts the answer needs besides, as a question asks
// of two things at once: who has a card, and how to give it to another. What those others hold is told in the answer
// too, briefly, each with the rights of the one who asks applied first.
import { flat, momentText } from '../shared/aiText.ts';
import type { User } from '../shared/types.ts';
import { seenCards } from './access.ts';
import { activityFacts, activityGlance } from './activityWorld.ts';
import { wordsOf } from './chat.ts';
import type { Ctx } from './ctx.ts';
import { cardNow, memoryFacts, memoryGlance } from './miraMemory.ts';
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
  ['memory', /(?:어제|아까|전에|지난번에?|방금) ?(?:내가 )?(?:물어|물었|알려 ?준|말한)|물어본|물어봤던/],
  ['activity', /누가[^?]*(?:옮겼|바꿨|지웠|만들었)|(?:옮긴|바꾼|지운|만든) 사람|최근에 한|요즘 한/],
];
/** A word without the particle after it, as a title has it: 닫기는 is 닫기 there. */
const PARTICLE = /(?:에서|으로|은|는|이|가|을|를|도|만|의|에|로|과|와)$/;
const bare = (w: string) => (w.length > 2 ? w.replace(PARTICLE, '') : w);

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
  const cards = x.all<{ id: number; number: number; title: string; assignee: string | null }>(
    `SELECT c.id, c.number, c.title, u.name AS assignee FROM cards c LEFT JOIN users u ON u.id = c.assignee_id WHERE c.board_id = ? AND ${seen.sql}`, boardId, ...seen.args);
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
  return { count: cards.length, found: [...score].toSorted((a, b) => b[1] - a[1]).slice(0, CARDS).map(([id]) => id), byWords: best >= 1, named: named.size > 0 };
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
  const glanced = { team: teamGlance, activity: activityGlance, memory: memoryGlance } as const;
  for (const w of ['team', 'activity', 'memory'] as const) {
    if (!worlds.includes(w)) continue;
    const { line, hit } = glanced[w](x, me, question);
    lines[w] = line;
    if (hit) hits.push(w);
  }
  const brief = (world: WorldKey): string | null => {
    if (world === 'team') return within(teamFacts(x, me));
    if (world === 'activity') return within(activityFacts(x, me, question));
    if (world === 'memory') return within(memoryFacts(x, me, question));
    if (world === 'board' && board) {
      // The cards it names, as they are now, with the latest of what was done to them, as 오메가 has it.
      const name = (id: number | null, by: string) => (id === null ? (by === 'ai' ? 'AI' : '서버') : x.get<{ name: string }>('SELECT name FROM users WHERE id = ?', id)?.name ?? '알 수 없는 사람');
      const told = board.found.flatMap((id) => {
        const line = cardNow(x, id);
        if (!line) return [];
        const records = changesSeen(x, me.id, '0000', '9999', [id]).map((e) => ({ e, said: toldOf(e) })).filter((r) => r.said).slice(-RECORDS);
        return [`- ${line}`, ...records.map(({ e, said }) => `  기록 ${momentText(e.at)}: ${name(e.actor_id, e.by)}님이 ${said!.doing}, ${said!.change}`)];
      });
      return within(['# 이 보드의 카드 (서버가 확인한 사실)', ...(told.length ? told : ['- 질문에 맞는 카드를 찾지 못했습니다.'])].join('\n'));
    }
    return null;
  };
  const cues = CUES.filter(([w, cue]) => worlds.includes(w) && cue.test(question)).map(([w]) => w);
  if (board?.named) cues.push('board');
  return { lines, cues, hits, brief };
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
export const ALSO_RULE = `- '# 함께 찾은 것'도 서버가 확인한 사실입니다. 질문이 그 세계의 일도 물으면 그것으로 함께 답하고, 묻지 않은 것은 쓰지 마세요.`;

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
