import { t as tr, messages } from './i18n.ts';
import { BookOpen, LinkHorizontal, MessageSquarePlus } from 'lucide-react';
import { getLanguage } from './i18n.ts';
import { MiraFace } from './DirectChat.tsx';
import { useEffect, useRef, useState } from 'react';
import type { HelpFound, HelpSource, Role, User } from '../../shared/types.ts';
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
      const pointed = !!found.place && !!shown.sources.length && pointTo(found.place);
      setHelpTurns((t) => [...t, { role: 'ai', at: new Date().toISOString(), about: 'use', ...shown, pointed }]);
    };
    try {
      await askAi(
        { question, turns: asked.slice(-KEPT).map(({ role, text, at }) => ({ role, text, at })) },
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
                    <p className="turn" data-role="ai">{t.text}</p>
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
