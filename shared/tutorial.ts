/**
 * The tutorial of who is new: missions on a 시작하기 board of their own, each a card that says what to do. The server
 * sees most of them done in what was made there; the rest are done by pressing what blinks.
 */

export const MISSION_KEYS = ['card', 'details', 'priority', 'subtasks', 'move', 'comment', 'file', 'ai', 'search', 'notices', 'board', 'invite'] as const;
export type MissionKey = (typeof MISSION_KEYS)[number];

export interface Mission {
  key: MissionKey;
  /** The card's title, after its number. */
  title: string;
  /** What to do, one step after another, as the card says. */
  steps: string[];
  /** The same in a line, in the top bar. */
  hint: string;
  /**
   * Where to look on the screen: the first of these that is there blinks. `{card}` is the card that was made for
   * practice.
   */
  targets: string[];
  /** What the bar says instead of `hint` while the target in the same place is the one that blinks. */
  hints?: (string | undefined)[];
  /** Done by pressing what blinks, which leaves nothing behind to be seen. */
  byClick?: boolean;
  /** For 서브관리자 and 슈퍼관리자, who make boards and bring people in. */
  forAdmins?: boolean;
}

/** The name of the board of the tutorial. */
export const TUTORIAL_BOARD = '시작하기';

export const MISSIONS: Mission[] = [
  {
    key: 'card',
    title: '카드 만들기',
    hint: '오른쪽 띠의 + 버튼으로 카드를 만드세요',
    steps: ['보드 오른쪽 띠에서 깜빡이는 + 버튼(작업 추가)을 누르세요.', '제목에 "내 첫 작업"처럼 아무 제목이나 쓰고 Enter를 누르세요.', '할 일 컬럼에 새 카드가 생기면 성공입니다. 이 카드로 다음 미션들을 연습합니다.'],
    // Once + is pressed, the title of the new card, to write and Enter.
    targets: ['.card-panel[aria-label="새 카드"] [aria-label="카드 제목"]', '#add-card'],
    hints: ['제목을 쓰고 Enter를 누르면 카드가 만들어집니다'],
  },
  {
    key: 'details',
    title: '본문과 종료일 쓰기',
    hint: '만든 카드에 본문을 쓰고 종료일을 정하세요',
    steps: ['방금 만든 카드를 눌러 여세요.', '본문에 할 일을 한두 줄 쓰세요. 쓰는 대로 저장됩니다.', '위쪽의 "종료일 없음"을 눌러 달력에서 날짜를 고르세요.'],
    // The body while it is empty, then 종료일 while there is none.
    targets: ['.card-panel .tiptap:has(.is-editor-empty)', '.card-panel [aria-label="종료일 없음"]', '{card}'],
  },
  {
    key: 'priority',
    title: '우선순위 정하기',
    hint: '카드의 우선순위를 높음이나 긴급으로 바꾸세요',
    steps: ['연습 카드를 여세요.', '제목 아래의 우선순위(처음에는 보통)를 눌러 높음이나 긴급을 고르세요.', '보드의 카드에도 우선순위 막대가 바뀌어 보입니다.'],
    targets: ['.card-panel [aria-label="우선순위"]', '{card}'],
  },
  {
    key: 'subtasks',
    title: '하위 작업 나누기',
    hint: '카드에 하위 작업을 두 개 넣으세요',
    steps: ['연습 카드를 여세요.', '아래쪽 하위 작업 옆의 + 를 누르세요.', '하위 작업 제목을 쓰고 Enter, 하나 더 쓰고 Enter를 누르세요. 보드의 카드 밑에도 하위 작업이 보입니다.'],
    targets: ['.card-panel [aria-label="하위 작업 추가"]', '{card}'],
  },
  {
    key: 'move',
    title: '상태 바꾸기',
    hint: '연습 카드를 진행 중 컬럼으로 끌어 옮기세요',
    steps: ['보드에서 연습 카드를 마우스로 누른 채로 끄세요.', '진행 중 컬럼에 놓으세요.', '카드를 열고 위쪽의 상태를 바꿔도 됩니다.'],
    targets: ['{card}'],
  },
  {
    key: 'comment',
    title: '댓글 달기',
    hint: '카드에 댓글을 다세요',
    steps: ['연습 카드를 여세요.', '맨 아래 댓글 칸에 한 줄 쓰고 Enter를 누르세요. 줄을 바꾸려면 Shift+Enter입니다.', '@를 쓰고 이름을 고르면 그 사람에게 알림이 갑니다. 실제 일에서 동료를 부를 때 쓰세요.'],
    targets: ['.card-panel [aria-label="댓글"]', '{card}'],
  },
  {
    key: 'file',
    title: '파일 붙이기',
    hint: '카드에 파일을 하나 붙이세요',
    steps: ['연습 카드를 여세요.', '첨부파일 옆의 + 를 눌러 파일을 고르세요. 파일을 카드로 끌어다 놓아도 됩니다.', '그림이나 PDF는 카드 안에서 바로 볼 수 있습니다.'],
    targets: ['.card-panel [aria-label="파일 추가"]', '{card}'],
  },
  {
    key: 'ai',
    title: 'AI로 본문 정리',
    hint: '카드를 열고 띠의 AI로 본문 정리를 누르세요',
    steps: ['본문을 쓴 연습 카드를 여세요.', '오른쪽 띠에서 깜빡이는 AI로 본문 정리 버튼을 누르세요.', 'AI가 본문을 읽기 좋게 고쳐 씁니다. 마음에 들지 않으면 되돌릴 수 있습니다.'],
    targets: ['.strip [aria-label="AI로 본문 정리"]', '{card}'],
    byClick: true,
  },
  {
    key: 'search',
    title: '검색하기',
    hint: '위쪽의 검색을 눌러 카드를 찾아보세요',
    steps: ['위쪽의 검색을 누르세요. ⌘K(윈도우에서는 Ctrl+K)로도 열립니다.', '연습 카드의 제목이나 본문의 낱말을 쓰세요.', '모든 보드의 카드, 댓글, 첨부파일 내용에서 찾아 줍니다.'],
    targets: ['.top-end [aria-label="검색"]'],
    byClick: true,
  },
  {
    key: 'notices',
    title: '알림 보기',
    hint: '위쪽의 종 모양 알림을 눌러 보세요',
    steps: ['위쪽의 종 모양을 누르세요.', '누가 나를 @로 부르거나, 나에게 일을 맡기거나, 내 요청에 답하면 여기에 나옵니다.', '실제 일은 내 작업 보드에서 합니다. 다른 보드에서 나에게 맡겨진 카드도 그곳에 모입니다.'],
    // The bell of 관리 looks alike.
    targets: ['.top-end .bell:is([aria-label="알림"], [aria-label^="확인하지 않은 알림"])'],
    byClick: true,
  },
  {
    key: 'board',
    title: '보드 만들기',
    hint: '위쪽의 보드 이름을 눌러 새 보드를 만드세요',
    steps: ['위쪽 왼쪽의 보드 이름을 누르세요.', '목록 아래의 새 칸반 보드를 눌러 이름을 쓰고 Enter를 누르세요.', '새 보드는 팀원 모두가 보는 공개 보드입니다. 보드 메뉴(⋯)의 보드 공유에서 비공개로 바꾸고 사람을 고를 수 있습니다.'],
    targets: ['.topbar .picker-name'],
    forAdmins: true,
  },
  {
    key: 'invite',
    title: '팀원 초대하기',
    hint: '위쪽의 팀원을 눌러 초대 링크를 만드세요',
    steps: ['위쪽의 팀원(사람 모양)을 누르세요.', '아래의 초대 링크 만들기를 누르고 링크를 복사해 보내세요.', '가입한 사람은 내 아래에 들어오고, 표에서 그 사람이 어느 보드에서 일하는지 보입니다.'],
    targets: ['.top-end [aria-label="팀원"]'],
    forAdmins: true,
  },
];

/** Where someone is with the tutorial, as the server tells it. */
export interface Tutorial {
  /** Null for who never had one; `offer` for who was here before it, asked once; `later` when put off, which hides it until started again. */
  state: 'offer' | 'on' | 'later' | 'done' | null;
  boardId: number | null;
  missions: { key: MissionKey; isDone: boolean; cardNumber: number | null }[];
  /** The card made for practice, the newest there is. */
  practiceCardId: number | null;
}
