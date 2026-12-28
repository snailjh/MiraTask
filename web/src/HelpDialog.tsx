import { t as tr, messages } from './i18n.ts';
import { CircleQuestionMark, GraduationCap, Grip, Lock, Plus, RotateCcwClock, Send, Sparkles } from 'lucide-react';
import type { Tutorial } from '../../shared/tutorial.ts';
import { useAction, useAiEnabled, useTutorial } from './api.ts';
import { navigate } from './router.ts';
import { Dialog } from './ui.tsx';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** The words of processes, which a newcomer has not met in a kanban board. */
const WORDS: [string, string][] = messages([
  ['프로세스 틀', '순서가 있는 업무를 단계로 적어 둔 것입니다. 보드 이름을 눌러 목록 아래의 ‘새 프로세스’로 들어가고, AI에게 단계를 그려 달라고 할 수도 있습니다.'],
  ['프로세스', '틀로 만든 업무입니다. 새 보드에 단계마다 카드가 생기거나, 있는 보드에 카드 하나와 단계마다 하위 작업으로 들어갑니다.'],
  ['반복 업무', '같은 틀로 여러 번 만드는 업무입니다. 켜면 옆에 빈도가 나오고, 매일(근무일), 매주, 매월, 분기, 매년으로 정하면 다음 그날부터 저절로 만들어집니다.'],
  ['선행 단계', "그 단계보다 먼저 있는 단계입니다. '끝나야 시작'이면 앞 단계가 끝나야, '함께 시작'(점선)이면 앞 단계와 같이 시작합니다. 시작할 수 없는 카드에는 대기가 붙습니다."],
  ['크리티컬 패스', '가장 오래 걸리는 단계들의 줄입니다. 여기 있는 단계가 하루 늦으면 전체도 하루 늦습니다. 붉은색으로 보입니다.'],
  ['여유', "그만큼 늦어져도 전체 일정은 그대로인 근무일 수입니다. 단계 창의 '일반 작업으로 바꾸기'로 만들 수 있습니다."],
  ['근무일', '주말, 공휴일, 회사 휴일을 뺀 날입니다. 일정은 모두 근무일로 셉니다.'],
  ['처음 계획', '프로세스를 만들 때의 일정입니다. 지금 일정과 비교해 얼마나 늦었는지 봅니다.'],
]);

/** What a newcomer needs first: how the screen is laid out, how cards move, what the words mean, the AI, and the shortcuts. */
export function HelpDialog({ onClose }: { onClose: () => void }) {
  const aiEnabled = useAiEnabled();
  return (
    <Dialog label={tr("도움말")} className="side-panel help-dialog" onClose={onClose}>
      <h2><CircleQuestionMark size={18} aria-hidden="true" />{tr("도움말")}</h2>
      <TutorialStart onClose={onClose} />
      <h3>{tr("화면")}</h3>
      <p>{tr("왼쪽은 보드, 오른쪽은 연 카드나 요약입니다. 가운데 띠의 버튼은 어디에 붙어 있는지로 무엇의 것인지 알 수 있습니다.")}</p>
      <ul className="help-strip">
        <li><span data-side="left"><Plus size={16} /></span><div><b>{tr("왼쪽에 붙은 것: 보드")}</b>{tr(" 누가 봐도 같습니다. 작업 추가, 보드 메뉴, 프로세스, 주간 보고, 맨 아래 휴지통")}</div></li>
        <li><span><Sparkles size={16} /></span><div><b>{tr("둥근 것: 나")}</b>{tr(" 보는 사람마다 다릅니다. ")}{aiEnabled ? tr("AI 요약과 묻기, 내가 맡긴 일 ") : tr("내가 맡긴 일 ")}<Send size={12} /></div></li>
        <li><span data-side="right"><RotateCcwClock size={16} /></span><div><b>{tr("오른쪽에 붙은 것: 카드")}</b>{tr(" 카드를 열면 나옵니다. 본문 버전 기록, 담당 이력, 카드 안의 위치로 가는 버튼")}</div></li>
      </ul>
      <p className="muted">{tr("버튼에 마우스를 올리면 이름이 나옵니다. 띠를 끌면 너비가 바뀌고, 띠의 양쪽 선을 누르면 한쪽 화면을 접습니다. 프로세스 틀 화면도 같아서, 왼쪽은 틀, 오른쪽은 단계 추가입니다.")}</p>
      <p className="muted">{tr("로고 왼쪽의 ")}<Grip size={12} />{tr("(즐겨찾기)에는 회사의 다른 시스템 링크가 있고, 누르면 새 창에서 열립니다. 슈퍼관리자가 넣은 것은 팀 전체가, 서브관리자가 넣은 것은 그 사람과 그 사람이 데려온 사람이 봅니다.")}</p>

      <h3>{tr("카드")}</h3>
      <ul className="help-list">
        <li>{tr("다른 컬럼으로 끌면 상태가 바뀌고, 같은 컬럼 안에서 끌면 순서가 바뀝니다. 휴지통에 끌어다 놓으면 삭제합니다.")}</li>
        <li>{tr("지운 카드는 30일 동안 보드 메뉴의 '지운 카드'에 남아, 지운 사람이나 보드 오너가 하위 작업, 댓글, 첨부파일과 함께 되살릴 수 있습니다.")}</li>
        <li>{tr("완료 컬럼에는 2주 안에 완료한 카드만 보입니다. 그보다 전에 완료한 카드는 컬럼 맨 아래 버튼을 누르면 보이고, 검색과 보고에는 그대로 나옵니다.")}</li>
        <li>{tr("하위 작업은 상위 카드 밑에 붙어 다닙니다. 앞의 상태를 고르거나 다른 컬럼으로 끌면 상태만 바뀌고, 휴지통에 끌어다 놓으면 그 하위 작업만 삭제합니다.")}</li>
        <li>{tr("내 보드는 나만 보는 보드입니다. 다른 보드에서 나에게 맡겨진 카드도 함께 모여 보입니다.")}</li>
      </ul>

      <h3>{tr("프로세스")}</h3>
      <dl className="help-words">
        {WORDS.map(([word, meaning]) => (
          <div key={word}>
            <dt>{word === '선행 단계' ? <>{word} <span className="waiting-mark"><Lock size={12} />{tr(" 대기")}</span></> : word}</dt>
            <dd>{aiEnabled ? meaning : meaning.replace(tr(", AI에게 단계를 그려 달라고 할 수도 있습니다."), '.')}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">{tr("흐름도와 일정에서 단계를 끌어 순서나 날짜를 바꾸고, 휴지통에 끌어다 놓아 지웁니다.")}</p>

      {aiEnabled && <><h3>AI</h3>
      <ul className="help-list">
        <li><b>{tr("요약과 묻기")}</b>{tr(" 보드의 AI 요약 아래에서 그 보드의 카드에 대해 물어볼 수 있습니다. 보드의 카드에서만 찾아 답합니다.")}</li>
        <li><b>{tr("본문에 쓰기")}</b>{tr(" 본문에서 ")}<kbd>@@</kbd>{tr(" 뒤에 부탁을 쓰고 Enter를 누르면 AI가 그 자리에 씁니다. ")}<kbd>@@</kbd>{tr("만 치면 글, 체크리스트, 다이어그램, 차트 가운데 고를 수 있습니다. 글을 선택하고 쓰면 그 부분을 고쳐 쓰고, '깊게'를 고르면 충분히 생각하고 씁니다.")}</li>
        <li><b>{tr("본문 정리")}</b>{tr(" 카드를 열고 띠의 지팡이 버튼을 누르면 AI가 본문 전체의 오탈자를 고치고 제목, 표, 차트, 순서도로 정리합니다. 되돌리기 한 번으로 원래대로 돌아갑니다.")}</li>
        <li><b>{tr("댓글에서 부르기")}</b>{tr(" 댓글에서 ")}<kbd>@</kbd>{tr("로 AI 에이전트를 부르면 댓글로 답합니다.")}</li>
        <li><b>{tr("보드 지침서")}</b>{tr(" 보드 메뉴에 있습니다. 그 보드에서 일하는 방식을 AI가 카드에서 정리한 글로, 고쳐 쓸 수 있고 AI가 그 보드를 도울 때 참고합니다.")}</li>
        <li><b>{tr("라벨")}</b>{tr(" 아무도 라벨을 붙이지 않은 새 카드에는 AI가 그 보드의 라벨 가운데서 붙입니다.")}</li>
      </ul></>}

      <h3>{tr("쓰기와 단축키")}</h3>
      <ul className="help-list">
        <li>{tr("본문과 댓글에서 ")}<kbd>@</kbd>{tr(" 뒤에 이름을 쓰면 그 사람에게 알림이 갑니다.")}</li>
        <li><kbd>{IS_MAC ? '⌘ K' : 'Ctrl K'}</kbd>{tr(" 검색. 오른쪽에서 검색 화면이 열립니다. 왼쪽의 필터로 좁히고, 담당자와 보드는 눌러서 이름을 입력해 찾습니다.")}</li>
        <li>{tr("위쪽의 보드 이름을 누르고 바로 입력하면 보드를 찾습니다. 화살표로 고르고 ")}<kbd>Enter</kbd>{tr("로 엽니다.")}</li>
        <li>{tr("본문 서식의 팔레트 버튼으로 글자 색과 글자 배경을, 표 안에서는 셀 배경도 바꿉니다.")}</li>
        <li>{tr("페이지를 열고 처음 ")}<kbd>Tab</kbd>{tr("을 누르면 '본문 바로가기'가 나옵니다. ")}<kbd>Enter</kbd>{tr("를 누르면 위쪽 막대를 건너뛰어 첫 카드로 갑니다.")}</li>
        <li>{tr("계정 설정 › 화면의 '알림 메일'을 켜면 평일 아침 9시에 읽지 않은 알림을 메일로 받습니다. 서버에 메일 설정이 있을 때만 보입니다.")}</li>
        <li><kbd>Esc</kbd>{tr(" 열린 것을 닫거나 한 단계 돌아가기")}</li>
        <li>{tr("내 계정의 2단계 인증을 켜면 로그인할 때 휴대폰 인증 앱(Google Authenticator 등)의 6자리 코드도 입력합니다.")}</li>
        <li>{tr("댓글은 ")}<kbd>Enter</kbd>{tr("로 올리고 ")}<kbd>Shift Enter</kbd>{tr("로 줄을 바꿉니다.")}</li>
      </ul>
    </Dialog>
  );
}

/** Starting the tutorial, again or where it was left, or how far it is. */
function TutorialStart({ onClose }: { onClose: () => void }) {
  const aiEnabled = useAiEnabled();
  const t = useTutorial().data;
  const action = useAction();
  if (!t) return null;
  const done = t.missions.filter((m) => m.isDone).length;
  const start = () =>
    action.mutate(
      { method: 'PUT', path: '/tutorial', body: { state: 'on' } },
      {
        onSuccess: (made) => {
          onClose();
          navigate(`/b/${(made as unknown as Tutorial).boardId}`);
        },
      },
    );
  return (
    <div className="help-tutorial">
      <GraduationCap size={18} />
      <div>
        <b>{tr("튜토리얼")}</b>
        <p className="muted">
          {t.state === 'on'
            ? tr("하는 중입니다({0}/{1}). 위쪽 막대의 미션을 따라 하면, 할 곳이 깜빡입니다.", { 0: done, 1: t.missions.length })
            : (aiEnabled ? tr("나만 보는 시작하기 보드에서 미션을 하나씩 해 보며 카드 만들기부터 AI까지 주요 기능을 익힙니다.") : tr("나만 보는 시작하기 보드에서 미션을 하나씩 해 보며 주요 기능을 익힙니다."))}
        </p>
      </div>
      {t.state !== 'on' && (
        <button className="button" onClick={start}>
          {t.state === 'later' && t.boardId !== null ? tr("이어서 하기") : t.state === 'done' ? tr("처음부터 다시") : tr("시작하기")}
        </button>
      )}
    </div>
  );
}
