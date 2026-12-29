// The screen as a world, its map: the screens of Mira Task and how one is reached from another, and each place on them
// that one presses to do something, what it is called, where it is, on which screen, what is opened first to reach it,
// and who has it. The server tells the AI of Mira these as facts, the AI picks where to begin what is asked, and the
// page finds the way there from the screen as it is and makes each place on it blink (web/src/helpPlaces.ts). The
// manual's page 화면 지도 is written from it (uiMapPage), so that people read the same map.
import type { Role } from './types.ts';

/**
 * A screen: what is in view, each within the one it is a kind of. One reached by a place pressed on the one it is in
 * has it as `enter`, as a card opened on a board; the others are gone to, as a board of that kind (helpPlaces.ts).
 */
export interface UiScreen {
  name: string;
  /** What it is a kind of, which is in view too while it is. */
  in?: string;
  /** The place pressed on the screen it is in to come to it. */
  enter?: string;
  /** How one comes to it, said as the manual says it. */
  how: string;
}

const screens = {
  any: { name: '어느 화면이든', how: '위쪽 막대는 어느 화면에나 있습니다.' },
  board: { name: '모든 보드', in: 'any', how: '위쪽 막대의 보드 이름을 눌러 보드를 고릅니다.' },
  kanban: { name: '칸반 보드(내 작업, 프로세스 보드 포함)', in: 'board', how: '위쪽 막대의 보드 이름을 눌러 칸반 보드나 내 작업을 고릅니다.' },
  process: { name: '프로세스 보드', in: 'kanban', how: '위쪽 막대의 보드 이름을 눌러 보라색 아이콘의 프로세스를 고릅니다.' },
  docs: { name: '문서 보드', in: 'board', how: '위쪽 막대의 보드 이름을 눌러 문서 보드를 고릅니다.' },
  card: { name: '칸반 보드에서 연 카드', in: 'kanban', enter: 'anyCard', how: '칸반 보드에서 카드를 누르면 오른쪽에 열립니다.' },
} satisfies Record<string, UiScreen>;

export type UiScreenKey = keyof typeof screens;
export const UI_SCREENS: Record<UiScreenKey, UiScreen> = screens;
export const isUiScreen = (key: unknown): key is UiScreenKey => typeof key === 'string' && Object.hasOwn(UI_SCREENS, key);

export interface UiPlace {
  /** What people and the manual call it. */
  name: string;
  /** Where it is on the screen, said as the manual says it. */
  where: string;
  /** The place that is pressed first to show this one: a menu, a window, or the tab of a window. */
  within?: string;
  /** The screen it is on, where not that of the place it is within; any screen where neither says. */
  on?: UiScreenKey;
  /** Those who have it; everyone where not said. */
  roles?: readonly Role[];
  /** How the page finds it: a selector, its aria-label values in Korean, put in the language of the screen (helpPlaces.ts). */
  at: string;
}

const ADMINS = ['super', 'admin'] as const;
const SUPER = ['super'] as const;

const places = {
  // 위쪽 막대
  links: { name: '즐겨찾기(점 아홉 개)', where: '위쪽 막대 맨 왼쪽', at: '.topbar .launcher' },
  boards: { name: '보드 이름(보드 목록)', where: '위쪽 막대 왼쪽', at: '.topbar .picker-name' },
  newKanban: { name: '새 칸반 보드', where: '보드 목록 아래', within: 'boards', roles: ADMINS, at: '.picker-new [aria-label="새 칸반 보드"]' },
  newDocs: { name: '새 문서 보드', where: '보드 목록 아래', within: 'boards', roles: ADMINS, at: '.picker-new [aria-label="새 문서 보드"]' },
  newProcess: { name: '새 프로세스', where: '보드 목록 아래', within: 'boards', roles: ADMINS, at: '.picker-new [aria-label="새 프로세스"]' },
  search: { name: '검색', where: '위쪽 막대 가운데', at: '.top-end [aria-label="검색"]' },
  notices: { name: '알림(종)', where: '위쪽 막대 오른쪽', at: '.top-end .bell:is([aria-label="알림"], [aria-label^="확인하지 않은 알림"])' },
  calendar: { name: '내 일정(캘린더)', where: '위쪽 막대 오른쪽', at: '.top-end [aria-label="내 일정"]' },
  team: { name: '팀원', where: '위쪽 막대 오른쪽', at: '.top-end [aria-label="팀원"]' },
  invite: { name: '초대 링크 만들기', where: '팀원 창', within: 'team', roles: ADMINS, at: '[data-place="invite"]' },
  admin: { name: '관리(톱니바퀴)', where: '위쪽 막대 오른쪽', roles: ADMINS, at: '.top-end [aria-label^="관리"]' },
  adminNotice: { name: '공지', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-notice' },
  adminFeatures: { name: '기능', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-features' },
  adminUpdate: { name: '업데이트', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-update' },
  adminHolidays: { name: '회사 휴일', where: '관리 창의 항목', within: 'admin', roles: ADMINS, at: '#admin-tab-holidays' },
  adminCalendar: { name: '캘린더 동기화', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-calendar' },
  adminAi: { name: 'AI 설정', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-ai' },
  adminAgents: { name: 'AI 에이전트', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-agents' },
  adminGuides: { name: '보드 지침서 관리', where: '관리 창의 항목', within: 'admin', roles: ADMINS, at: '#admin-tab-guides' },
  adminBackup: { name: '백업', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-backup' },
  adminMove: { name: '이사(다른 서버로)', where: '관리 창의 항목', within: 'admin', roles: SUPER, at: '#admin-tab-move' },
  adminImport: { name: '가져오기(Jira, Confluence)', where: '관리 창의 항목', within: 'admin', roles: ADMINS, at: '#admin-tab-import' },
  adminSecurity: { name: '보안과 기록', where: '관리 창의 항목', within: 'admin', roles: ADMINS, at: '#admin-tab-security' },
  account: { name: '내 계정(내 사진)', where: '위쪽 막대 맨 오른쪽', at: '.top-end [aria-label="내 계정"]' },
  accountSettings: { name: '계정 설정', where: '내 계정 메뉴', within: 'account', at: '[data-place="accountSettings"]' },
  logout: { name: '로그아웃', where: '내 계정 메뉴', within: 'account', at: '[data-place="logout"]' },
  accountProfile: { name: '프로필(이름, 사진, 비밀번호, 이메일)', where: '계정 설정 창의 탭', within: 'accountSettings', at: '#account-tab-profile' },
  accountLook: { name: '화면(언어, 테마, AI 요약, 알림 메일)', where: '계정 설정 창의 탭', within: 'accountSettings', at: '#account-tab-look' },
  accountSound: { name: '소리', where: '계정 설정 창의 탭', within: 'accountSettings', at: '#account-tab-sound' },
  accountSecurity: { name: '보안(2단계 인증, 로그인한 기기, API 토큰)', where: '계정 설정 창의 탭', within: 'accountSettings', at: '#account-tab-security' },

  // 가운데 띠
  addCard: { name: '작업 추가(+)', where: '가운데 띠 맨 위', on: 'kanban', at: '#add-card' },
  newPage: { name: '새 페이지(+)', where: '문서 보드의 가운데 띠 맨 위', on: 'docs', at: '.strip .docs-new' },
  boardMenu: { name: '보드 메뉴(⋯)', where: '가운데 띠', on: 'board', at: '.strip [aria-label="보드 메뉴"]' },
  boardGuide: { name: '보드 지침서', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardGuide"]' },
  boardShare: { name: '보드 공유(멤버)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardShare"]' },
  boardWebhooks: { name: '웹훅', where: '보드 메뉴', within: 'boardMenu', roles: ADMINS, at: '[data-place="boardWebhooks"]' },
  boardDeleted: { name: '지운 카드·지운 페이지(되살리기)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardDeleted"]' },
  boardCsv: { name: 'CSV로 내보내기', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardCsv"]' },
  boardMoveOut: { name: '다른 서버로 옮기기(보드 하나)', where: '보드 메뉴', within: 'boardMenu', roles: ADMINS, at: '[data-place="boardMoveOut"]' },
  boardRename: { name: '보드 이름 바꾸기', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardRename"]' },
  boardClose: { name: '보드 종료(다시 열기)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardClose"]' },
  boardDelete: { name: '보드 삭제', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardDelete"]' },
  process: { name: '프로세스', where: '가운데 띠', on: 'process', at: '.strip-tab[aria-label="프로세스"]' },
  report: { name: '주간 보고', where: '가운데 띠', on: 'kanban', at: '.strip-tab[aria-label="주간 보고"]' },
  summary: { name: 'AI 요약', where: '가운데 띠의 둥근 버튼', on: 'kanban', at: '.strip-own [aria-label="AI 요약"]' },
  given: { name: '내가 맡긴 일', where: '가운데 띠의 둥근 버튼', on: 'kanban', at: '.strip-own [href$="/given"]' },
  directChat: { name: '채팅(미라와 묻기, 사람과 1:1 대화)', where: '가운데 띠 맨 위의 말풍선 버튼', on: 'board', at: '.strip-chat' },
  trash: { name: '휴지통(끌어다 놓아 지우기)', where: '가운데 띠 맨 아래', on: 'board', at: '.strip .trash' },

  // 보드의 컬럼
  anyCard: { name: '카드(눌러서 열기)', where: '보드의 컬럼', on: 'kanban', at: '.board li.card' },

  // 연 카드 (카드를 열었을 때만)
  cardStatus: { name: '카드 상태', where: '연 카드의 위쪽', on: 'card', at: '.card-panel .props .status' },
  cardAssignee: { name: '담당자', where: '연 카드의 위쪽', on: 'card', at: '.card-panel .props .prop:has(> select[aria-label="담당자"])' },
  cardPriority: { name: '우선순위', where: '연 카드의 위쪽', on: 'card', at: '.card-panel .props .prop:has(> select[aria-label="우선순위"])' },
  cardDates: { name: '시작일과 종료일(마감)', where: '연 카드의 위쪽', on: 'card', at: '.card-panel .props .prop-dates' },
  cardMenu: { name: '카드 메뉴(⋯)', where: '연 카드의 제목 옆', on: 'card', at: '.card-panel [aria-label="카드 메뉴"]' },
  cardMove: { name: '다른 보드로 이동', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardMove"]' },
  cardParent: { name: '다른 카드의 하위 작업으로', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardParent"]' },
  cardDelete: { name: '카드 삭제', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardDelete"]' },
  cardSubtasks: { name: '하위 작업', where: '연 카드 오른쪽의 이동 버튼', on: 'card', at: '.card-panel .rail [data-part="subtasks"]' },
  cardFiles: { name: '첨부파일', where: '연 카드 오른쪽의 이동 버튼', on: 'card', at: '.card-panel .rail [data-part="files"]' },
  cardComments: { name: '댓글', where: '연 카드 오른쪽의 이동 버튼', on: 'card', at: '.card-panel .rail [data-part="comments"]' },
  cardVersions: { name: '본문 버전 기록', where: '카드를 열었을 때 가운데 띠의 오른쪽', on: 'card', at: '.strip-pages [aria-label="본문 버전 기록"]' },
  cardAssignees: { name: '담당 이력', where: '카드를 열었을 때 가운데 띠의 오른쪽', on: 'card', at: '.strip-pages [aria-label="담당 이력"]' },
} satisfies Record<string, UiPlace>;

export type UiPlaceKey = keyof typeof places;
export const UI_PLACES: Record<UiPlaceKey, UiPlace> = places;

export const isUiPlace = (key: unknown): key is UiPlaceKey => typeof key === 'string' && Object.hasOwn(UI_PLACES, key);

/** Whether one in this role has the place, and every place it is within. */
export const hasPlace = (key: UiPlaceKey, role: Role): boolean => {
  for (let at: UiPlaceKey | undefined = key; at; at = UI_PLACES[at].within as UiPlaceKey | undefined) if (UI_PLACES[at].roles && !UI_PLACES[at].roles!.includes(role)) return false;
  return true;
};

/** The screen a place is on: its own, or that of the place it is within. */
export function screenOf(key: UiPlaceKey): UiScreenKey {
  for (let at: UiPlaceKey | undefined = key; at; at = UI_PLACES[at].within as UiPlaceKey | undefined) if (UI_PLACES[at].on) return UI_PLACES[at].on!;
  return 'any';
}

/** Whether what is in view is of that screen: the screen itself, or one of its kinds. */
export function isOn(now: UiScreenKey, screen: UiScreenKey): boolean {
  for (let at: UiScreenKey | undefined = now; at; at = UI_SCREENS[at].in as UiScreenKey | undefined) if (at === screen) return true;
  return false;
}

/**
 * The way to a place from the screen in view: `go`, the screen to go to first, where it is not reached by pressing
 * anything here, as a kanban board from a board of documents; and the places to press, in order, the place last.
 */
export function wayTo(key: UiPlaceKey, now: UiScreenKey): { go: UiScreenKey | null; press: UiPlaceKey[]; screens: UiScreenKey[] } {
  const path: UiScreenKey[] = [];
  for (let at: UiScreenKey | undefined = screenOf(key); at && !isOn(now, at); at = UI_SCREENS[at].in as UiScreenKey | undefined) path.unshift(at);
  // Gone to: the last screen of those that no place leads to, which is in view with those it is a kind of.
  const gone = path.findLastIndex((s) => !UI_SCREENS[s].enter);
  const entered = path.slice(gone + 1).map((s) => UI_SCREENS[s].enter as UiPlaceKey);
  const within: UiPlaceKey[] = [];
  for (let at: UiPlaceKey | undefined = key; at; at = UI_PLACES[at].within as UiPlaceKey | undefined) within.unshift(at);
  // `screens`: those come to on the way, the one gone to first, as the manual says how.
  return { go: gone < 0 ? null : path[gone], press: [...entered, ...within], screens: path.slice(Math.max(gone, 0)) };
}

/** The screen as the AI reads it, a line a place: its key, name, where it is, and on which screen where not any. */
/** Places that are only the way into a screen, as a card pressed to open it: a step on the way, never what is asked for. */
const ENTRIES = new Set<string>(Object.values(UI_SCREENS).flatMap((s) => (s.enter ? [s.enter] : [])));

/** The places the AI chooses among, each with where it is and on which screen; the ways into a screen left out. */
export const uiWorldText = () => Object.entries(UI_PLACES).filter(([key]) => !ENTRIES.has(key)).map(([key, p]) => {
  const on = screenOf(key as UiPlaceKey);
  return `- ${key}: ${p.name} (${p.where}${on === 'any' ? '' : `, ${UI_SCREENS[on].name}`})`;
}).join('\n');

const ROLE_NOTE: Record<string, string> = { 'super,admin': '서브관리자와 슈퍼관리자', super: '슈퍼관리자' };

/**
 * The map as the manual's page 화면 지도 says it (docs/manual/ko/01-시작하기/06-화면-지도.md, written from this by
 * `npm run ui-map`): each screen, how one comes to it, and what is on it, a place under the one it is inside.
 */
export function uiMapPage(): string {
  const keys = Object.keys(UI_PLACES) as UiPlaceKey[];
  const line = (key: UiPlaceKey, depth: number): string[] => {
    const p = UI_PLACES[key];
    const who = p.roles ? ROLE_NOTE[p.roles.join(',')] : undefined;
    return [
      `${'  '.repeat(depth)}- **${p.name}**${depth ? '' : `: ${p.where}`}${who ? ` (${who})` : ''}`,
      ...keys.filter((k) => UI_PLACES[k].within === key && !UI_PLACES[k].on).flatMap((k) => line(k, depth + 1)),
    ];
  };
  const screens = (Object.keys(UI_SCREENS) as UiScreenKey[]).map((s) => {
    const { name, how } = UI_SCREENS[s];
    const own = keys.filter((k) => screenOf(k) === s && (!UI_PLACES[k].within || UI_PLACES[k].on));
    return [`## ${name}`, '', how, '', ...own.flatMap((k) => line(k, 0))].join('\n');
  });
  return [
    '# 화면 지도',
    '',
    '## 이럴 때 씁니다',
    '',
    '어떤 기능이 화면의 어디에 있는지, 그 화면으로 어떻게 가는지 찾을 때 봅니다. 미라도 이 지도로 누를 곳을 찾아 반짝여 알려 줍니다.',
    '',
    '## 누가 할 수 있나요',
    '',
    '모든 팀원. 관리자만 보는 곳은 괄호 안에 적었습니다.',
    '',
    ...screens.flatMap((s) => [s, '']),
    '## 관련 페이지',
    '',
    '- [화면 구성](page:화면-구성)',
    '',
  ].join('\n');
}

