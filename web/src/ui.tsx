import { t as tr, messages } from './i18n.ts';
import { TranslatedTitle } from './ContentTranslation.tsx';
import { useAiEnabled } from './api.ts';
import { Check, ChevronDown, Circle, CircleCheck, CircleDot, Lock, type LucideIcon, Sparkles, Star, Tag, Users, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { shiftDate } from '../../shared/process.ts';
import { LABEL_COLORS, stageOf, type Card, type Column, type Label, type LabelColor, type Priority, type Stage, type User } from '../../shared/types.ts';
import { formatDay, columnName, PRIORITY_NAMES } from './format.ts';
import ring from './livenote/mira-face.png';
import { linkTo } from './router.ts';
import { useOnline } from './presence.ts';
import { useChat } from './chatLaunch.ts';

/** True for a real Enter press, not the one that finishes composing a Hangul syllable. */
export const isEnter = (e: KeyboardEvent) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;

// ---- Toasts ----

let toasts: { id: number; text: string; path?: string }[] = [];
const toastListeners = new Set<() => void>();
const setToasts = (next: typeof toasts) => {
  toasts = next;
  toastListeners.forEach((l) => l());
};
let nextToast = 1;

/** With a `path`, the message is a link to it. */
export function toast(text: string, path?: string) {
  text = tr(text);
  const id = nextToast++;
  setToasts([...toasts.filter((t) => t.text !== text), { id, text, path }]);
  setTimeout(() => setToasts(toasts.filter((t) => t.id !== id)), 5000);
}

/** The modal dialog open on top, else the body. */
const topHost = () => [...document.querySelectorAll<HTMLElement>('dialog:modal')].at(-1) ?? document.body;
/**
 * Where what is shown above everything goes. Outside a modal dialog the browser lets nothing be pressed, even what is
 * drawn above it: so into the dialog open on top, from where a popover is still drawn above it all, else the body.
 */
export function useTopHost() {
  const [host, setHost] = useState<HTMLElement>(topHost);
  useEffect(() => {
    // A dialog opens or closes by its attribute, and also goes away with what it is in: once a frame, at most.
    let frame = 0;
    const watch = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setHost(topHost()); });
    });
    watch.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
    return () => { watch.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return host;
}

export function Toasts() {
  const list = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb);
      return () => toastListeners.delete(cb);
    },
    () => toasts,
  );
  const ref = useRef<HTMLDivElement>(null);
  const host = useTopHost();
  // A popover opened last sits above any open dialog. Not while the dialog it is in has just gone, before the host
  // follows: shown there once it has.
  useEffect(() => {
    const el = ref.current!;
    if (!el.isConnected) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (list.length) el.showPopover();
  }, [list, host]);
  return createPortal(
    <div ref={ref} popover="manual" className="toasts" role="status">
      {list.map((t) => (
        <p key={t.id}>
          {t.path ? <a {...linkTo(t.path, () => setToasts(toasts.filter((x) => x.id !== t.id)))}>{t.text}</a> : t.text}
        </p>
      ))}
    </div>,
    host,
  );
}

// ---- Dialog ----

/** Marks a board that only its members see. Public boards, which most are, go without. */
export const PrivateMark = ({ size = 14 }: { size?: number }) => (
  <Lock className="private-mark" size={size} role="img" aria-label={tr("비공개 보드")}>
    <title>{tr("비공개 보드: 보드 멤버만 봅니다")}</title>
  </Lock>
);

/** Where one chooses between the two, both have their sign. */
export const PublicMark = ({ size = 14 }: { size?: number }) => (
  <Users className="public-mark" size={size} role="img" aria-label={tr("공개 보드")}>
    <title>{tr("공개 보드: 외부를 뺀 팀원 모두가 봅니다")}</title>
  </Users>
);

export function Dialog(props: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>('.dialog-body')!).focus();
    return () => el.close();
  }, []);

  const close = () => {
    const panel = ref.current!;
    if (panel.hasAttribute('data-closing')) return;
    // Fields save on blur, and removing them from the page would not trigger it.
    (document.activeElement as HTMLElement | null)?.blur();
    if (panel.classList.contains('side-panel')) {
      panel.setAttribute('data-closing', '');
      const slide = panel.getAnimations().find((animation) => animation instanceof CSSAnimation && animation.animationName === 'slide-out');
      if (slide) {
        void slide.finished.catch(() => {}).then(() => {
          if (panel.open && panel.isConnected) props.onClose();
        });
        return;
      }
    }
    props.onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-label={props.label}
      className={props.className}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (!e.currentTarget.classList.contains('side-panel') || (e.target as Element).closest('dialog') !== e.currentTarget) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) close();
      }}
      // React passes these on to the dialogs around this one, which stay open.
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        close();
      }}
      onClose={(e) => {
        if (e.target === ref.current && !ref.current.open) props.onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-body" tabIndex={-1}>
        {props.children}
        <button className="icon-button dialog-close" aria-label={tr("닫기")} onClick={close}>
          <X size={18} />
        </button>
      </div>
    </dialog>
  );
}

// ---- Menu ----

/** Puts something among the user's favorites or takes it out: a star, yellow and filled once it is there. */
export function StarButton({ name, isStarred, onClick, className = 'icon-button star', size = 14 }: { name: string; isStarred: boolean; onClick: () => void; className?: string; size?: 14 | 16 }) {
  return (
    <button
      type="button"
      className={className}
      aria-pressed={isStarred}
      aria-label={isStarred ? tr("{0}: 즐겨찾기에서 빼기", { 0: name }) : tr("{0}: 즐겨찾기에 넣기", { 0: name })}
      title={isStarred ? tr("즐겨찾기에서 빼기") : tr("즐겨찾기에 넣기")}
      onClick={onClick}
    >
      <Star size={size} fill={isStarred ? 'currentColor' : 'none'} />
    </button>
  );
}

export function Menu(props: {
  trigger: ReactNode;
  label: string;
  title?: string;
  /** Its name, shown at once on hover. */
  tip?: string;
  className?: string;
  /** Told when it opens and closes, and that it is closed when it goes away. */
  onToggle?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const onToggle = useRef(props.onToggle);
  onToggle.current = props.onToggle;
  useEffect(() => {
    onToggle.current?.(open);
    return () => {
      if (open) onToggle.current?.(false);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    // On the document, because focus leaves the menu when a focused item in it disappears.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); // keeps a surrounding dialog open
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="menu" ref={ref}>
      <button
        ref={button}
        type="button"
        className={props.className ?? 'icon-button'}
        aria-label={props.label}
        title={props.title}
        data-tip={open ? undefined : props.tip}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {props.trigger}
      </button>
      {open && <div className="menu-panel">{props.children(() => setOpen(false))}</div>}
    </div>
  );
}

/** What a confirm button says while its change is being made: "정말 삭제" is "삭제 중…". */
export function busyText(confirmText: string) {
  const words: [string, string][] = [
    [tr("삭제"), tr("삭제 중…")],
    [tr("로그아웃"), tr("로그아웃 중…")],
    [tr("빼기"), tr("빼는 중…")],
    [tr("비활성화"), tr("비활성화 중…")],
    [tr("해제"), tr("해제 중…")],
    [tr("취소"), tr("취소 중…")],
    [tr("그만"), tr("멈추는 중…")],
  ];
  return words.find(([w]) => confirmText.includes(w))?.[1] ?? tr("처리 중…");
}

/**
 * Makes a change, and is busy until it and the reload after it are done: by then the screen shows what it did, so
 * what was pressed does not show its first words or its old value again for a moment. Then calls after.
 */
function useUntilDone() {
  const client = useQueryClient();
  const [isBusy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const run = (change: () => unknown, after?: () => void) => {
    const made = change();
    const done = () => {
      if (!live.current) return;
      setBusy(false);
      after?.();
    };
    if (made instanceof Promise) {
      setBusy(true);
      made.then(done, done);
    } else if (client.isMutating()) {
      setBusy(true);
      const stop = client.getMutationCache().subscribe(() => {
        if (client.isMutating()) return;
        stop();
        done();
      });
    } else done();
  };
  return [isBusy, run] as const;
}

/** Asks once more before a change that is hard to undo, and stays pressed while it is made. */
export function ConfirmButton({
  confirmText,
  onConfirm,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { confirmText: string; onConfirm: () => unknown }) {
  const [isArmed, arm] = useState(false);
  const [isBusy, run] = useUntilDone();
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || isBusy}
      aria-busy={isBusy || undefined}
      data-armed={isArmed || isBusy || undefined}
      onBlur={() => !isBusy && arm(false)}
      onClick={() => (isArmed ? run(onConfirm, () => arm(false)) : arm(true))}
    >
      {isBusy ? busyText(confirmText) : isArmed ? confirmText : children}
    </button>
  );
}

/** Under what was picked but not yet done: what doing it changes, and the buttons to do it or not. */
export function ConfirmBar({ text, label, onCancel, onConfirm }: { text: ReactNode; label: string; onCancel: () => void; onConfirm: () => unknown }) {
  const [isBusy, run] = useUntilDone();
  return (
    <div className="confirm-bar" role="alert">
      <p>{text}</p>
      <button type="button" className="button" disabled={isBusy} onClick={onCancel}>{tr("취소")}</button>
      <button type="button" className="button primary" disabled={isBusy} aria-busy={isBusy || undefined} onClick={() => run(onConfirm, onCancel)}>
        {isBusy ? tr("바꾸는 중…") : label}
      </button>
    </div>
  );
}

/**
 * A choice that a pick does not make at once, where it matters: it shows what was picked, with 바꾸기 and 취소 beside
 * it. Where needs says it does not matter, the pick is made right away.
 */
export function ConfirmSelect({
  value,
  options,
  onConfirm,
  needs = () => true,
  saying,
  disabled,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'about'> & {
  value: string;
  options: [string, string][];
  onConfirm: (value: string) => unknown;
  needs?: (value: string) => boolean;
  /** What picking it would do, said on its 바꾸기. */
  saying?: (value: string) => string;
}) {
  const [picked, pick] = useState<string | null>(null);
  const [isBusy, run] = useUntilDone();
  const choose = (next: string) => {
    if (next === value) pick(null);
    else if (needs(next)) pick(next);
    else run(() => onConfirm(next));
  };
  return (
    <span className="confirm-select">
      <select {...rest} value={picked ?? value} disabled={disabled || isBusy} onChange={(e) => choose(e.target.value)}>
        {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      {picked !== null && (
        <>
          <button type="button" className="button small primary" disabled={isBusy} aria-busy={isBusy || undefined} title={saying?.(picked)} onClick={() => run(() => onConfirm(picked), () => pick(null))}>
            {isBusy ? tr("바꾸는 중…") : tr("바꾸기")}
          </button>
          <button type="button" className="button small" disabled={isBusy} onClick={() => pick(null)}>{tr("취소")}</button>
        </>
      )}
    </span>
  );
}

// ---- Text that saves when you leave it ----

export function EditableText(props: {
  value: string;
  label: string;
  onSave: (value: string) => void;
  /** Called while typing, and with null when editing ends. */
  onType?: (value: string | null) => void;
  onEnter?: () => void;
  className?: string;
  placeholder?: string;
  multiline?: boolean;
  required?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  /** Selects the text when it gets the focus, to be written over. */
  isSelected?: boolean;
  isReadOnly?: boolean;
}) {
  // null until something is typed, so changes from elsewhere show up right away.
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);

  const commit = () => {
    const next = props.multiline ? draft : draft?.replace(/\s*\n\s*/g, ' ').trim();
    if (!cancelled.current && next != null && next !== props.value && (next || !props.required)) props.onSave(next);
    cancelled.current = false;
    setDraft(null);
    props.onType?.(null);
  };

  return (
    <textarea
      rows={1}
      className={`editable ${props.className ?? ''}`}
      aria-label={props.label}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      readOnly={props.isReadOnly}
      autoFocus={props.autoFocus}
      onFocus={(e) => props.isSelected && e.target.select()}
      value={draft ?? props.value}
      onChange={(e) => {
        setDraft(e.target.value);
        props.onType?.(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (isEnter(e) && (!props.multiline || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.currentTarget.blur();
          props.onEnter?.();
        } else if (e.key === 'Escape' && !e.nativeEvent.isComposing && !props.multiline) {
          e.preventDefault();
          e.stopPropagation();
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// ---- Small pieces ----

/** A name in a text, with the face of who it is. */
export const PersonName = ({ user }: { user: User }) => <span className="person-name"><Avatar user={user} size={18} /><b>{user.name}</b></span>;

/** What a picture of someone shows without one: Korean given names tell people apart better than the family name does. */
export function initialsOf(name: string) {
  const trimmed = name.trim();
  return /^[가-힣]{3,4}$/.test(trimmed) ? trimmed.slice(-2) : [...trimmed].slice(0, 2).join('');
}

export function Avatar({ user, size = 24, title = user.name }: { user: User; size?: number; title?: string }) {
  const online = useOnline(user.id);
  const chat = useChat();
  const canChat = !!chat && user.id !== chat.meId && !user.isAgent && user.active && online === true;
  const state = !user.active ? tr("비활성 계정") : online === null ? tr("접속 상태 확인 중") : online ? tr("온라인") : tr("오프라인");
  const initials = initialsOf(user.name);
  // An AI shows Mira's face, which blinks, and not a picture.
  if (user.isAgent) {
    return (
      <span className="avatar agent" data-inactive={!user.active || undefined} style={{ width: size, height: size }} title={title}>
        <img src={ring} alt="" draggable={false} />
        <i className="l" />
        <i className="r" />
      </span>
    );
  }
  return (
    <span
      className="avatar"
      data-inactive={!user.active || undefined}
      style={{ width: size, height: size, fontSize: size * 0.4, '--hue': (user.id * 137) % 360, '--presence-size': Math.min(12, Math.max(6, size * 0.32)) + 'px' } as React.CSSProperties}
      title={title + ' · ' + state}
      role={canChat ? 'button' : undefined}
      tabIndex={canChat ? 0 : undefined}
      aria-label={canChat ? user.name + tr(" · 온라인 · 더블클릭으로 채팅 요청") : undefined}
      onPointerDown={canChat ? (e) => e.stopPropagation() : undefined}
      onClick={canChat ? (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (matchMedia('(pointer: coarse)').matches) chat.choose(user);
      } : undefined}
      onDoubleClick={canChat ? (e) => { e.preventDefault(); e.stopPropagation(); chat.start(user); } : undefined}
      onKeyDown={canChat ? (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.nativeEvent.isComposing) {
          e.preventDefault(); e.stopPropagation(); chat.choose(user);
        }
      } : undefined}
    >
      {initials}
      {user.image && (
        // The initials stay below, for while it loads and in case it cannot.
        <img key={user.image} src={`/api/images/${user.image}`} alt="" draggable={false} onError={(e) => (e.currentTarget.hidden = true)} />
      )}
      <span className="presence-mark" data-online={user.active && online || undefined} title={state} role="img" aria-label={user.name + ' · ' + state}>
        <Circle size={12} />
      </span>
    </span>
  );
}

/** Who does a card. One without anybody calls for attention until it is done. */
export const AssigneeMark = ({ user, size, isDone }: { user: User | undefined; size: number; isDone?: boolean }) =>
  user ? (
    <Avatar user={user} size={size} title={tr("담당자: {0}", { 0: user.name })} />
  ) : (
    <span className="no-assignee" data-done={isDone || undefined} style={{ width: size, height: size, fontSize: size * 0.62 }} role="img" aria-label={tr("담당자 미지정")} title={tr("담당자 미지정")}>?</span>
  );

/** The first line of a part of a card: what there is, and beside it the button (`children`) to add more. */
export const PartHead = ({ name, Icon, count, children }: { name: string; Icon: LucideIcon; count?: ReactNode; children: ReactNode }) => (
  <div className="part-head">
    <h3><Icon size={16} />{name}{!!count && <> <span className="muted">{count}</span></>}</h3>
    {children}
  </div>
);

/** How long a step of a process can wait, when others take longer. */
export const SlackMark = ({ card: { process, dueDate } }: { card: Pick<Card, 'process' | 'dueDate'> }) =>
  process?.slack ? (
    <span className="slack-mark" title={dueDate ? tr("{0}까지만 끝내면 전체 일정은 그대로입니다", { 0: formatDay(shiftDate(dueDate, process.slack)) }) : undefined}>{tr("여유 ")}{process.slack}{tr("일")}</span>
  ) : null;

/**
 * The choices of an assignee field, the user first. `members`: who works on the board, as only they may be given its
 * cards. None on one's own board, whose cards may be given to anyone. Not the AI's accounts, for now: work is given to
 * people. One already given stays shown, so that the field says who it is.
 */
const EnabledPeopleOptions = ({ users, me, chosen, members }: { users: User[]; me: User; chosen: number | null; members?: number[] | null }) => (
  <>
    <option value="">{tr("담당자 미지정")}</option>
    {users
      .filter((u) => u.id === chosen || (u.active && !u.isAgent && (!members || members.includes(u.id))))
      .sort((x, y) => Number(y.id === me.id) - Number(x.id === me.id))
      .map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}{u.id === me.id ? tr(" (나)") : ''}{u.active ? '' : tr(" (비활성)")}
        </option>
      ))}
  </>
);

const STAGE_ICONS: Record<Stage, LucideIcon> = { todo: Circle, doing: CircleDot, done: CircleCheck };
/** Where a column or a card stands: an empty circle before it starts, a dot while it is done, and a tick once it is. */
export function StageIcon({ stage, size = 16, label, className }: { stage: Stage; size?: number; label?: string; className?: string }) {
  const Icon = STAGE_ICONS[stage];
  return <Icon size={size} className={`stage-mark ${className ?? ''}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label || undefined} />;
}

/** The status of a card in its column's color, with the icon of its stage before it as on the columns. */
/** `hasMark`: with a mark that it is a list to choose from, as the board picker has, where there is room for one. */
export function StatusSelect(props: { columns: Column[]; columnId: number; label: string; disabled?: boolean; hasMark?: boolean; canEnter?: (columnId: number) => boolean; onPick: (columnId: number) => void }) {
  const { columns, columnId } = props;
  const isMarked = props.hasMark && !props.disabled;
  return (
    <span className={`status ${columns.find((c) => c.id === columnId)?.color}`} data-marked={isMarked || undefined}>
      <StageIcon stage={stageOf(columns, columnId)} size={14} />
      <select aria-label={props.label} title={tr("상태")} value={columnId} disabled={props.disabled} onChange={(e) => props.onPick(Number(e.target.value))}>
        {columns.map((c) => (
          <option key={c.id} value={c.id} disabled={props.canEnter && !props.canEnter(c.id)}>{columnName(c.name)}</option>
        ))}
      </select>
      {isMarked && <ChevronDown className="status-mark" size={14} aria-hidden />}
    </span>
  );
}

/** `isBeside`: next to the priority's name, which then names it, as in a list of priorities. */
export function PriorityIcon({ priority, isDone, isBeside }: { priority: Priority; isDone?: boolean; isBeside?: boolean }) {
  const level = { low: 1, medium: 2, high: 3, urgent: 4 }[priority];
  return (
    <svg className={`priority ${priority}`} data-done={isDone || undefined} width="14" height="14" viewBox="0 0 14 14" role={isBeside ? undefined : 'img'} aria-hidden={isBeside || undefined}>
      {!isBeside && <title>{tr("우선순위 {0}", { 0: PRIORITY_NAMES[priority] })}</title>}
      {[1, 2, 3, 4].map((n) => (
        <rect key={n} x={(n - 1) * 3.6} y={11 - n * 2.5} width="2.6" height={n * 2.5 + 2} rx="0.8" className={n <= level ? 'lit' : undefined} />
      ))}
    </svg>
  );
}

const COLOR_NAMES: Record<LabelColor, string> = messages({
  red: '빨강', orange: '주황', yellow: '노랑', green: '초록', teal: '청록', blue: '파랑', purple: '보라', gray: '회색',
});

export const Swatches = (props: { label: string; value: LabelColor | null; onPick: (color: LabelColor) => void }) => (
  <div className="swatches" role="radiogroup" aria-label={props.label}>
    {LABEL_COLORS.map((c) => (
      <button
        key={c}
        type="button"
        role="radio"
        aria-checked={c === props.value}
        aria-label={COLOR_NAMES[c]}
        title={COLOR_NAMES[c]}
        className={`swatch ${c}`}
        onClick={() => props.onPick(c)}
      />
    ))}
  </div>
);

/** A status, or the name of a column: on its color. */
export const LabelChip = ({ label }: { label: Pick<Label, 'name' | 'color'> }) => <span className={`label ${label.color}`}>{label.name}</span>;

/** A label of a card: the color is on its mark, which tells whether the AI put it there or someone did. */
export const CardLabel = ({ label, isByAi }: { label: Pick<Label, 'name' | 'color'> & Partial<Pick<Label,'id'>>; isByAi?: boolean }) => {
  const enabled = useAiEnabled('labels');
  isByAi = isByAi && enabled;
  return (
  <span className={`label card-label ${label.color}`} title={enabled ? (isByAi ? tr("AI가 붙인 라벨") : tr("사람이 붙인 라벨")) : tr("라벨")}>
    {isByAi ? <Sparkles size={12} role="img" aria-label={tr("AI가 붙임")} /> : <Tag size={12} role="img" aria-label={enabled ? tr("사람이 붙임") : tr("라벨")} />}
    {label.id ? <TranslatedTitle kind="label" id={label.id} source={label.name}/> : label.name}
  </span>
);
};

export const Tick = ({ on }: { on: boolean }) => (on ? <Check size={16} className="tick" /> : <span className="tick" />);

export function PeopleOptions(props: Parameters<typeof EnabledPeopleOptions>[0]) {
  const enabled = useAiEnabled('agents');
  return <EnabledPeopleOptions {...props} users={enabled ? props.users : props.users.filter((u) => !u.isAgent || u.id === props.chosen)} />;
}
