// The screen as a world: each place on it that one presses to do something, what it is called, where it is, what is
// opened first to reach it, and who has it. The server tells the AI of 도움말 these as facts, the AI picks where to
// begin what is asked, and the page makes it blink (web/src/helpPlaces.ts), the places it is inside first.
import type { Role } from './types.ts';

export interface UiPlace {
  /** What people and the manual call it. */
  name: string;
  /** Where it is on the screen, said as the manual says it. */
  where: string;
  /** The place that is pressed first to show this one: a menu, a window, or the tab of a window. */
  within?: string;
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
  addCard: { name: '작업 추가(+)', where: '가운데 띠 맨 위', at: '#add-card' },
  newPage: { name: '새 페이지(+)', where: '문서 보드의 가운데 띠 맨 위', at: '.strip .docs-new' },
  boardMenu: { name: '보드 메뉴(⋯)', where: '가운데 띠', at: '.strip [aria-label="보드 메뉴"]' },
  boardGuide: { name: '보드 지침서', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardGuide"]' },
  boardShare: { name: '보드 공유(멤버)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardShare"]' },
  boardWebhooks: { name: '웹훅', where: '보드 메뉴', within: 'boardMenu', roles: ADMINS, at: '[data-place="boardWebhooks"]' },
  boardDeleted: { name: '지운 카드·지운 페이지(되살리기)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardDeleted"]' },
  boardCsv: { name: 'CSV로 내보내기', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardCsv"]' },
  boardMoveOut: { name: '다른 서버로 옮기기(보드 하나)', where: '보드 메뉴', within: 'boardMenu', roles: ADMINS, at: '[data-place="boardMoveOut"]' },
  boardRename: { name: '보드 이름 바꾸기', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardRename"]' },
  boardClose: { name: '보드 종료(다시 열기)', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardClose"]' },
  boardDelete: { name: '보드 삭제', where: '보드 메뉴', within: 'boardMenu', at: '[data-place="boardDelete"]' },
  process: { name: '프로세스', where: '가운데 띠', at: '.strip-tab[aria-label="프로세스"]' },
  report: { name: '주간 보고', where: '가운데 띠', at: '.strip-tab[aria-label="주간 보고"]' },
  summary: { name: 'AI 요약', where: '가운데 띠의 둥근 버튼', at: '.strip-own [aria-label="AI 요약"]' },
  given: { name: '내가 맡긴 일', where: '가운데 띠의 둥근 버튼', at: '.strip-own [href$="/given"]' },
  directChat: { name: '채팅(미라와 묻기, 사람과 1:1 대화)', where: '가운데 띠 맨 위의 말풍선 버튼', at: '.strip-chat' },
  trash: { name: '휴지통(끌어다 놓아 지우기)', where: '가운데 띠 맨 아래', at: '.strip .trash' },

  // 연 카드 (카드를 열었을 때만)
  cardStatus: { name: '카드 상태', where: '연 카드의 위쪽', at: '.card-panel .props .status' },
  cardAssignee: { name: '담당자', where: '연 카드의 위쪽', at: '.card-panel .props .prop:has(> select[aria-label="담당자"])' },
  cardPriority: { name: '우선순위', where: '연 카드의 위쪽', at: '.card-panel .props .prop:has(> select[aria-label="우선순위"])' },
  cardDates: { name: '시작일과 종료일(마감)', where: '연 카드의 위쪽', at: '.card-panel .props .prop-dates' },
  cardMenu: { name: '카드 메뉴(⋯)', where: '연 카드의 제목 옆', at: '.card-panel [aria-label="카드 메뉴"]' },
  cardMove: { name: '다른 보드로 이동', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardMove"]' },
  cardParent: { name: '다른 카드의 하위 작업으로', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardParent"]' },
  cardDelete: { name: '카드 삭제', where: '카드 메뉴', within: 'cardMenu', at: '[data-place="cardDelete"]' },
  cardSubtasks: { name: '하위 작업', where: '연 카드 오른쪽의 이동 버튼', at: '.card-panel .rail [data-part="subtasks"]' },
  cardFiles: { name: '첨부파일', where: '연 카드 오른쪽의 이동 버튼', at: '.card-panel .rail [data-part="files"]' },
  cardComments: { name: '댓글', where: '연 카드 오른쪽의 이동 버튼', at: '.card-panel .rail [data-part="comments"]' },
  cardVersions: { name: '본문 버전 기록', where: '카드를 열었을 때 가운데 띠의 오른쪽', at: '.strip-pages [aria-label="본문 버전 기록"]' },
  cardAssignees: { name: '담당 이력', where: '카드를 열었을 때 가운데 띠의 오른쪽', at: '.strip-pages [aria-label="담당 이력"]' },
} satisfies Record<string, UiPlace>;

export type UiPlaceKey = keyof typeof places;
export const UI_PLACES: Record<UiPlaceKey, UiPlace> = places;

export const isUiPlace = (key: unknown): key is UiPlaceKey => typeof key === 'string' && Object.hasOwn(UI_PLACES, key);

/** Whether one in this role has the place, and every place it is within. */
export const hasPlace = (key: UiPlaceKey, role: Role): boolean => {
  for (let at: UiPlaceKey | undefined = key; at; at = UI_PLACES[at].within as UiPlaceKey | undefined) if (UI_PLACES[at].roles && !UI_PLACES[at].roles!.includes(role)) return false;
  return true;
};

/** The screen as the AI reads it, a line a place: its key, name, and where it is. */
export const uiWorldText = () => Object.entries(UI_PLACES).map(([key, p]) => `- ${key}: ${p.name} (${p.where})`).join('\n');
