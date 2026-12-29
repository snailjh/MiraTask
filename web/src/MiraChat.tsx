import { t as tr, messages } from './i18n.ts';
import { BookOpen, LinkHorizontal, MessageSquarePlus } from 'lucide-react';
import { getLanguage } from './i18n.ts';
import { MiraFace } from './DirectChat.tsx';
import { useEffect, useRef, useState } from 'react';
import type { BoardItem, HelpFound, HelpSource, Role, User } from '../../shared/types.ts';
import { screenOf as placeScreen, type UiPlaceKey, type UiScreenKey } from '../../shared/uiWorld.ts';
import { clean } from '../../shared/summaryText.ts';
import { useAiEnabled, useBoards } from './api.ts';
import { WorkAnswer, WorkDraft } from './BoardChat.tsx';
import { setHelpTurns, useHelpTurns } from './helpStore.ts';
import { askAi } from './livenote/client.ts';
import { pointTo } from './helpPlaces.ts';
import { EnabledTalkForm } from './ProcessChat.tsx';
import { linkTo, navigate, useRoute } from './router.ts';

const EXAMPLES = messages(['카드 만들려면?', '카드를 다른 보드로 옮기려면?', '보드를 다른 사람과 같이 쓰려면?', '알림이 오지 않아요', '2단계 인증은 어떻게 켜나요?']);
const WORK_EXAMPLES = messages(['마감이 지난 일은?']);
/** Turns that the AI is told again, besides the question. */
const KEPT = 6;
const NOT_FOUND = tr("사용법에서 이 질문에 맞는 페이지를 찾지 못했습니다. 기능이나 화면의 이름을 넣어 다시 물어보거나, 사용법 보드에서 찾아보세요.");

/**
 * An answer without what the pages under it say again: a small model names its sources at the end, told not to or not.
 * One where the manual does not say has no pages under it, nor whom to ask, as those found are not what it is about.
 */
const tidy = (text: string, sources: HelpSource[], onlyFor?: Role[], understood?: string) => {
  const lines = text.split('\n');
  const at = lines.findIndex((l, i) => i > 0 && /^\s*(?:[-*(\[]\s*)?(?:근거|출처|참고한 페이지)|^\s*-{3,}\s*$/.test(l));
  const said = (at > 0 ? lines.slice(0, at) : lines).join('\n').trim();
  const isNone = /찾지 못했|찾을 수 없/.test(said.split('\n')[0]);
  return { text: said || text, sources: isNone ? [] : sources, onlyFor: isNone ? undefined : onlyFor, understood: isNone ? undefined : understood };
};

/**
 * Where what was asked is done, where that is not in view: said by the page from the map of the screen, not left to the
 * AI to say, and offered to go to under the answer (GoThere).
 */
const routeOf = (place: UiPlaceKey) => {
  const on = placeScreen(place);
  return on === 'docs' ? tr("지금 화면에는 없습니다. 문서 보드에서 합니다.")
    : on === 'process' ? tr("지금 화면에는 없습니다. 프로세스 보드에서 합니다.")
    : on === 'card' ? tr("지금 화면에는 없습니다. 칸반 보드의 카드를 열어서 합니다.")
    : on === 'kanban' ? tr("지금 화면에는 없습니다. 칸반 보드에서 합니다.")
    : tr("지금 화면에는 없습니다. 보드를 열어서 합니다.");
};

/** Where only admins do what was asked: whom to ask, as the AI is not relied on to say it. */
const limitOf = (roles: Role[]) => (roles.includes('admin') ? tr("서브관리자와 슈퍼관리자가 하는 일입니다. 필요하면 관리자에게 부탁하세요.") : tr("슈퍼관리자가 하는 일입니다. 필요하면 슈퍼관리자에게 부탁하세요."));

/**
 * Mira, in the chat above everyone else, there for all: she answers from the manual how Mira Task is used, showing where
 * to press, and from the cards of the board in view about its work. A page or card that an answer names opens under the
 * chat, the conversation staying, to ask on. Where the AI is not, the manual is read on its board.
 */
export function MiraRoom({ me }: { me: User }) {
  const canAsk = useAiEnabled('chat');
  const manual = (useBoards().data ?? []).find((b) => b.isManual);
  if (canAsk) return <HelpChat me={me} />;
  return (
    <div className="help-turns mira-off">
      <p className="muted">{tr("AI가 꺼져 있어 질문에는 답하지 못합니다.")}</p>
      {manual && <button type="button" className="button" onClick={() => navigate(`/b/${manual.id}`)}><BookOpen size={16} />{tr("사용법 보드 열기")}</button>}
    </div>
  );
}

/**
 * The conversation with Mira, which goes on as one moves from page to page: asked beside a board, the server reads
 * whether the question is about the work on it; elsewhere it is about how Mira Task is used.
 */
function HelpChat({ me }: { me: User }) {
  const turns = useHelpTurns(me.id);
  const route = useRoute();
  const boardId = route.page === 'board' ? route.boardId : null;
  const boards = useBoards().data ?? [];
  // What is in view, on the map of the screen, as it is when an answer comes: the page may have changed meanwhile.
  const inView = useRef<UiScreenKey>('any');
  inView.current = screenOf(route, boards);
  const [draft, setDraft] = useState<{ text: string; boardId: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [turns.length, draft]);

  const send = async (question: string) => {
    if (running.current) return;
    const asked = turns;
    const stop = new AbortController();
    running.current = stop;
    setError(null);
    setHelpTurns((t) => [...t, { role: 'me', text: question, at: new Date().toISOString() }]);
    setDraft({ text: '', boardId: null });
    let text = '';
    let found: HelpFound = { sources: [] };
    const answered = (said: string) => {
      if (found.about === 'work') return setHelpTurns((t) => [...t, { role: 'ai', text: said, at: new Date().toISOString(), about: 'work', boardId: boardId! }]);
      const shown = tidy(said, found.sources, found.onlyFor, found.understood);
      // Where it is done, on the screen as it is now: only for an answer that says how, not one that says it is not there.
      const way = found.place && shown.sources.length ? pointTo(found.place, inView.current) : 'none';
      const go = typeof way === 'object' && found.place ? { screen: way.go, place: found.place } : undefined;
      setHelpTurns((t) => [...t, { role: 'ai', at: new Date().toISOString(), about: 'use', ...shown, pointed: way === 'shown', ...(go && { go }) }]);
    };
    try {
      await askAi(
        { question, turns: asked.slice(-KEPT).map(({ role, text, at }) => ({ role, text, at })), screen: inView.current },
        {
          thought: () => {},
          text: (part) => { text += part; setDraft({ text: clean(text), boardId: found.about === 'work' ? boardId : null }); },
          cut: () => {},
          sources: (said) => { found = said; },
        },
        stop.signal,
        boardId ? `/api/boards/${boardId}/ask` : '/api/ai/help',
      );
      if (found.notFound) return answered(NOT_FOUND);
      if (!clean(text)) throw new Error(tr("AI의 답이 비어 있습니다. 다시 물어봐 주세요."));
      answered(clean(text));
    } catch (e) {
      if (stop.signal.aborted) { if (clean(text)) answered(`${clean(text)} …`); }
      else setError((e as Error).message);
    } finally {
      running.current = null;
      setDraft(null);
    }
  };
  const chat = { isBusy: draft !== null, send: (q: string) => void send(q), stop: () => running.current?.abort() };
  const startOver = () => {
    running.current?.abort();
    setError(null);
    setHelpTurns([]);
  };

  return (
    <section className="talk help-talk" aria-label={tr("AI에게 묻기")} aria-live="polite">
      <div className="help-turns">
      {!turns.length && (
        <div className="talk-examples">
          {(boardId ? [...WORK_EXAMPLES, ...EXAMPLES.slice(0, 4)] : EXAMPLES).map((e) => <button key={e} className="button small" disabled={chat.isBusy} onClick={() => chat.send(e)}>{e}</button>)}
        </div>
      )}
      {turns.map((t, i) => (t.role === 'me'
        ? <div key={i} className="mira-line" data-mine><p className="turn" data-role="me">{t.text}</p><Said at={t.at} /></div>
        : (
          <div key={i} className="mira-line">
            <MiraFace size={28} />
            <div className="mira-line-body">
              {t.about === 'work' && t.boardId
                ? <WorkAnswer text={t.text} question={turns[i - 1]?.role === 'me' ? turns[i - 1].text : ''} boardId={t.boardId} />
                : (
                  <div className="answer">
                    {t.understood && <p className="help-understood" role="note">{tr("이렇게 이해했습니다: {0}", { 0: t.understood })}</p>}
                    {t.onlyFor && <p className="help-limit" role="note">{limitOf(t.onlyFor)}</p>}
                    {t.pointed && <p className="help-point" role="note">{tr("반짝이는 곳을 누르세요.")}</p>}
                    {t.go && !t.pointed && <p className="help-route" role="note">{routeOf(t.go.place)}</p>}
                    <p className="turn" data-role="ai">{t.text}</p>
                    {/* Gone once there and blinking: the way is then on the screen itself. */}
                    {t.go && !t.pointed && <GoThere go={t.go} boards={boards} onArrived={(at) => setHelpTurns((all) => all.map((one) => (one === t ? { ...one, pointed: at === 'shown' } : one)))} />}
                    {/* The pages she found, as a page is shared in the chat: opened behind it, the conversation staying. */}
                    {!!t.sources?.length && (
                      <ul className="help-sources" aria-label={tr("찾은 페이지")}>
                        {t.sources.map((s) => (
                          <li key={s.title}>
                            {s.path ? <a className="direct-chat-page" {...linkTo(s.path)}><LinkHorizontal size={14} />{s.title}</a> : <span className="direct-chat-page"><BookOpen size={14} />{s.title}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              <Said at={t.at} />
            </div>
          </div>
        )))}
      {draft && (
        <div className="mira-line">
          <MiraFace size={28} />
          <p className="turn" data-role="ai" aria-busy="true">
            {draft.boardId ? <WorkDraft text={draft.text} boardId={draft.boardId} /> : draft.text}
            <span className="caret" role="status" aria-label={tr("쓰는 중")} />
          </p>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div ref={end} />
      </div>
      <EnabledTalkForm chat={chat} placeholder={boardId ? tr("예: 마감이 지난 일은? 보드를 다른 사람과 같이 쓰려면?") : tr("예: 보드를 다른 사람과 같이 쓰려면?")}>
        <button type="button" className="quiet new-talk" title={tr("지금 대화를 지우고 새로 시작")} disabled={!turns.length && !chat.isBusy} onClick={startOver}>
          <MessageSquarePlus size={16} />{tr(" 새 대화")}</button>
      </EnabledTalkForm>
    </section>
  );
}

/** When it was said, under it, as in the chat with people. */
const Said = ({ at }: { at: string }) => <time dateTime={at}>{new Date(at).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' })}</time>;

/** What is in view, on the map of the screen (shared/uiWorld.ts): the kind of the board open, and a card open on it. */
function screenOf(route: ReturnType<typeof useRoute>, boards: BoardItem[]): UiScreenKey {
  if (route.page !== 'board') return 'any';
  const board = boards.find((b) => b.id === route.boardId);
  if (board?.kind === 'docs') return 'docs';
  if (route.cardNumber) return 'card';
  return board?.isProcess ? 'process' : 'kanban';
}

/**
 * The board to go to for a screen not in view: of the kind it is, one's own 내 작업 first where it is of that kind,
 * and for what is done on a card, one with cards on it.
 */
function boardFor(screen: UiScreenKey, place: UiPlaceKey, boards: BoardItem[]): BoardItem | undefined {
  const open = boards.filter((b) => !b.closedAt && !b.isManual);
  const kanban = open.filter((b) => b.kind !== 'docs').toSorted((a, b) => Number(b.isPersonal) - Number(a.isPersonal));
  if (screen === 'docs') return open.find((b) => b.kind === 'docs');
  if (screen === 'process') return open.find((b) => b.isProcess);
  if (screen === 'card' || placeScreen(place) === 'card') return kanban.find((b) => b.cards > 0);
  return kanban[0];
}

/**
 * Where what was asked is done on another screen: the one who asked goes there by pressing, not Mira by herself, so
 * that the page under them does not change while they are on it; there the way blinks, the conversation staying.
 */
function GoThere({ go, boards, onArrived }: { go: { screen: UiScreenKey; place: UiPlaceKey }; boards: BoardItem[]; onArrived: (at: 'shown' | 'none') => void }) {
  const board = boardFor(go.screen, go.place, boards);
  if (!board) return <p className="help-limit" role="note">{go.screen === 'docs' ? tr("문서 보드가 없어 보여 드릴 수 없습니다.") : go.screen === 'process' ? tr("프로세스 보드가 없어 보여 드릴 수 없습니다.") : tr("카드가 있는 보드가 없어 보여 드릴 수 없습니다.")}</p>;
  const name = board.isPersonal ? tr("내 작업") : board.name;
  const goThere = () => {
    navigate(`/b/${board.id}`);
    // Shown once the board is there: what is in view is told by the page, as the map of the screen says it.
    const since = Date.now();
    const look = setInterval(() => {
      const now: UiScreenKey = go.screen === 'docs' ? 'docs' : board.isProcess ? 'process' : 'kanban';
      const at = document.querySelector('.strip') ? pointTo(go.place, now) : 'none';
      if (at === 'shown' || Date.now() - since > 6000) {
        clearInterval(look);
        onArrived(at === 'shown' ? 'shown' : 'none');
      }
    }, 200);
  };
  return <button type="button" className="button small help-go" onClick={goThere}><LinkHorizontal size={14} />{tr("{0} 열고 보여 주기", { 0: name })}</button>;
}

