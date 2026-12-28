import { getLanguage, t as tr, messages } from './i18n.ts';
import { ChevronDown, Languages, LoaderCircle, Megaphone, OctagonAlert, TriangleAlert, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ANNOUNCEMENT_LEVELS, type Announcement, type AnnouncementLevel } from '../../shared/types.ts';
import { api, queryClient, useAction, useAiEnabled, useMe } from './api.ts';
import { useContentTranslation } from './ContentTranslation.tsx';
import { formatTime } from './format.ts';
import { ConfirmButton } from './ui.tsx';

export const levelNames = () => messages({ info: '안내', warning: '주의', urgent: '긴급' } satisfies Record<AnnouncementLevel, string>);
const ICONS = { info: Megaphone, warning: TriangleAlert, urgent: OctagonAlert } satisfies Record<AnnouncementLevel, unknown>;

/** Addresses in what the 슈퍼관리자 wrote become links, which open in a tab of their own. */
export function withLinks(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s<>"')\]]+)/g).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part,
  );
}

/** Till its time is over, after which it goes without a word from the server. */
function useIsOver(until: string | null) {
  const [isOver, setOver] = useState(() => !!until && Date.parse(until) <= Date.now());
  useEffect(() => {
    setOver(!!until && Date.parse(until) <= Date.now());
    if (!until) return;
    const left = Date.parse(until) - Date.now();
    // Timers cannot wait more than about 24 days.
    if (left <= 0 || left > 2 ** 31 - 1) return;
    const timer = setTimeout(() => setOver(true), left);
    return () => clearTimeout(timer);
  }, [until]);
  return isOver;
}

/** How fast the text of a notice flows, in pixels a second: slow enough to read, the same on any screen. */
const SPEED = 70;

/**
 * One line that comes in on the right and goes out on the left. Its first pass starts with the text at the left edge,
 * so that it is read at once instead of a band that is empty for a while. It stops under the pointer and for the
 * keyboard, and stands still for who asked their computer for less motion.
 */
function Marquee({ text, title }: { text: string; title?: string }) {
  const track = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el?.parentElement) return;
    const measure = () => {
      const band = el.parentElement!.clientWidth;
      const all = el.offsetWidth; // the band's width before the text, and the text
      if (!band || !all) return;
      const time = all / SPEED;
      el.style.setProperty('--marquee-time', `${time}s`);
      el.style.setProperty('--marquee-delay', `${-time * (band / all)}s`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el.parentElement);
    return () => watch.disconnect();
  }, [text]);
  return (
    <p className="announcement-text marquee" title={title}>
      <span ref={track} className="marquee-track">{withLinks(text.replace(/\s*\n\s*/g, ' · '))}</span>
    </p>
  );
}

/**
 * Whether a notice may be in another language than the page. Korean and Japanese are told by their letters, so that a
 * team that writes in its own language sees no button on every notice; the others are not told apart.
 */
const looksForeign = (text: string, language = getLanguage()) =>
  language === 'ko' ? !/[가-힣]/.test(text) : language === 'ja' ? !/[\u3040-\u30ff]/.test(text) : true;

/**
 * The notice of the 슈퍼관리자, under the top bar or over the login. Each person closes it for themselves, on every
 * computer of theirs; an urgent one stays as a line that opens again. `isPreview`: as the 슈퍼관리자 writes it.
 * Logged in, it is translated by the AI, as everything is for who turned that on, or when they ask for it.
 */
export function AnnouncementBar({ announcement: a, isLoggedIn, isPreview }: { announcement: Announcement; isLoggedIn: boolean; isPreview?: boolean }) {
  const isOver = useIsOver(a.until);
  /** Closed here before the server has it, or on the login page, where nobody is to remember it for. */
  const [closedHere, setClosedHere] = useState<number | null>(null);
  const [isOpened, setOpened] = useState(false);
  const [asked, setAsked] = useState<number | null>(null);
  const [isOriginal, setOriginal] = useState(false);
  useEffect(() => setOpened(false), [a.version]);
  const canTranslate = useAiEnabled('translation') && isLoggedIn && !isPreview;
  const translation = useContentTranslation('announcement', a.version, a.text, canTranslate, asked === a.version);
  if (isOver && !isPreview) return null;
  const isClosed = !isPreview && (a.isClosed || closedHere === a.version);
  if (isClosed && a.level !== 'urgent') return null;
  const Icon = ICONS[a.level];
  const close = () => {
    setClosedHere(a.version);
    setOpened(false);
    if (isLoggedIn) void api('POST', '/announcement/close', { version: a.version }).then(() => queryClient.invalidateQueries({ queryKey: ['me'] }));
  };
  const isFolded = isClosed && !isOpened;
  const text = isOriginal ? a.text : translation.content;
  return (
    <div className={`announcement ${a.level}${isFolded ? ' folded' : ''}`} role={a.level === 'urgent' && !isFolded ? 'alert' : 'status'} aria-label={tr("공지")}>
      <Icon size={16} aria-hidden />
      <span className="announcement-level">{levelNames()[a.level]}</span>
      {a.marquee && !isFolded ? (
        <Marquee text={text} title={translation.translated && !isOriginal ? a.text : undefined} />
      ) : (
        <p className="announcement-text" title={translation.translated && !isOriginal ? a.text : undefined}>{withLinks(text)}</p>
      )}
      {!isFolded && canTranslate && (
        <span className="announcement-translation">
          {translation.pending ? (
            <span role="status"><LoaderCircle size={12} className="spin" aria-hidden />{tr("번역 중")}</span>
          ) : translation.failed ? (
            <button type="button" className="link" onClick={translation.retry}>{tr("다시 번역")}</button>
          ) : translation.translated ? (
            <button type="button" className="link" onClick={() => setOriginal((v) => !v)}><Languages size={12} aria-hidden />{isOriginal ? tr("번역 보기") : tr("원문 보기")}</button>
          ) : translation.same ? null : (
            !translation.enabled && looksForeign(a.text) && <button type="button" className="link" onClick={() => setAsked(a.version)}><Languages size={12} aria-hidden />{tr("번역해서 보기")}</button>
          )}
        </span>
      )}
      {isFolded ? (
        <button className="icon-button" title={tr("공지 펼치기")} aria-label={tr("공지 펼치기")} onClick={() => setOpened(true)}><ChevronDown size={16} /></button>
      ) : (
        !isPreview && <button className="icon-button" title={tr("공지 닫기")} aria-label={tr("공지 닫기")} onClick={close}><X size={16} /></button>
      )}
    </div>
  );
}

/** For an input of a date and time, which takes them as the computer's clock shows them. */
function localInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const MAX = 500;

/** Under 관리 → 공지: the 슈퍼관리자 writes the notice, sees it as everyone will, puts it up, changes it and takes it down. */
export function AnnouncementEditor() {
  const a = useMe().data?.announcement;
  const action = useAction();
  const [text, setText] = useState(a?.text ?? '');
  const [level, setLevel] = useState<AnnouncementLevel>(a?.level ?? 'info');
  const [until, setUntil] = useState(a?.until ? localInput(a.until) : '');
  const [onLogin, setOnLogin] = useState(a?.onLogin ?? false);
  const [marquee, setMarquee] = useState(a ? !!a.marquee : true);
  // As it is now, once someone has changed it, on this computer or another.
  useEffect(() => {
    setText(a?.text ?? '');
    setLevel(a?.level ?? 'info');
    setUntil(a?.until ? localInput(a.until) : '');
    setOnLogin(a?.onLogin ?? false);
    setMarquee(a ? !!a.marquee : true);
  }, [a?.version]);
  const untilIso = until ? new Date(until).toISOString() : null;
  const isChanged = !a || a.text !== text.trim() || a.level !== level || (a.until ? localInput(a.until) : '') !== until || a.onLogin !== onLogin || !!a.marquee !== marquee;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !isChanged) return;
    action.mutate({ method: 'PUT', path: '/announcement', body: { text: text.trim(), level, until: untilIso, onLogin, marquee } });
  };
  return (
    <>
      <p className="muted">{tr("모든 사람의 화면 맨 위에 띠로 보입니다. 한 번에 하나만 올라가고, 각자 닫을 수 있습니다. 고치면 닫았던 사람에게도 다시 보이고, 긴급 공지는 닫아도 한 줄로 남습니다.")}</p>
      {a && (
        <p className="announcement-state">
          <span className="label green">{tr("게시 중")}</span>{' '}
          {tr("{0}에 올림", { 0: formatTime(a.at) })} · {a.until ? tr("{0}까지", { 0: formatTime(a.until) }) : tr("내릴 때까지")}
          {a.onLogin && <> · {tr("로그인 화면에도 표시")}</>}
        </p>
      )}
      <form className="announcement-form" onSubmit={save}>
        <label>{tr("공지 내용 ")}<textarea rows={3} maxLength={MAX} required value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("예: 오늘 18시부터 30분 동안 서버 점검으로 접속할 수 없습니다.")} />
          <small>{text.length}/{MAX} · {tr("주소(https://…)를 적으면 링크가 됩니다.")}</small>
        </label>
        <div className="segments" role="group" aria-label={tr("공지 종류")}>
          {ANNOUNCEMENT_LEVELS.map((l) => (
            <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)}>{levelNames()[l]}</button>
          ))}
        </div>
        <label>{tr("끝나는 시각 ")}<input type="datetime-local" value={until} min={localInput(new Date().toISOString())} onChange={(e) => setUntil(e.target.value)} />
          <small>{tr("비워 두면 직접 내릴 때까지 보입니다. 정하면 그 시각에 저절로 내려갑니다.")}</small>
        </label>
        <label className="announcement-check"><input type="checkbox" checked={marquee} onChange={(e) => setMarquee(e.target.checked)} />{tr("전광판처럼 흐르게")}</label>
        <small className="announcement-note">{tr("한 줄로 오른쪽에서 왼쪽으로 흐릅니다. 마우스를 올리면 멈추고, 화면 움직임 줄이기를 켠 사람에게는 멈춘 채로 보입니다.")}</small>
        <label className="announcement-check"><input type="checkbox" checked={onLogin} onChange={(e) => setOnLogin(e.target.checked)} />{tr("로그인 화면에도 표시")}</label>
        <small className="announcement-note">{tr("로그인하지 않은 사람도 볼 수 있습니다. 점검 안내처럼 누구나 알아야 할 때만 켜세요.")}</small>
        {text.trim() && (
          <div className="announcement-preview">
            <small>{tr("미리 보기")}</small>
            <AnnouncementBar announcement={{ version: 0, text: text.trim(), level, until: null, onLogin, marquee, at: '' }} isLoggedIn isPreview />
          </div>
        )}
        <div className="announcement-actions">
          <button className="button small primary" disabled={action.isPending || !text.trim() || !isChanged}>{a ? tr("공지 고치기") : tr("공지 올리기")}</button>
          {a && (
            <ConfirmButton className="button small" confirmText={tr("정말 내리기")} disabled={action.isPending} onConfirm={() => action.mutate({ method: 'DELETE', path: '/announcement' })}>{tr("공지 내리기")}</ConfirmButton>
          )}
        </div>
      </form>
    </>
  );
}
