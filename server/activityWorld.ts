// The world of what was done lately (worlds.ts): across the boards that the one who asks sees, who made a card or a
// page, wrote a comment, rewrote a body or deleted a card, and when, and which cards were done; and from 오메가
// (omega.ts), who moved a card or changed its title, due date, person, priority or labels, or who is in a board. The days
// are the server's, from the question (periodOf) or the last week; what Mira Task does not keep, such as who changed
// what before 오메가 began, is said too, so that the AI says it does not know rather than making it up.
import { cut, flat, momentText, opening, SELF_RULE, talkLine, type Turn } from '../shared/aiText.ts';
import { daysFrom, localDay, periodOf, type Period } from '../shared/dates.ts';
import { formatDay } from '../shared/format.ts';
import type { User } from '../shared/types.ts';
import { seenBoard, seenCards } from './access.ts';
import type { Ctx } from './ctx.ts';
import { wordsOf } from './chat.ts';
import { worldSince } from './omega.ts';
import { changesSeen, type Seen, toldOf } from './omegaRead.ts';

const TALK = 800;
/** The days of 최근, when a question names none; and how far back, when there was nothing in them. */
const LATELY = 7;
const WIDER = 30;
/** At most this many of the things done are written, the latest ones; their counts are always all. */
const EVENTS = 60;
const COMMENTED = 10;
const CHANGED = 15;
const SAYS = 80;

export const ACTIVITY_SYSTEM = `당신은 Mira Task에서 최근에 일어난 일에 대한 질문에 답하는 도우미입니다. 아래 '# 활동'에 주어진 기록만 근거로 답하세요.
- 기간은 서버가 미리 계산했습니다. 날짜를 다시 계산하지 말고, 기록에 없는 일은 더하지 마세요. 기록이 '없음'이면 그 기간에 그런 일이 없었다고 답하세요.
- 누가 카드를 옮기거나 바꿨는지는 기록에 적힌 그대로 답하세요. '완료됨 (옮긴 사람 기록 없음)'처럼 사람이 없으면 모른다고 말하고, 담당자가 옮겼다고 짐작하지 마세요.
- '# 활동'의 '알 수 없는 것'에 있는 것을 물으면 Mira Task가 그것은 기록하지 않는다고 말하세요.
- Mira Task에는 좋아요 같은 반응이 없습니다. 반응을 물으면 댓글로 답하세요.
- 카드는 '#12 제목'처럼 번호와 제목으로, 다른 보드의 카드는 보드 이름도 함께 쓰세요.
- 사람은 '박준호님'처럼 이름에 '님'을 붙이고, 묻는 사람에게는 이름 대신 직접 말하듯 쓰세요.
- 한국어 존댓말로 짧고 분명하게 답하세요. 여럿을 들 때는 줄마다 '- '로 시작하세요. 굵은 글씨, 표, 제목은 쓰지 마세요.
${SELF_RULE}`;

interface Done {
  /** A moment, or a day where only the day is kept. */
  at: string;
  who: number | null;
  /** What was done, as said after who: 카드를 만듦, 완료로 옮김. */
  doing: string;
  card: number | null;
  /** #12 제목 (보드 이름 보드) */
  name: string;
  /** Who has the card, for whose cards were touched. */
  assignee: number | null;
  says?: string;
  /** What it was and what it became. */
  change?: string;
  /** Whom it was about: who was let into a board, or out. */
  subject?: number | null;
}
type Row = { id: number; number: number; title: string; board: string; kind: string; assignee_id: number | null; parent_id: number | null };

/** The bounds of a span of days as moments, as the server keeps them: its first midnight here up to the one after its last day. */
const bounds = (p: Period) => {
  const after = new Date(`${p.to}T00:00:00`);
  after.setDate(after.getDate() + 1);
  return [new Date(`${p.from}T00:00:00`).toISOString(), after.toISOString()] as const;
};
const dayText = (p: Period) => (p.from === p.to ? formatDay(p.from) : `${formatDay(p.from)}부터 ${formatDay(p.to)}까지`);
const lately = (days: number, today = localDay()): Period => {
  const from = new Date(`${today}T00:00:00`);
  from.setDate(from.getDate() - days + 1);
  return { said: `최근 ${days}일`, from: localDay(from), to: today };
};
/** That the question is about the one who asks: 내가, 제가, 나의, 내 카드. Not 내일 nor 제일. */
const MINE = /내가|제가|나의|저의|내(?:카드|담당|꺼|거|것)|제(?:카드|담당)|나한테|저한테/;

/** A change that 오메가 wrote down, as a line of what was done; null for what is told otherwise, or not at all. */
function changeOf(e: Seen): Done | null {
  const said = toldOf(e);
  if (!said) return null;
  const name = e.card_id === null ? `${e.board} 보드` : `#${e.card_number} ${flat(e.card_title ?? '')} (${e.board} 보드)`;
  return { at: e.at, who: e.actor_id, card: e.card_id, name, assignee: e.card_assignee, ...said };
}

/** What was done in the days, of all that the one who asks sees. */
function doneIn(x: Pick<Ctx, 'all'>, me: User, p: Period): Done[] {
  const [from, to] = bounds(p);
  const cards = seenCards(me.id);
  const where = `b.manual IS NULL AND b.closed_at IS NULL AND ${cards.sql}`;
  const card = `c.id, c.number, c.title, b.name AS board, b.kind, c.assignee_id, c.parent_id`;
  const from_ = 'FROM cards c JOIN boards b ON b.id = c.board_id';
  const nameOf = (r: Pick<Row, 'number' | 'title' | 'board'>) => `#${r.number} ${flat(r.title)} (${r.board} 보드)`;
  const of = (r: Row) => ({ card: r.id, name: nameOf(r), assignee: r.assignee_id });
  const made = x.all<Row & { at: string; who: number }>(
    `SELECT ${card}, c.created_at AS at, c.created_by AS who ${from_} WHERE c.created_at >= ? AND c.created_at < ? AND ${where}`, from, to, ...cards.args);
  const comments = x.all<Row & { at: string; who: number; body: string }>(
    `SELECT ${card}, m.created_at AS at, m.user_id AS who, m.body ${from_} JOIN comments m ON m.card_id = c.id WHERE m.created_at >= ? AND m.created_at < ? AND ${where}`, from, to, ...cards.args);
  // A body rewritten: once a day for one who wrote in it, and not the body that a card was made with.
  const rewritten = x.all<Row & { at: string; who: number }>(
    `SELECT ${card}, MAX(v.saved_at) AS at, v.user_id AS who ${from_} JOIN card_versions v ON v.card_id = c.id
     WHERE v.user_id IS NOT NULL AND v.saved_at >= ? AND v.saved_at < ? AND NOT (v.user_id = c.created_by AND v.saved_at < strftime('%Y-%m-%dT%H:%M:%fZ', c.created_at, '+2 minutes')) AND ${where}
     GROUP BY c.id, v.user_id, date(v.saved_at, 'localtime')`, from, to, ...cards.args);
  // Done on the day it was moved there; one made in 완료 has no such day, and was done when it was made.
  const finished = x.all<Row & { at: string }>(
    `SELECT * FROM (SELECT ${card}, COALESCE(c.done_date, date(c.created_at, 'localtime')) AS at ${from_} JOIN columns col ON col.id = c.column_id WHERE col.is_done = 1 AND ${where})
     WHERE at >= ? AND at <= ?`, ...cards.args, p.from, p.to);
  const deleted = x.all<{ number: number; title: string; board: string; at: string; who: number | null }>(
    `SELECT t.number, t.title, b.name AS board, t.deleted_at AS at, t.deleted_by AS who FROM card_trash t JOIN boards b ON b.id = t.board_id
     WHERE t.deleted_at >= ? AND t.deleted_at < ? AND b.manual IS NULL AND b.closed_at IS NULL AND ${seenBoard('b')}`, from, to, me.id);
  // Who moved, changed or labelled what, as 오메가 has it; a card moved to 완료 is told so by whom, not as done without.
  const changes = changesSeen(x, me.id, from, to).map(changeOf).filter((d): d is Done => d !== null);
  const movedDone = new Set(changes.filter((d) => d.doing === '완료로 옮김').map((d) => d.card));
  return [
    ...changes,
    ...made.map((r): Done => ({ at: r.at, who: r.who, doing: r.kind === 'docs' ? '페이지를 만듦' : r.parent_id ? '하위 작업을 만듦' : '카드를 만듦', ...of(r) })),
    ...comments.map((r): Done => ({ at: r.at, who: r.who, doing: '댓글', says: cut(flat(r.body), SAYS), ...of(r) })),
    ...rewritten.map((r): Done => ({ at: r.at, who: r.who, doing: '본문을 고침', ...of(r) })),
    ...finished.filter((r) => !movedDone.has(r.id)).map((r): Done => ({ at: r.at, who: null, doing: '완료됨', ...of(r) })),
    ...deleted.map((r): Done => ({ at: r.at, who: r.who, doing: '카드를 지움', card: null, name: nameOf(r), assignee: null })),
  ].toSorted((a, b) => b.at.localeCompare(a.at));
}

/** The record of what was done lately, as the one who asks may see it: of the days that the question names, or the last week. */
export function activityFacts(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string): string {
  const named = periodOf(question);
  let period = named ?? lately(LATELY);
  let done = doneIn(x, me, period);
  let widened = false;
  if (!named && !done.length) {
    period = lately(WIDER);
    done = doneIn(x, me, period);
    widened = true;
  }
  const users = x.all<{ id: number; name: string; is_agent: number }>('SELECT id, name, is_agent FROM users');
  const known = new Map(users.map((u) => [u.id, u]));
  const who = (id: number | null) => {
    const u = id === null ? undefined : known.get(id);
    if (!u) return '알 수 없는 사람';
    return u.is_agent ? `${u.name}(AI 에이전트)` : u.id === me.id ? `${u.name}님(묻는 사람)` : `${u.name}님`;
  };
  const q = question.replace(/\s+/g, '');
  const people = users.filter((u) => !u.is_agent && u.name.trim() && q.includes(u.name.replace(/\s+/g, '')));
  const whose = people.length === 1 ? people[0].id : MINE.test(q) ? me.id : null;
  const when = (d: Done) => (d.at.length <= 10 ? `${formatDay(d.at)}, ${daysFrom(d.at)}` : `${momentText(d.at)}, ${daysFrom(localDay(new Date(d.at)))}`);
  const line = (d: Done) => `- ${when(d)} · ${d.doing === '완료됨' ? '완료됨 (옮긴 사람 기록 없음)' : `${who(d.who)} ${d.doing}`} · ${d.name}`
    + `${d.change ? ` · ${d.subject !== undefined ? `${who(d.subject ?? null)} ` : ''}${d.change}` : ''}${d.says ? ` · "${d.says}"` : ''}`;
  const list = (heading: string, items: Done[]) => [
    `## ${heading} (${items.length}개${items.length > EVENTS ? `, 최근 ${EVENTS}개만 적음` : ''})`,
    ...(items.length ? items.slice(0, EVENTS).map(line) : ['- 없음']),
  ];

  const lines = [
    '# 활동 (서버가 확인한 기록)',
    `기간: ${named ? `질문의 '${period.said}'` : period.said}, ${dayText(period)} (미리 계산함). 오늘은 ${formatDay(localDay())}입니다.`,
    ...(widened ? [`최근 ${LATELY}일에는 기록이 없어 최근 ${WIDER}일을 보았습니다.`] : []),
    '묻는 사람이 볼 수 있는 모든 보드의 기록입니다.',
  ];
  if (whose !== null) {
    const name = who(whose);
    lines.push(...list(`${name}이 한 일`, done.filter((d) => d.who === whose)));
    lines.push(...list(`${name}이 맡은 카드에 다른 사람이 한 일과 완료`, done.filter((d) => d.assignee === whose && d.who !== whose)));
  } else {
    lines.push(...list('일어난 일 (최근 것부터)', done));
    const by = new Map<string, Map<string, number>>();
    for (const d of done.filter((d) => d.who !== null)) {
      const counts = by.get(who(d.who)) ?? new Map<string, number>();
      counts.set(d.doing, (counts.get(d.doing) ?? 0) + 1);
      by.set(who(d.who), counts);
    }
    lines.push(`## 사람별 (${by.size}명)`, ...(by.size ? [...by].map(([name, counts]) => `- ${name}: ${[...counts].map(([doing, n]) => `${doing} ${n}`).join(', ')}`) : ['- 없음']));
  }
  // The cards that people answered on, those with the most comments first.
  const talked = new Map<number, Done[]>();
  for (const d of done.filter((d) => d.doing === '댓글' && d.card !== null)) talked.set(d.card!, [...(talked.get(d.card!) ?? []), d]);
  const ranked = [...talked.values()].toSorted((a, b) => b.length - a.length || b[0].at.localeCompare(a[0].at));
  lines.push(`## 댓글이 달린 카드 (${ranked.length}개, 댓글 많은 순)`, ...(ranked.length
    ? ranked.slice(0, COMMENTED).map((ds) => `- ${ds[0].name} · 댓글 ${ds.length}개 · ${[...new Set(ds.map((d) => who(d.who)))].join(', ')} · 마지막 ${when(ds[0])}`)
    : ['- 없음']));
  // Changed besides: moved, renamed, given a date or a person, by whom and how not kept.
  const [from, to] = bounds(period);
  const cards = seenCards(me.id);
  const told = new Set(done.map((d) => d.card));
  const changed = x.all<Row & { at: string }>(
    `SELECT c.id, c.number, c.title, b.name AS board, c.updated_at AS at FROM cards c JOIN boards b ON b.id = c.board_id
     WHERE c.updated_at >= ? AND c.updated_at < ? AND b.manual IS NULL AND b.closed_at IS NULL AND ${cards.sql} ORDER BY c.updated_at DESC`, from, to, ...cards.args)
    .filter((r) => !told.has(r.id));
  if (changed.length) {
    lines.push(`## 그 밖에 바뀐 카드 (${changed.length}개, 무엇을 누가 바꿨는지는 기록 없음)`,
      ...changed.slice(0, CHANGED).map((r) => `- ${momentText(r.at)} · #${r.number} ${flat(r.title)} (${r.board} 보드)`));
  }
  const since = worldSince(x);
  lines.push(
    '## 알 수 없는 것',
    `- ${since ? `${momentText(since)} 전에 ` : ''}누가 카드를 다른 열로 옮기거나 제목, 마감, 담당자, 우선순위, 라벨을 바꿨는지: Mira Task가 ${since ? '그때부터' : '아직'} 기록합니다`,
    '- 누가 무엇을 읽거나 열어 보았는지',
    '- 묻는 사람이 볼 수 없는 보드에서 일어난 일',
  );
  return lines.join('\n');
}

/**
 * What was done lately as it is first looked in for a question (worldSearch.ts), in a line: how much in the days, what
 * the person the question names did, and the latest of what was done to a card it names. A hit where it has either.
 */
export function activityGlance(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string): { line: string; hit: boolean } {
  const period = periodOf(question) ?? lately(LATELY);
  const done = doneIn(x, me, period).toSorted((a, b) => b.at.localeCompare(a.at));
  const users = x.all<{ id: number; name: string }>('SELECT id, name FROM users WHERE is_agent = 0');
  const name = (id: number | null) => users.find((u) => u.id === id)?.name ?? '알 수 없는 사람';
  const q = question.replace(/\s+/g, '');
  const person = users.find((u) => u.name.trim() && q.includes(u.name.replace(/\s+/g, '')));
  const words = wordsOf(question);
  const ofCard = done.find((d) => d.card !== null && words.some((w) => d.name.toLowerCase().includes(w)));
  const line = [
    `${period.said} 기록 ${done.length}건`,
    person && `${person.name}님이 한 일 ${done.filter((d) => d.who === person.id).length}건`,
    ofCard && `${ofCard.name}: ${ofCard.who === null ? '' : `${name(ofCard.who)}님이 `}${ofCard.doing}${ofCard.change ? `, ${ofCard.change}` : ''}`,
  ].filter(Boolean).join(', ');
  return { line, hit: !!ofCard || (!!person && done.some((d) => d.who === person.id)) };
}

/** What the AI is told to answer a question about what was done lately from. */
export function activityPrompt(x: Pick<Ctx, 'all' | 'get'>, me: User, question: string, turns: Turn[]) {
  const talk = turns.map(talkLine).join('\n').slice(-TALK);
  const prompt = [
    opening(me.name, '묻는 사람'),
    activityFacts(x, me, question),
    talk && `# 지금까지의 대화\n${talk}`,
    `# 질문\n${flat(question).slice(0, 600)}`,
  ].filter(Boolean).join('\n\n');
  return { system: ACTIVITY_SYSTEM, prompt };
}
