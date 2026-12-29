import { t as tr, messages } from './i18n.ts';
import { BookOpen, GraduationCap, X } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Tutorial } from '../../shared/tutorial.ts';
import type { HelpPlace, HelpSource, Role } from '../../shared/types.ts';
import { clean } from '../../shared/summaryText.ts';
import { useAction, useAiEnabled, useBoards, useTutorial } from './api.ts';
import { askAi } from './livenote/client.ts';
import { pointTo } from './helpPlaces.ts';
import { EnabledTalkForm } from './ProcessChat.tsx';
import { navigate } from './router.ts';

const EXAMPLES = messages(['카드를 다른 보드로 옮기려면?', '알림이 오지 않아요', '2단계 인증은 어떻게 켜나요?']);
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
  /** The place on the screen to begin was made to blink. */
  pointed?: boolean;
}

/** Where only admins do what was asked: whom to ask, as the AI is not relied on to say it. */
const limitOf = (roles: Role[]) => (roles.includes('admin') ? tr("서브관리자와 슈퍼관리자가 하는 일입니다. 필요하면 관리자에게 부탁하세요.") : tr("슈퍼관리자가 하는 일입니다. 필요하면 슈퍼관리자에게 부탁하세요."));

/**
 * Mira on the strip, opened: the tutorial, and questions about Mira Task that the AI answers from its manual, kept while
 * she is open. Where the AI is not, the manual is read on its board. `onBusy` and `onPointed` let her face follow the answer.
 */
export function MiraChat({ at, onClose, onBusy, onPointed }: { at: CSSProperties; onClose: () => void; onBusy: (busy: boolean) => void; onPointed: () => void }) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    addEventListener('keydown', close);
    return () => removeEventListener('keydown', close);
  }, [onClose]);
  const canAsk = useAiEnabled('chat');
  const manual = (useBoards().data ?? []).find((b) => b.isManual);
  const open = (path: string) => {
    onClose();
    navigate(path);
  };
  return (
    <section className="mira-chat" role="dialog" aria-label={tr("미라에게 묻기")} style={at}>
      <header>
        <b>{tr("미라")}</b>
        <span className="muted">{canAsk ? tr("하고 싶은 일을 말해 주세요. 어디를 누르면 되는지 알려 드릴게요.") : tr("AI가 꺼져 있어 질문에는 답하지 못합니다.")}</span>
        <button type="button" className="icon-button" aria-label={tr("닫기")} onClick={onClose}><X size={16} /></button>
      </header>
      {canAsk ? <HelpChat onOpen={open} onBusy={onBusy} onPointed={onPointed} before={<TutorialStart onClose={onClose} />} /> : (
        <div className="help-turns">
          <TutorialStart onClose={onClose} />
          {manual && <button type="button" className="button" onClick={() => open(`/b/${manual.id}`)}><BookOpen size={16} />{tr("사용법 보드 열기")}</button>}
        </div>
      )}
    </section>
  );
}

/**
 * Questions about Mira Task, kept only while Mira is open: one asks her now and again, of something else each time.
 * `before` is shown above the examples, before the first question.
 */
function HelpChat({ onOpen, onBusy, onPointed, before }: { onOpen: (path: string) => void; onBusy?: (busy: boolean) => void; onPointed?: () => void; before?: ReactNode }) {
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
    let place: HelpPlace | undefined;
    const answered = (said: string, found = sources) => {
      const shown = tidy(said, found, onlyFor, understood);
      // Where it begins, on the screen as it is now: only for an answer that says how, not one that says it is not there.
      const pointed = !!place && !!shown.sources.length && pointTo(place);
      if (pointed) onPointed?.();
      setTurns((t) => [...t, { role: 'ai', at: new Date().toISOString(), ...shown, pointed }]);
    };
    onBusy?.(true);
    try {
      await askAi(
        { question, turns: before.slice(-KEPT).map(({ role, text, at }) => ({ role, text, at })) },
        { thought: () => {}, text: (part) => { text += part; setDraft(clean(text)); }, cut: () => {}, sources: (found) => { sources = found.sources; notFound = !!found.notFound; onlyFor = found.onlyFor; understood = found.understood; place = found.place; } },
        stop.signal,
        '/api/ai/help',
      );
      if (notFound) { place = undefined; return answered(NOT_FOUND, []); }
      if (!clean(text)) throw new Error(tr("AI의 답이 비어 있습니다. 다시 물어봐 주세요."));
      answered(clean(text));
    } catch (e) {
      if (stop.signal.aborted) { if (clean(text)) answered(`${clean(text)} …`); }
      else setError((e as Error).message);
    } finally {
      running.current = null;
      setDraft(null);
      onBusy?.(false);
    }
  };
  const chat = { isBusy: draft !== null, send: (q: string) => void send(q), stop: () => running.current?.abort() };

  return (
    <section className="talk help-talk" aria-label={tr("AI에게 묻기")} aria-live="polite">
      <div className="help-turns">
      {!turns.length && (
        <>
          {before}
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
            {t.pointed && <p className="help-point" role="note">{tr("반짝이는 곳을 누르세요.")}</p>}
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
      </div>
      <EnabledTalkForm chat={chat} placeholder={tr("예: 보드를 다른 사람과 같이 쓰려면?")} />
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
