import { t as tr, messages } from './i18n.ts';
import { BookOpen, ChevronRight, CircleQuestionMark, GraduationCap, MessageCircleQuestionMark, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Tutorial } from '../../shared/tutorial.ts';
import type { Card, HelpSource, Role } from '../../shared/types.ts';
import { clean } from '../../shared/summaryText.ts';
import { useAction, useAiEnabled, useBoard, useBoards, useTutorial } from './api.ts';
import { askAi } from './livenote/client.ts';
import { EnabledTalkForm } from './ProcessChat.tsx';
import { navigate } from './router.ts';
import { Dialog } from './ui.tsx';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const EXAMPLES = messages(['카드를 다른 보드로 옮기려면?', '알림이 오지 않아요', '2단계 인증은 어떻게 켜나요?']);
/** Turns that the AI is told again, besides the question. */
const KEPT = 6;
const NOT_FOUND = tr("사용법에서 이 질문에 맞는 페이지를 찾지 못했습니다. 기능이나 화면의 이름을 넣어 다시 물어보거나, 아래 목차에서 찾아보세요.");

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

interface HelpTurn {
  role: 'me' | 'ai';
  text: string;
  at: string;
  /** The pages of the manual that an answer is from. */
  sources?: HelpSource[];
  /** Who does what it is about, where the one who asked does not. */
  onlyFor?: Role[];
  /** What the AI took the question to mean, where it named the thing otherwise than the manual. */
  understood?: string;
}

/** Where only admins do what was asked: whom to ask, as the AI is not relied on to say it. */
const limitOf = (roles: Role[]) => (roles.includes('admin') ? tr("서브관리자와 슈퍼관리자가 하는 일입니다. 필요하면 관리자에게 부탁하세요.") : tr("슈퍼관리자가 하는 일입니다. 필요하면 슈퍼관리자에게 부탁하세요."));

/**
 * 도움말: the tutorial, questions about Mira Task that the AI answers from its manual, and the contents of the manual,
 * which are there to look in also where the AI is not.
 */
export function HelpDialog({ onClose }: { onClose: () => void }) {
  const manual = (useBoards().data ?? []).find((b) => b.isManual);
  const open = (path: string) => {
    onClose();
    navigate(path);
  };
  return (
    <Dialog label={tr("도움말")} className="side-panel help-dialog" onClose={onClose}>
      <h2><CircleQuestionMark size={18} aria-hidden="true" />{tr("도움말")}</h2>
      <TutorialStart onClose={onClose} />
      {manual && <HelpChat onOpen={open} />}
      {manual && <Contents boardId={manual.id} onOpen={open} />}

      <h3>{tr("단축키")}</h3>
      <ul className="help-list">
        <li><kbd>{IS_MAC ? '⌘ K' : 'Ctrl K'}</kbd>{tr(" 검색. 오른쪽에서 검색 화면이 열립니다. 왼쪽의 필터로 좁히고, 담당자와 보드는 눌러서 이름을 입력해 찾습니다.")}</li>
        <li>{tr("위쪽의 보드 이름을 누르고 바로 입력하면 보드를 찾습니다. 화살표로 고르고 ")}<kbd>Enter</kbd>{tr("로 엽니다.")}</li>
        <li><kbd>Esc</kbd>{tr(" 열린 것을 닫거나 한 단계 돌아가기")}</li>
        <li>{tr("댓글은 ")}<kbd>Enter</kbd>{tr("로 올리고 ")}<kbd>Shift Enter</kbd>{tr("로 줄을 바꿉니다.")}</li>
      </ul>
    </Dialog>
  );
}

/** Questions about Mira Task, kept only while 도움말 is open: one asks there now and again, of something else each time. */
function HelpChat({ onOpen }: { onOpen: (path: string) => void }) {
  const enabled = useAiEnabled('chat');
  const [turns, setTurns] = useState<HelpTurn[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => { if (turns.length || draft) end.current?.scrollIntoView({ block: 'nearest' }); }, [turns.length, draft]);
  if (!enabled) return null;

  const send = async (question: string) => {
    if (running.current) return;
    const before = turns;
    const stop = new AbortController();
    running.current = stop;
    setError(null);
    setTurns([...before, { role: 'me', text: question, at: new Date().toISOString() }]);
    setDraft('');
    let text = '';
    let sources: HelpSource[] = [];
    let notFound = false;
    let onlyFor: Role[] | undefined;
    let understood: string | undefined;
    const answered = (said: string, found = sources) => setTurns((t) => [...t, { role: 'ai', at: new Date().toISOString(), ...tidy(said, found, onlyFor, understood) }]);
    try {
      await askAi(
        { question, turns: before.slice(-KEPT).map(({ role, text, at }) => ({ role, text, at })) },
        { thought: () => {}, text: (part) => { text += part; setDraft(clean(text)); }, cut: () => {}, sources: (found) => { sources = found.sources; notFound = !!found.notFound; onlyFor = found.onlyFor; understood = found.understood; } },
        stop.signal,
        '/api/ai/help',
      );
      if (notFound) return answered(NOT_FOUND, []);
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

  return (
    <section className="talk help-talk" aria-label={tr("AI에게 묻기")} aria-live="polite">
      <h3><MessageCircleQuestionMark size={16} />{tr("AI에게 묻기")}</h3>
      {!turns.length && (
        <>
          <p className="muted">{tr("Mira Task 사용법에서 찾아 답하고, 찾은 페이지를 아래에 붙입니다.")}</p>
          <div className="talk-examples">
            {EXAMPLES.map((e) => <button key={e} className="button small" disabled={chat.isBusy} onClick={() => chat.send(e)}>{e}</button>)}
          </div>
        </>
      )}
      {turns.map((t, i) => (t.role === 'me'
        ? <p key={i} className="turn" data-role="me">{t.text}</p>
        : (
          <div key={i} className="answer">
            {t.understood && <p className="help-understood" role="note">{tr("이렇게 이해했습니다: {0}", { 0: t.understood })}</p>}
            {t.onlyFor && <p className="help-limit" role="note">{limitOf(t.onlyFor)}</p>}
            <p className="turn" data-role="ai">{t.text}</p>
            {!!t.sources?.length && (
              <ul className="help-sources" aria-label={tr("찾은 페이지")}>
                {t.sources.map((s) => (
                  <li key={s.title}>
                    {s.path ? <button className="link" onClick={() => onOpen(s.path!)}><BookOpen size={12} />{s.title}</button> : <span><BookOpen size={12} />{s.title}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )))}
      {chat.isBusy && (
        <p className="turn" data-role="ai" aria-busy="true">
          {draft}
          <span className="caret" role="status" aria-label={tr("쓰는 중")} />
        </p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div ref={end} />
      <EnabledTalkForm chat={chat} placeholder={tr("예: 보드를 다른 사람과 같이 쓰려면?")} />
    </section>
  );
}

/** The contents of the manual: its chapters with their pages, and their titles to find. */
function Contents({ boardId, onOpen }: { boardId: number; onOpen: (path: string) => void }) {
  const pages = useBoard(boardId).data?.cards;
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<number | null>(null);
  const tree = useMemo(() => {
    const all = (pages ?? []).toSorted((a, b) => (a.pagePosition ?? 0) - (b.pagePosition ?? 0));
    return all.filter((c) => !c.pageParentId).map((chapter) => ({ chapter, pages: all.filter((c) => c.pageParentId === chapter.id) }));
  }, [pages]);
  if (!pages) return null;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (c: Card) => words.every((w) => c.title.toLowerCase().includes(w));
  const link = (c: Card) => (
    <button className="link" onClick={() => onOpen(`/b/${boardId}/${c.number}`)}>{c.title}</button>
  );
  return (
    <section className="help-contents" aria-label={tr("사용법 목차")}>
      <h3><BookOpen size={16} />{tr("사용법 목차")}</h3>
      <label className="help-find">
        <Search size={14} aria-hidden="true" />
        <input type="search" placeholder={tr("페이지 제목 찾기")} aria-label={tr("페이지 제목 찾기")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {words.length ? (
        <ul className="help-pages">
          {tree.flatMap(({ chapter, pages }) => [chapter, ...pages]).filter(fits).map((c) => <li key={c.id}>{link(c)}</li>)}
          {!tree.some(({ chapter, pages }) => [chapter, ...pages].some(fits)) && <li className="muted">{tr("맞는 페이지가 없습니다.")}</li>}
        </ul>
      ) : (
        <ul className="help-chapters">
          {tree.map(({ chapter, pages }) => (
            <li key={chapter.id} data-open={opened === chapter.id || undefined}>
              <button className="help-chapter" aria-expanded={opened === chapter.id} onClick={() => setOpened(opened === chapter.id ? null : chapter.id)}>
                <ChevronRight size={14} aria-hidden="true" />{chapter.title}
              </button>
              {opened === chapter.id && (
                <ul className="help-pages">
                  <li><button className="link" onClick={() => onOpen(`/b/${boardId}/${chapter.number}`)}>{tr("이 장 소개")}</button></li>
                  {pages.map((p) => <li key={p.id}>{link(p)}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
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
