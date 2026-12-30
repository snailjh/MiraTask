// The world of the team (worlds.ts): the people one works with in Mira Task, those one may see only, as the green dot
// by their picture does, their roles, and who has Mira Task open now. The facts are the server's; what it does not keep
// is said too, so that the AI says it does not know rather than making it up.
import { flat, opening, SELF_RULE, talkLine, type Turn } from '../shared/aiText.ts';
import { ROLE_NAMES, type Role, type User } from '../shared/types.ts';
import { seenPeople } from './access.ts';
import type { Ctx } from './ctx.ts';

const TALK = 800;

export const TEAM_SYSTEM = `당신은 Mira Task를 함께 쓰는 사람들에 대한 질문에 답하는 도우미입니다. 아래 '# 팀'에 주어진 사실만 근거로 답하세요.
- 사실에 없는 것은 지어내지 마세요. '# 팀'의 '알 수 없는 것'에 있는 것을 물으면 Mira Task가 그것은 알려 주지 않는다고 말하세요.
- 지금 접속해 있는지는 주어진 그대로 쓰세요. 접속해 있다는 것은 Mira Task를 열어 두었다는 뜻일 뿐, 무엇을 하는지는 모릅니다.
- 사람은 '박준호님'처럼 이름에 '님'을 붙이고, 묻는 사람에게는 이름 대신 직접 말하듯 쓰세요.
- 한국어 존댓말로 짧고 분명하게 답하세요. 여럿을 들 때는 줄마다 '- '로 시작하세요. 굵은 글씨, 표, 제목은 쓰지 마세요.
${SELF_RULE}`;

type Person = { id: number; name: string; role: Role; guest: number; is_agent: number };

const roleOf = (p: Person) => (p.is_agent ? 'AI 에이전트' : p.guest ? '외부 사용자' : ROLE_NAMES[p.role]);
const ORDER: Record<Role, number> = { super: 0, admin: 1, member: 2 };

/** The facts of the team as the one who asks may see them, now. */
export function teamFacts(x: Pick<Ctx, 'all' | 'online'>, me: User): string {
  const seen = seenPeople(me.id);
  const people = x.all<Person>(`SELECT u.id, u.name, u.role, u.guest, u.is_agent FROM users u WHERE u.active = 1 AND ${seen.sql}`, ...seen.args)
    .toSorted((a, b) => ORDER[a.role] - ORDER[b.role] || a.guest - b.guest || a.name.localeCompare(b.name, 'ko'));
  const on = x.online();
  on.add(me.id); // who asks has it open, as they ask in it
  const humans = people.filter((p) => !p.is_agent);
  const line = (p: Person) => `- ${p.name} (${roleOf(p)}${p.id === me.id ? ', 묻는 사람' : ''})`;
  const here = humans.filter((p) => on.has(p.id));
  const away = humans.filter((p) => !on.has(p.id));
  const agents = people.filter((p) => p.is_agent);
  return [
    '# 팀 (서버가 확인한 사실)',
    `함께 일하는 사람 ${humans.length}명 가운데 지금 Mira Task를 열어 둔 사람 ${here.length}명.`,
    `## 지금 접속해 있음 (${here.length}명)`, ...(here.length ? here.map(line) : ['- 없음']),
    `## 지금 접속해 있지 않음 (${away.length}명)`, ...(away.length ? away.map(line) : ['- 없음']),
    ...(agents.length ? [`## AI 에이전트 (${agents.length}개, 사람이 아님)`, ...agents.map((p) => `- ${p.name}`)] : []),
    '## 알 수 없는 것',
    '- 접속한 사람이 지금 어느 화면에서 무엇을 하는지',
    '- 접속해 있지 않은 사람이 마지막으로 접속한 때',
    '- 묻는 사람이 볼 수 없는 사람: 외부 사용자는 같은 보드에서 일하는 사람만 봅니다',
  ].join('\n');
}

/**
 * The team as it is first looked in for a question (worldSearch.ts), in a line: those the question names, whether
 * they have Mira Task open; else how many there are, and how many have it open. A hit where it names someone.
 */
export function teamGlance(x: Pick<Ctx, 'all' | 'online'>, me: User, question: string): { line: string; hit: boolean } {
  const seen = seenPeople(me.id);
  const people = x.all<Person>(`SELECT u.id, u.name, u.role, u.guest, u.is_agent FROM users u WHERE u.active = 1 AND u.is_agent = 0 AND ${seen.sql}`, ...seen.args);
  const on = x.online();
  on.add(me.id);
  const q = question.replace(/\s+/g, '');
  const named = people.filter((p) => p.name.trim() && q.includes(p.name.replace(/\s+/g, '')));
  if (named.length) return { line: named.slice(0, 3).map((p) => `${p.name} (${roleOf(p)}, 지금 ${on.has(p.id) ? '접속해 있음' : '접속해 있지 않음'})`).join(', '), hit: true };
  return { line: `팀원 ${people.length}명, 지금 접속해 있는 사람 ${people.filter((p) => on.has(p.id)).length}명`, hit: false };
}

/** What the AI is told to answer a question about the team from. */
export function teamPrompt(x: Pick<Ctx, 'all' | 'online'>, me: User, question: string, turns: Turn[]) {
  const talk = turns.map(talkLine).join('\n').slice(-TALK);
  const prompt = [
    opening(me.name, '묻는 사람'),
    teamFacts(x, me),
    talk && `# 지금까지의 대화\n${talk}`,
    `# 질문\n${flat(question).slice(0, 600)}`,
  ].filter(Boolean).join('\n\n');
  return { system: TEAM_SYSTEM, prompt };
}
