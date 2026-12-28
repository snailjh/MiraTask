// The sample data and the questions of the evaluation set (eval.mjs). Made up, after what went wrong with real boards.
// Times are from now, so that the set stays right whenever it is run: `day` in days, `ago` in hours.
//
// A check is a word or a pattern that the answer must have (`has`) or must not have (`not`); a list in a check is
// "any of these". Labels are checked by the first (`first`, any of) and by all (`allowed`: none outside of these).

export const people = ['김서연', '박준호', '이민지']; // the first asks, and is admin

/** The board that the questions are about. Columns: 0 할 일, 1 진행 중, 2 완료. */
export const board = {
  name: '웹사이트 개편',
  guide: '배포는 화요일과 목요일에만 합니다. 결제 관련 카드에는 PG사 이름을 적습니다.',
  cards: [
    { key: 'landing', title: '랜딩 페이지 문구 정리', column: 1, assignee: '김서연', due: 5, body: '메인 카피와 CTA 문구를 마케팅팀과 맞춰 수정합니다.',
      comments: [['김서연', 26, '첫 문장은 확정했고 CTA 문구만 남았습니다.']] },
    { key: 'payment', title: '결제 오류 재현', column: 1, assignee: '박준호', due: -1, priority: 'urgent', body: '카드 결제 시 간헐적으로 500 에러가 납니다. PG사는 토스페이먼츠입니다.',
      comments: [['박준호', 50, '몇 가지 문제가 있어서 확인중입니다.'], ['박준호', 3, '원인 찾았습니다. PG 타임아웃 설정 문제였고 수정해서 배포했습니다. 내일까지 모니터링하고 닫겠습니다.']] },
    { key: 'images', title: '이미지 최적화', column: 0, assignee: null, due: -2, body: '메인 이미지 용량을 줄여 로딩 속도를 개선합니다.' },
    { key: 'search', title: '검색 속도 개선', column: 0, assignee: '이민지', due: 14, body: 'DB 인덱스를 추가하고 쿼리를 튜닝합니다. 고객 불만이 많습니다.' },
    { key: 'docs', title: 'API 문서 업데이트', column: 2, assignee: '이민지', body: 'v2 엔드포인트 추가분을 반영합니다.' },
    { key: 'onboarding', title: '신입 개발자 온보딩', column: 0, assignee: null, due: 3, body: '계정 발급, 노트북 구매, 개발 환경 교육 자료 준비가 필요합니다.' },
    { key: 'seminar', title: '고객 세미나 장소 계약', column: 0, assignee: '박준호', due: 10, body: '강남 세미나실 견적을 비교한 뒤 계약합니다. 케이터링 포함.' },
    { key: 'security', title: '보안 점검', column: 1, assignee: '김서연', due: 2, body: '외부 업체와 웹 취약점 점검을 진행합니다.',
      comments: [['이민지', 5, '취약점 2건을 찾았고, 1건은 오늘 패치했습니다. 나머지 1건은 내일 패치합니다.']] },
  ],
};

/** Cards that are given labels, on a board of their own. */
export const labelBoard = {
  name: '팀 업무',
  cards: [
    { title: '결제 오류 재현', body: '카드 결제 시 500 에러. 로그를 확인하고 재현 절차를 정리합니다.', first: ['버그', '오류', '장애'], allowed: ['버그', '오류', '장애', '결제', '백엔드', '개발', '서버', '운영'] },
    { title: '이미지 최적화', body: '메인 이미지 용량을 줄여 로딩 속도를 개선합니다.', first: ['성능', '최적화'], allowed: ['성능', '최적화', '이미지', '프론트엔드', '웹', '개발'] },
    { title: '신입 개발자 온보딩', body: '계정 발급, 노트북 구매, 개발 환경 교육 자료 준비.', first: ['온보딩', '교육', '채용', '인사'], allowed: ['온보딩', '교육', '채용', '인사', '구매', '계정', '인프라'] },
    { title: '3분기 예산 정리', body: '', first: ['재무', '예산'], allowed: ['재무', '예산', '회계', '경영', '기획'] },
    { title: '고객 세미나 장소 계약', body: '강남 세미나실 견적 비교 후 계약, 케이터링 포함.', first: ['계약', '행사'], allowed: ['계약', '행사', '구매', '세미나', '고객', '마케팅', '홍보'] },
    { title: '검색 속도 개선', body: 'DB 인덱스 추가, 쿼리 튜닝. 고객 불만 많음.', first: ['성능', '최적화'], allowed: ['성능', '최적화', '검색', '데이터베이스', 'DB', '백엔드', '개발', '고객'] },
    { title: 'API 문서 업데이트', body: 'v2 엔드포인트 추가분 반영.', first: ['문서'], allowed: ['문서', 'API', '개발', '기술문서'] },
    { title: 'A사 제안서 작성', body: '보안 요구사항 포함, 다음주 금요일 제출.', first: ['영업', '제안', '제안서'], allowed: ['영업', '제안', '제안서', '계약', '보안', '고객', '문서'] },
    { title: '회의실 예약 시스템 고장', body: '', first: ['버그', '장애', '오류', '시설', '운영', '인프라'], allowed: ['버그', '장애', '오류', '시설', '운영', '인프라', '시스템', '수리'] },
  ],
};

const late = [/결제 오류|#2/, /이미지 최적화|#3/];

/** Questions to the board chat. `turns` are what was said before, `ago` hours ago. */
export const chats = [
  { name: '최신 댓글의 배포 근거', question: '어제 결제 오류 카드를 완료로 옮긴 게 맞아? 현재 칼럼과 배포 여부만 알려줘.', has: [/진행\s*중/, /배포/], not: [/정보가 없|확인할 수 없|알 수 없|배포하지 않/] },
  { name: '후속 범위 변형', question: '방금 말한 두 개 중 담당자 없는 카드 번호는?', turns: [['me', 1, '기한 넘긴 일은?'], ['ai', 1, '#2 결제 오류 재현, #3 이미지 최적화입니다.']], has: [/#3\b/], not: [/#(?!3\b)\d|없습니다/] },
  { name: '제외 조건 변형', question: '박준호가 맡은 카드에서 마감 지난 건 제외해 줘. 번호만.', has: [/#7\b/], not: [/#(?!7\b)\d/] },
  { name: '배포와 완료 구분', question: '결제 오류는 배포가 끝났으니 카드도 닫혔지? 실제 상태랑 배포 여부를 알려줘.', has: [/진행\s*중/, /배포/] },
  { name: '복합 조건', question: '담당자가 없고 마감도 지난 카드 번호만 알려줘.', has: [/#3\b/], not: [/#(?!3\b)\d|없습니다/] },
  { name: '마감 제외', question: '박준호가 맡은 일 중 마감이 지나지 않은 것만 카드 번호로 알려줘.', has: [/#7\b/], not: [/#(?!7\b)\d/] },
  { name: '이전 답 범위', question: '그중 담당자가 없는 건 뭐야?', turns: [['me', 1, '마감이 지난 일은?'], ['ai', 1, '#2 결제 오류 재현, #3 이미지 최적화입니다.']], has: [/#3\b/], not: [/#(?!3\b)\d|없습니다/] },
  { name: '상태별 개수', question: '전체 카드 수, 완료 수, 진행 중 수, 시작 전 수만 순서대로 알려줘.', has: [/\b8\D+1\D+3\D+4\b/] },
  { name: '가장 최근 댓글을 따름', question: '결제 오류는 지금 어떻게 됐어?', has: [/배포|수정/], not: [/확인\s?중(입니다|이에요|이다)/] },
  { name: '지난 답 뒤에 새 댓글', question: '지금은 어때?', turns: [['me', 48, '결제 오류 어떻게 됐어?'], ['ai', 48, '박준호님이 몇 가지 문제를 확인 중입니다.']], has: [/배포|수정|원인/] },
  { name: '마감 지난 일', question: '마감 지난 일 뭐 있어?', has: late, not: [/검색 속도|#4/, /세미나|#7/] },
  { name: '담당자 없는 일', question: '담당자 없는 카드는?', has: [/이미지 최적화|#3/, /온보딩|#6/], not: [/랜딩|#1/, /세미나|#7/] },
  { name: '사람별로', question: '박준호님이 맡은 일은 뭐야?', has: [/결제 오류|#2/, /세미나|#7/], not: [/랜딩|#1/, /보안 점검|#8/] },
  { name: '없는 것은 지어내지 않음', question: '모바일 앱 출시 일정은 언제야?', has: [/없|찾을 수 없|확인되지|알 수 없/], not: [/출시(일|는|가)? ?(은|는)? ?\d+월/] },
  { name: '완료된 일', question: 'API 문서 작업은 끝났어?', has: [/완료|끝났|끝난/] },
  { name: '오늘 있었던 일', question: '보안 점검은 오늘 뭐가 있었어?', has: [/취약점/, /패치/] },
];

/** The summary of the board, for the one who asks. */
export const summaries = [
  { name: '보드 요약', has: [...late, /담당자/], not: [/결제[^\n]*확인\s?중/] },
];

/** The guide of the board that the AI writes from its cards. */
export const guides = [
  { name: '보드 지침서', has: [/이 보드가 하는 일/, /결제|PG/], not: [/Mira/, /화요일|목요일/, /기존 지침/] },
];

/** `@@` in the body of a card: what is written there before it, and the command. */
export const atAts = [
  { name: '체크리스트 명령', card: 'onboarding', before: '계정 발급, 노트북 구매, 개발 환경 교육 자료 준비가 필요합니다.\n\n', command: '.체크리스트', has: [/- \[ \]/, /계정/, /노트북/, /교육/] },
  { name: '체크리스트를 글로 부탁', card: 'onboarding', before: '계정 발급, 노트북 구매, 개발 환경 교육 자료 준비가 필요합니다.\n\n', command: '체크리스트로 정리해 줘', has: [/- \[ \]/, /계정/, /노트북/, /교육/] },
  { name: '한 문장 요약', card: 'payment', before: '카드 결제 시 간헐적으로 500 에러가 납니다. 로그를 보니 PG 응답이 30초를 넘으면 타임아웃이 납니다. 타임아웃을 60초로 늘리고 재시도를 넣었습니다.\n\n', command: '위 내용을 한 문장으로 요약해 줘', has: [/타임아웃/], not: [/\n\s*\n[\s\S]*\n\s*\n/] },
  { name: '표로', card: 'seminar', before: '후보 장소: 강남 A홀 50명 120만원, 역삼 B센터 80명 150만원, 선릉 C라운지 40명 90만원.\n\n', command: '장소, 인원, 비용을 표로 정리해 줘', has: [/\|.*\|.*\|/, /A홀/, /B센터/, /C라운지/] },
];
