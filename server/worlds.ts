// The worlds that Mira answers from. Each is a bounded part of Mira Task: what it holds, who may see what of it, and
// what it is for, which it says itself in a line, as a page of the manual does under 이럴 때 씁니다. Every world in view
// is looked in first for what it has of a question (worldSearch.ts); the AI reads the question over this list and what
// was found, and picks the world that has its answer, and those whose facts it needs besides; the code then builds
// those facts, the rights of the one who asks applied first, and the AI answers from those only. A world not in view,
// as a board where none is open, is not on the list.

/** A world, by its key. */
export type WorldKey = 'use' | 'board' | 'team' | 'activity' | 'memory' | 'calendar';

export interface World {
  /** As the AI names it. */
  name: string;
  /** What it is for: what it holds that a question may want to know. */
  holds: string;
  /** Questions it answers, as people put them. */
  asked: string;
}

export const WORLDS: Readonly<Record<WorldKey, World>> = {
  use: {
    name: '사용법',
    holds: 'Mira Task에서 무엇을 하는 방법, 어떤 기능이 있는지, 화면의 어디를 누르는지, 누가 할 수 있는지',
    asked: 'CSV로 내보내고 싶어, 카드 옮기려면?, 마감일 바꾸려면?, 우선순위는 어떤 게 있어?, DM 보내려면?',
  },
  board: {
    name: '이 보드',
    holds: '지금 보고 있는 보드의 카드나 문서에 담긴 내용: 어떤 일이 있는지, 누가 맡았는지, 상태, 언제 시작하고 끝났는지, 마감, 우선순위, 본문과 댓글',
    asked: '마감이 지난 일은?, 박준호가 맡은 일, 우선순위 높은 일은 뭐야?, 지난주에 완료한 카드는?, 지금 진행 중인 일 정리해줘, 설치 문서에 적힌 순서',
  },
  team: {
    name: '팀',
    holds: 'Mira Task를 함께 쓰는 사람들: 누가 있는지, 각자의 역할, 지금 Mira Task를 열어 두고 있는지',
    asked: '지금 들어와 있는 사람은?, 팀원이 몇 명이야?, 슈퍼관리자가 누구야?, 박준호님 지금 있어?',
  },
  activity: {
    name: '최근 활동',
    holds: '모든 보드에서 최근에 일어난 일: 누가 언제 카드를 만들고, 댓글을 달고, 고치고, 지웠는지, 언제 끝났는지, 어느 카드에 댓글이 달렸는지',
    asked: '어제 무슨 일 있었어?, 박준호님이 요즘 한 일은?, 반응이 많은 카드는?',
  },
  memory: {
    name: '나와 나눈 이야기',
    holds: '묻는 사람이 전에 미라와 나눈 대화: 언제 무엇을 물었고 미라가 뭐라고 답했는지',
    asked: '어제 뭐 물어봤지?, 지난번에 물어본 카드 어떻게 됐어?, 아까 알려 준 순서 다시',
  },
  calendar: {
    name: '내 일정',
    holds: '묻는 사람의 캘린더에 날짜별로 잡힌 일정: 회의, 약속, 연결한 외부 캘린더의 일정, 휴일',
    asked: '오늘 내 일정은?, 내일 회의 있어?, 다음 주 월요일에 뭐 있어?, 이번 달 휴일은?',
  },
};

/** The worlds in view, as the AI is given them: by name, what each holds, and how it is asked. */
export function worldsText(keys: WorldKey[], boardName?: string): string {
  return keys.map((k) => {
    const w = WORLDS[k];
    const name = k === 'board' && boardName ? `${w.name} (${boardName})` : w.name;
    return `- ${name}: ${w.holds}. 예: ${w.asked}`;
  }).join('\n');
}

/** The world the AI named, of those it was given; null where it named none of them. */
export function worldNamed(said: unknown, keys: WorldKey[]): WorldKey | null {
  if (typeof said !== 'string') return null;
  const s = said.trim();
  return keys.find((k) => s === WORLDS[k].name || s.startsWith(`${WORLDS[k].name} (`) || s.startsWith(WORLDS[k].name)) ?? null;
}
