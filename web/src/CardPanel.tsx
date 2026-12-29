import { useAutomaticTranslation, useContentTranslation, TranslationStatus, TranslatedText, TranslatedTitle, ManualTranslationButton } from './ContentTranslation.tsx';
import { missionBody, missionTitle } from './tutorialLocale.ts';
import { t as tr } from './i18n.ts';
import { CalendarDays, CalendarPlus, CornerDownRight, CornerLeftUp, Ellipsis, FileDown, FolderInput, LinkHorizontal, ListTree, LoaderCircle, MessageSquare, Paperclip, Pencil, Plus, Tag, TextAlignStart, Trash, X } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NO_RIGHTS, pageRightsOf, rightsOf } from '../../shared/ownership.ts';
import type { RichNode } from '../../shared/richText.ts';
import {
  PRIORITIES,
  type BoardDetail,
  type BoardItem,
  type Card,
  type CardDetail,
  type FileInfo,
  type Label,
  type LabelColor,
  type Priority,
  type User,
  isSuper,
} from '../../shared/types.ts';
import { loadBoard, queryClient, useAiEnabled, useAction, useBoards, useCard, useGuide, useStarPage, useVersions, type CardPatch } from './api.ts';
import { BodyEditor } from './lazyParts.tsx';
import { TIDY_EVENT } from './tidy.ts';
import { focusBody } from './bodyFocus.ts';
import { DateField } from './Calendar.tsx';
import { Files } from './Files.tsx';
import { canEnter, formatTime, PRIORITY_NAMES, stageOf } from './format.ts';
import { GuideHint, Prose } from './Prose.tsx';
import { useFieldMentions } from './MentionField.tsx';
import { MentionText } from './MentionText.tsx';
import { MessageComposer } from './MessageComposer.tsx';
import { inListOrder, kindOf } from './Pickers.tsx';
import { startLimits } from './Gantt.tsx';
import { ProcessStrip } from './ProcessPanel.tsx';
import { Rail, type RailItem } from './Rail.tsx';
import { linkTo, navigate } from './router.ts';
import { useIsMission } from './Tutorial.tsx';
import { ParentPicker, Subtasks } from './Subtasks.tsx';
import { AssigneeMark, Avatar, ConfirmButton, EditableText, CardLabel, isEnter, Menu, PeopleOptions, PriorityIcon, StarButton, StatusSelect, Swatches, Tick, toast } from './ui.tsx';
import { findMentions } from '../../shared/mentions.ts';
import { setDraft, useDrafts, type Draft } from './agentDrafts.ts';
import { copyText } from './clipboard.ts';

const NEXT_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ Enter' : 'Ctrl Enter';

export function CardPanel(props: {
  /** Its id is 0 until a new card has been saved. */
  card: Card;
  board: BoardDetail;
  users: User[];
  me: User;
  onSave: (patch: CardPatch) => Promise<unknown>;
  onClose: () => void;
  /** The address of another card beside the same board. */
  pathTo: (boardId: number, number: number) => string;
  /** Uploads a file to the card. Gives null when that fails. */
  onAttach: (file: File) => Promise<FileInfo | null>;
  /** Only for a card that is being written for the first time. */
  writing?: { body: RichNode | null; onTypeTitle: (title: string | null) => void; onNext: () => void };
  /**
   * A page of a board of documents: `top` stands above its title, where it is in the tree; `end` after its body, the
   * pages under it and those that link to it. A page has no status, nobody doing it, no labels, dates nor subtasks.
   */
  page?: { top: ReactNode; lead?: ReactNode; end: ReactNode; isNew?: boolean };
}) {
  const { card, board, users, me, writing, page } = props;
  const isSaved = card.id > 0;
  // A page of a board of documents is written by everyone on it at once.
  const isShared = !!page && isSaved && board.board.kind === 'docs';
  const onStar = useStarPage();
  const detail = useCard(card.id).data;
  const guide = useGuide(board.board.id).data;
  const guideText = () => [guide?.plain, guide?.ai?.text].map((t) => t?.trim().slice(0, 1500)).filter(Boolean).join('\n\n');
  const panel = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const update = (patch: CardPatch) => void props.onSave(patch).catch(() => {}); // the error is already shown as a toast
  const body = isSaved ? detail?.description : writing?.body;
  const author = users.find((u) => u.id === card.createdBy);
  const assignee = users.find((u) => u.id === card.assigneeId);
  const parent = board.cards.find((c) => c.id === card.parentId);
  const parentPath = parent && props.pathTo(board.board.id, parent.number);
  const remove = useAction(() => (parentPath ? navigate(parentPath) : props.onClose()));
  // The own board of someone else is not in the list of boards.
  const boards = useBoards().data;
  const onOthersBoard = !!boards && !boards.some((b) => b.id === board.board.id);
  /** Who writes a new card has it until the panel closes. */
  const isMission = useIsMission(board.board.id, card.number);
  const rights = writing
    ? { work: true, assign: true, remove: true }
    : isMission
      ? { work: false, assign: false, remove: false } // a mission of the tutorial is read, not changed
      : !board.canWork
        ? NO_RIGHTS // 보기 전용: seen and commented on, not changed
        : page
          ? pageRightsOf(card, me.id, board.isOwner, isSuper(me))
          : rightsOf(card, board.cards, me.id, onOthersBoard, isSuper(me));
  const automaticTranslation = useAutomaticTranslation();
  const aiEnabled = useAiEnabled('translation');
  const [manualCard, setManualCard] = useState<number | null>(null);
  const manualTranslation = manualCard === card.id;
  const [editingOriginal, setEditingOriginal] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const translate = isSaved && !writing && !isMission && !editingOriginal;
  const translatedTitle = useContentTranslation('title', card.id, card.title, translate);
  const translatedBody = useContentTranslation('body', card.id, body ?? null, translate, manualTranslation);
  const translationView = (automaticTranslation || manualTranslation && aiEnabled) && translate;
  const manualAvailable = aiEnabled && !automaticTranslation && translate && !!body && !manualTranslation;
  useEffect(() => { setEditingOriginal(false); setShowOriginal(false); setManualCard(null); }, [card.id]);
  useEffect(() => {
    if (!translationView || !rights.work) return;
    const edit = (event: Event) => { if ((event as CustomEvent<{ cardId: number }>).detail.cardId === card.id) setEditingOriginal(true); };
    addEventListener(TIDY_EVENT, edit);
    return () => removeEventListener(TIDY_EVENT, edit);
  }, [translationView, rights.work, card.id]);
  const [isLabelMenuAtTitle, setLabelMenuAtTitle] = useState(false);

  const target = useRef<BoardItem>(undefined);
  const move = useAction(async ({ boardId, number }) => {
    await loadBoard(boardId);
    navigate(props.pathTo(boardId, number));
    toast(tr("{0} 보드로 옮겼습니다.", { 0: target.current!.name }));
  });

  const pdf = useMutation({
    mutationFn: async () => {
      const { downloadCard } = await import('./cardPdf.tsx'); // large, and seldom needed
      // What was being typed was saved when the button took the focus, and is in the cache since.
      await downloadCard({ card, detail: queryClient.getQueryData<CardDetail>(['card', card.id]) ?? detail!, board, users });
    },
    onError: (e) => {
      console.error(e);
      toast(tr("PDF를 만들지 못했습니다. 다시 시도해 주세요."));
    },
  });

  useEffect(() => {
    if (!writing && !page?.isNew) panel.current?.focus({ preventScroll: true });
  }, []);

  const copyLink = async () => {
    try {
      await copyText(`${location.origin}/b/${board.board.id}/${card.number}`);
      toast(page ? tr("페이지 링크를 복사했습니다.") : tr("카드 링크를 복사했습니다."));
    } catch {
      // The clipboard is only available over HTTPS or on localhost.
      toast(tr("자동으로 복사할 수 없습니다. 주소창의 주소를 복사해 주세요."));
    }
  };

  /** The days there are for the work, colored in both calendars. */
  const isPlanned = !!card.process && !!card.dueDate && stageOf(board.columns, card.columnId) === 'todo';
  const period = { from: isPlanned ? card.dueFrom!.slice(0, 10) : card.startDate, to: card.dueDate };
  const parts: RailItem[] = [{ id: 'body', name: tr("본문"), Icon: TextAlignStart }];
  if (isSaved && !parent && !page) parts.push({ id: 'subtasks', name: tr("하위 작업"), Icon: ListTree, count: board.cards.filter((c) => c.parentId === card.id).length });
  if (isSaved) {
    parts.push(
      { id: 'files', name: tr("첨부파일"), Icon: Paperclip, count: detail?.files.length ?? card.fileCount },
      { id: 'comments', name: tr("댓글"), Icon: MessageSquare, count: detail?.comments.length ?? card.commentCount },
    );
  }

  return (
    <>
      <Rail items={parts} area={content} />
      <section
        ref={panel}
        tabIndex={-1}
        className="card-panel"
        aria-label={isSaved ? `#${card.number} ${card.title}` : tr("새 카드")}
        data-page={page ? true : undefined}
        onKeyDownCapture={(e) => {
          const inComment = (e.target as HTMLElement).closest('.comment-form');
          if (!writing || inComment || !isEnter(e) || !(e.metaKey || e.ctrlKey)) return;
          e.preventDefault();
          e.stopPropagation();
          writing.onNext();
        }}
      >
        <header className="panel-header">
          <div className="panel-name">
            {page?.top}
            {parentPath && <a {...linkTo(parentPath)} title={tr("상위 카드 열기")}>↑ #{parent.number} <TranslatedTitle id={parent.id} source={parent.title} /></a>}
            {/* Above the title, as on the board. */}
            {!page && <LabelChips
              card={card}
              labels={board.labels}
              isReadOnly={!rights.work}
              onChange={(labelIds) => update({ labelIds })}
              menu={rights.work && !isLabelMenuAtTitle && <LabelMenu card={card} boardId={board.board.id} labels={board.labels} onChange={(labelIds) => update({ labelIds })} isAfterLabels />}
            />}
            <div>
              {isSaved && !page && <span className="card-key">#{card.number}</span>}
              <EditableText
                className="panel-title"
                label={page ? tr("페이지 제목") : tr("카드 제목")}
                required
                maxLength={300}
                value={isMission ? missionTitle(card.title) : translationView && !showOriginal ? translatedTitle.content : card.title}
                placeholder={tr("제목을 입력하세요")}
                isReadOnly={!rights.work || automaticTranslation && translationView}
                autoFocus={!!writing || !!page?.isNew}
                isSelected={!!page?.isNew}
                onSave={(title) => update({ title })}
                onType={writing?.onTypeTitle}
                onEnter={writing && (() => focusBody(panel.current))}
              />
            </div>
          </div>
          {writing && <span className="next-hint">{NEXT_KEY}{tr("로 다음 카드")}</span>}
          {/* Without labels there is no row for the +, so labels are added here; it stays while open, as the first comes in. */}
          {rights.work && !page && (!labelsOf(card, board.labels).length || isLabelMenuAtTitle) && (
            <LabelMenu card={card} boardId={board.board.id} labels={board.labels} onChange={(labelIds) => update({ labelIds })} onToggle={setLabelMenuAtTitle} />
          )}
          {isSaved && (
            <>
              {isShared && <StarButton name={card.title} isStarred={!!board.starred?.includes(card.id)} onClick={() => onStar(board.board.id, card.id)} size={16} />}
              <button className="icon-button" aria-label={page ? tr("페이지 링크 복사") : tr("카드 링크 복사")} title={page ? tr("페이지 링크 복사") : tr("카드 링크 복사")} onClick={copyLink}>
                <LinkHorizontal size={16} />
              </button>
              <button className="icon-button" aria-label={tr("PDF 내려받기")} title={tr("PDF 내려받기")} aria-busy={pdf.isPending} disabled={!detail || pdf.isPending} onClick={() => pdf.mutate()}>
                {pdf.isPending ? <LoaderCircle size={16} className="spin" /> : <FileDown size={16} />}
              </button>
              {rights.remove && page && <Menu label={tr("페이지 메뉴")} trigger={<Ellipsis size={18} />}>
                {(close) => (
                  <PageMenu
                    boardId={board.board.id}
                    under={board.cards.filter((c) => c.pageParentId === card.id).length}
                    onMove={(to) => { target.current = to; close(); move.mutate({ method: 'POST', path: `/cards/${card.id}/board`, body: { boardId: to.id } }); }}
                    onDelete={() => remove.mutate({ method: 'DELETE', path: `/cards/${card.id}` })}
                  />
                )}
              </Menu>}
              {rights.remove && !page && <Menu label={tr("카드 메뉴")} trigger={<Ellipsis size={18} />}>
                {(close) => (
                  <CardMenu
                    card={card}
                    cards={board.cards}
                    boardId={board.board.id}
                    onMove={(to) => { target.current = to; close(); move.mutate({ method: 'POST', path: `/cards/${card.id}/board`, body: { boardId: to.id } }); }}
                    onSetParent={(parentId) => { update({ parentId }); close(); }}
                    onDelete={() => remove.mutate({ method: 'DELETE', path: `/cards/${card.id}` })}
                  />
                )}
              </Menu>}
            </>
          )}
        </header>
        {page && <PageFacts card={card} users={users} />}
        {!page && <div className="props">
          <StatusSelect
            columns={board.columns}
            columnId={card.columnId}
            label={tr("상태")}
            disabled={!rights.work}
            hasMark
            canEnter={(id) => canEnter(card, id, board)}
            onPick={(columnId) => update({ columnId })}
          />
          <span className="prop fixed" title={tr("작성자")}>
            <span className="prop-name">{tr("작성자")}</span>
            {author && <Avatar user={author} size={20} />} {author?.name ?? tr("알 수 없음")}
          </span>
          <label className="prop" title={tr("담당자")} data-empty={!assignee || undefined}>
            {assignee && <span className="prop-name">{tr("담당자")}</span>}
            <AssigneeMark user={assignee} size={20} isDone={board.columns.find((c) => c.id === card.columnId)?.isDone} />
            <select aria-label={tr("담당자")} value={card.assigneeId ?? ''} disabled={!rights.assign} onChange={(e) => update({ assigneeId: Number(e.target.value) || null })}>
              <PeopleOptions users={users} me={me} chosen={card.assigneeId} members={board.members.userIds} />
            </select>
          </label>
          <label className="prop" title={tr("우선순위")}>
            <PriorityIcon priority={card.priority} />
            <select aria-label={tr("우선순위")} className="priority-select" value={card.priority} disabled={!rights.work} onChange={(e) => update({ priority: e.target.value as Priority })}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  <PriorityIcon priority={p} isBeside />
                  {PRIORITY_NAMES[p]}
                </option>
              ))}
            </select>
          </label>
          <div className="prop-dates">
            {isPlanned ? (
              // A step of a process that has not begun: when it is planned to.
              <DateField name={tr("시작일")} Icon={CalendarPlus} value={period.from} period={{ ...period, picks: 'from' }} min={startLimits(card, board).min} isRequired isReadOnly={!rights.work} onSave={(dueFrom) => update({ dueFrom: dueFrom! })} />
            ) : (
              <DateField name={tr("시작일")} Icon={CalendarPlus} value={card.startDate} period={{ ...period, picks: 'from' }} isReadOnly={!rights.work} onSave={(startDate) => update({ startDate })} />
            )}
            <DateField name={tr("종료일")} Icon={CalendarDays} value={card.dueDate} period={{ ...period, picks: 'to' }} isReadOnly={!rights.work} onSave={(dueDate) => update({ dueDate })} />
          </div>
        </div>}
        {!rights.work && (
          <p className="read-only-note">
            {board.board.isManual ? tr("Mira Task 사용법은 새 버전이 나올 때마다 다시 쓰이므로 읽기만 할 수 있습니다.") : board.board.closedAt ? tr("종료된 보드라 읽기만 할 수 있습니다.") : page ? tr("보기 전용입니다. 의견은 댓글로 남겨 주세요.") : isMission ? tr("튜토리얼 미션 카드입니다. 아래 순서대로 해 보세요. 해내면 저절로 완료로 옮겨집니다.") : card.assigneeId === null ? tr("담당자가 없는 카드입니다. 담당자가 정해지면 그 사람이 작업합니다.") : tr("담당자만 고칠 수 있습니다. 의견은 댓글로 남겨 주세요.")}
          </p>
        )}

        <div className="panel-body" ref={content}>
          {!page && <ProcessStrip card={card} cards={board.cards} boardId={board.board.id} columns={board.columns} />}
          {writing && <GuideHint board={board.board} />}
          {page?.lead}
          {manualAvailable && <ManualTranslationButton onClick={() => { setManualCard(card.id); setShowOriginal(false); }} />}
          {translationView ? <>
            <TranslationStatus state={{ ...translatedBody, pending: translatedBody.pending || translatedTitle.pending, failed: translatedBody.failed || translatedTitle.failed, translated: translatedBody.translated || translatedTitle.translated, retry: () => { translatedBody.retry(); if (translatedTitle.enabled) translatedTitle.retry(); } }} original={showOriginal} onToggle={() => setShowOriginal(v => !v)}>
              {rights.work && <button type="button" className="link" onClick={() => setEditingOriginal(true)}>{tr('원문 편집')}</button>}
            </TranslationStatus>
            {body !== undefined && <Prose doc={showOriginal ? body : translatedBody.content} />}
          </> : <>
            {(automaticTranslation || manualTranslation && aiEnabled) && editingOriginal && <div className="translation-status"><span>{tr('원문을 편집하고 있습니다.')}</span><button type="button" className="link" onClick={() => setEditingOriginal(false)}>{tr('번역 화면으로')}</button></div>}
            {body !== undefined && <BodyEditor value={isMission ? missionBody(body) : body} title={card.title} onSave={(description, session) => props.onSave(session ? { description, collab: session } : { description })} onAttach={rights.work ? props.onAttach : undefined} users={users} me={me} guide={guideText} isReadOnly={!rights.work} cardId={isSaved ? card.id : undefined} isShared={isShared} />}
          </>}
          {!!detail?.archivedDocuments?.length && <div className="archived-documents">
            <p className="muted">{tr("이전 HWPX 원본")}</p>
            <ul>{detail.archivedDocuments.map((v) => <li key={v.id}>
              <a href={`/api/cards/${card.id}/archived-documents/${v.id}`} download><FileDown size={14} />{formatTime(v.savedAt)}{tr(" 원본 내려받기")}</a>
            </li>)}</ul>
          </div>}
          {page?.end}
          {isSaved && card.parentId === null && !page && <Subtasks card={card} board={board} users={users} me={me} pathTo={props.pathTo} canAdd={rights.work} onOthersBoard={onOthersBoard} />}
          {detail && (
            <>
              <Files cardId={card.id} files={detail.files} body={detail.description} onAttach={props.onAttach} isReadOnly={!rights.work} />
              <Comments card={card} detail={detail} users={users} me={me} isClosed={!!board.board.closedAt || !!board.board.isManual} />
              <p className="muted">{formatTime(detail.createdAt)}{tr(" 작성")}</p>
            </>
          )}
        </div>
      </section>
    </>
  );
}

/** Who wrote a page first, and who last, and when. */
function PageFacts({ card, users }: { card: Card; users: User[] }) {
  const last = useVersions(card.id).data?.[0];
  const nameOf = (id: number | null | undefined) => users.find((u) => u.id === id)?.name ?? tr("알 수 없음");
  return (
    <p className="page-facts">
      <span>{tr("작성 {0}", { 0: nameOf(card.createdBy) })}</span>
      {card.updatedAt && <span>{last ? tr("마지막 수정 {0} · {1}", { 0: nameOf(last.userId), 1: formatTime(card.updatedAt) }) : tr("마지막 수정 {0}", { 0: formatTime(card.updatedAt) })}</span>}
    </p>
  );
}

function PageMenu(props: { boardId: number; under: number; onMove: (board: BoardItem) => void; onDelete: () => void }) {
  const [isChoosing, setChoosing] = useState(false);
  if (isChoosing) return <BoardChoice boardId={props.boardId} onPick={props.onMove} />;
  return (
    <>
      <button onClick={() => setChoosing(true)}>
        <FolderInput size={16} />{tr(" 다른 보드로 이동")}</button>
      {props.under > 0 && <p className="menu-note">{tr("하위 페이지 {0}개는 지우거나 옮기지 않고 한 단계 위로 올라갑니다.", { 0: props.under })}</p>}
      <hr />
      <ConfirmButton className="danger" confirmText={tr("정말 삭제")} onConfirm={props.onDelete}>
        <Trash size={16} /> {tr("페이지 삭제")}
      </ConfirmButton>
    </>
  );
}

function CardMenu(props: { card: Card; cards: Card[]; boardId: number; onSetParent: (id: number | null) => void; onMove: (board: BoardItem) => void; onDelete: () => void }) {
  const { card, cards } = props;
  const [choosing, setChoosing] = useState<'parent' | 'board' | null>(null);
  const count = cards.filter((c) => c.parentId === card.id).length;
  if (choosing === 'parent') return <ParentPicker card={card} cards={cards} onPick={props.onSetParent} />;
  if (choosing === 'board') return <BoardChoice boardId={props.boardId} onPick={props.onMove} />;
  return (
    <>
      {card.parentId !== null ? (
        <button onClick={() => props.onSetParent(null)}>
          <CornerLeftUp size={16} />{tr(" 독립 카드로 분리")}</button>
      ) : (
        <button disabled={count > 0} onClick={() => setChoosing('parent')}>
          <CornerDownRight size={16} />{tr(" 다른 카드의 하위 작업으로")}</button>
      )}
      {count > 0 && <p className="menu-note">{tr("하위 작업이 있는 카드는 하위로 넣을 수 없습니다.")}</p>}
      <button disabled={!!card.process} onClick={() => setChoosing('board')}>
        <FolderInput size={16} />{tr(" 다른 보드로 이동")}</button>
      {card.process && <p className="menu-note">{tr("프로세스의 단계는 다른 보드로 옮길 수 없습니다.")}</p>}
      <hr />
      <ConfirmButton
        className="danger"
        confirmText={count ? tr("하위 작업 {0}개와 함께 삭제", { 0: count }) : tr("정말 삭제")}
        onConfirm={props.onDelete}
      >
        <Trash size={16} /> {card.parentId === null ? tr("카드 삭제") : tr("하위 작업 삭제")}
      </ConfirmButton>
    </>
  );
}

function BoardChoice({ boardId, onPick }: { boardId: number; onPick: (board: BoardItem) => void }) {
  // Not into a board that was closed: its work is over.
  const boards = inListOrder(useBoards().data ?? []).filter((b) => b.id !== boardId && !b.closedAt);
  return (
    <div className="board-choice">
      <p className="menu-note">{tr("어느 보드로 옮길까요? 하위 작업, 댓글, 첨부파일도 함께 옮겨집니다.")}</p>
      {boards.map((b) => {
        const { Icon } = kindOf(b);
        return <button key={b.id} data-process={b.isProcess || undefined} onClick={() => onPick(b)}><Icon size={16} /> <span>{b.name}</span></button>;
      })}
      {!boards.length && <p className="menu-note">{tr("옮길 다른 보드가 없습니다.")}</p>}
    </div>
  );
}

/** Below the body, like the files. */
const toggled = (card: Card, id: number) => (card.labelIds.includes(id) ? card.labelIds.filter((x) => x !== id) : [...card.labelIds, id]);

/** The labels of the card, in its order, the first being the one that it shows first. */
/** The card's labels, which come off with ×, and `menu` after them to add more. */
const labelsOf = (card: Card, labels: Label[]) => card.labelIds.map((id) => labels.find((l) => l.id === id)).filter((l) => !!l);

function LabelChips(props: { card: Card; labels: Label[]; isReadOnly: boolean; onChange: (ids: number[]) => void; menu?: ReactNode }) {
  const { card } = props;
  const chosen = labelsOf(card, props.labels);
  if (!chosen.length) return null;
  return (
    <ul className="panel-labels" aria-label={tr("라벨")}>
      {chosen.map((l) => (
        <li key={l.id}>
          <CardLabel label={l} isByAi={card.aiLabelIds.includes(l.id)} />
          {!props.isReadOnly && <button className="icon-button" aria-label={tr("{0} 라벨 떼기", { 0: l.name })} title={tr("떼기")} onClick={() => props.onChange(toggled(card, l.id))}><X size={12} /></button>}
        </li>
      ))}
      {props.menu && <li className="label-add">{props.menu}</li>}
    </ul>
  );
}

/** Picking, making and changing labels: after the card's labels above its title, or beside the title while it has none. */
function LabelMenu(props: { card: Card; boardId: number; labels: Label[]; onChange: (ids: number[]) => void; isAfterLabels?: boolean; onToggle?: (open: boolean) => void }) {
  const { card, labels } = props;
  const action = useAction();
  const [editing, setEditing] = useState<Label | 'new' | null>(null);
  const toggle = (id: number) => props.onChange(toggled(card, id));

  const save = async (name: string, color: LabelColor) => {
    if (editing === 'new') {
      const { id } = await action.mutateAsync({ method: 'POST', path: `/boards/${props.boardId}/labels`, body: { name, color } });
      props.onChange([...card.labelIds, id]);
    } else if (editing) {
      await action.mutateAsync({ method: 'PATCH', path: `/labels/${editing.id}`, body: { name, color } });
    }
    setEditing(null);
  };

  return (
    <div className="label-menu">
        <Menu
          label={tr("라벨 추가")}
          title={tr("라벨 추가")}
          className={props.isAfterLabels ? 'label-add-button' : undefined}
          trigger={props.isAfterLabels ? <Plus size={14} /> : <Tag size={16} />}
          onToggle={props.onToggle}
        >
          {() =>
            editing ? (
              <LabelForm
                label={editing === 'new' ? null : editing}
                onSave={save}
                onCancel={() => setEditing(null)}
                onDelete={() => {
                  action.mutate({ method: 'DELETE', path: `/labels/${(editing as Label).id}` });
                  setEditing(null);
                }}
              />
            ) : (
              <>
                {labels.map((l) => (
                  <div className="label-option" key={l.id}>
                    <button role="menuitemcheckbox" aria-checked={card.labelIds.includes(l.id)} onClick={() => toggle(l.id)}>
                      <Tick on={card.labelIds.includes(l.id)} />
                      <CardLabel label={l} />
                    </button>
                    <button className="icon-button" aria-label={tr("{0} 라벨 수정", { 0: l.name })} onClick={() => setEditing(l)}>
                      <Pencil size={14} />
                    </button>
                  </div>
                ))}
                {labels.length > 0 && <hr />}
                <button onClick={() => setEditing('new')}>
                  <Plus size={16} />{tr(" 새 라벨")}</button>
              </>
            )
          }
        </Menu>
    </div>
  );
}

function LabelForm(props: {
  label: Label | null;
  onSave: (name: string, color: LabelColor) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(props.label?.name ?? '');
  const [color, setColor] = useState<LabelColor>(props.label?.color ?? 'blue');
  return (
    <form
      className="label-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) props.onSave(name, color).catch(() => {}); // the error is already shown as a toast
      }}
    >
      <input autoFocus maxLength={30} aria-label={tr("라벨 이름")} placeholder={tr("라벨 이름")} value={name} onChange={(e) => setName(e.target.value)} />
      <Swatches label={tr("라벨 색")} value={color} onPick={setColor} />
      <div className="form-actions">
        <button className="button small primary">{tr("저장")}</button>
        <button type="button" className="button small" onClick={props.onCancel}>{tr("취소")}</button>
        {props.label && (
          <ConfirmButton className="button small danger" confirmText={tr("모든 카드에서 삭제")} onConfirm={props.onDelete}>{tr("삭제")}</ConfirmButton>
        )}
      </div>
    </form>
  );
}

// Unsent comments survive closing the card.
const commentDrafts = new Map<number, string>();

/** How long an AI called in a comment is shown writing, at most. */
const AGENT_WAIT = 3 * 60_000;

function Comments({ card, detail, users, me, isClosed }: { card: Card; detail: CardDetail; users: User[]; me: User; isClosed?: boolean }) {
  const action = useAction();
  const [body, setBodyState] = useState(commentDrafts.get(card.id) ?? '');
  const setBody = (value: string) => {
    commentDrafts.set(card.id, value);
    setBodyState(value);
  };
  const mentions = useFieldMentions({ users, me, value: body, onChange: setBody });
  // One's own comment pushes the field down, which then has to stay in sight.
  const form = useRef<HTMLDivElement>(null);
  const hasSent = useRef(false);
  useEffect(() => {
    if (hasSent.current) form.current!.scrollIntoView({ block: 'nearest' });
    hasSent.current = false;
  }, [detail.comments.length]);
  // An AI called by name answers in a while, as a comment: until then, it is seen writing.
  const [called, setCalled] = useState<{ after: number; agents: User[]; at: number } | null>(null);
  const answered = called && called.agents.filter((a) => !detail.comments.some((m) => m.id > called.after && m.userId === a.id));
  const waiting = answered?.length && Date.now() - called!.at < AGENT_WAIT ? answered : [];
  // What they write stands where their comment will, as the model streams it; once the comment is there, it takes the
  // place of the words, which are the same. Also after a reload, while they still write.
  const aiEnabled = useAiEnabled('agents');
  const storedDrafts = useDrafts(card.id);
  const drafts = aiEnabled ? storedDrafts : [];
  const isHeld = (d: Draft) => !!d.commentId && detail.comments.some((m) => m.id === d.commentId);
  useEffect(() => {
    for (const [agentId, d] of Object.entries(drafts)) if (isHeld(d)) setDraft(card.id, Number(agentId), null);
  });
  const writing = users.flatMap((u): { agent: User; draft: Draft | null }[] => {
    const d = drafts[u.id];
    if (d && !isHeld(d)) return [{ agent: u, draft: d }];
    return !d && waiting.some((w) => w.id === u.id) ? [{ agent: u, draft: null }] : [];
  });
  useEffect(() => {
    if (!called) return;
    const timer = setTimeout(() => setCalled(null), AGENT_WAIT);
    return () => clearTimeout(timer);
  }, [called]);
  const send = () => {
    if (!body.trim() || action.isPending) return;
    const agents = [...new Set(findMentions(body, users.filter((u) => u.isAgent && u.active)).flatMap((m) => m.people))];
    action.mutate({ method: 'POST', path: `/cards/${card.id}/comments`, body: { body } }, { onSuccess: ({ id }) => {
      hasSent.current = true;
      setBody('');
      if (agents.length) setCalled({ after: id, agents, at: Date.now() });
    } });
  };
  return (
    <section data-section="comments" aria-label={tr("댓글 목록")}>
      <h3><MessageSquare size={16} />{tr("댓글 ")}{detail.comments.length > 0 && <span className="muted">{detail.comments.length}</span>}</h3>
      <ul className="comments">
        {detail.comments.map((m) => {
          const user = users.find((u) => u.id === m.userId);
          return (
            <li key={m.id}>
              {user && <Avatar user={user} size={28} />}
              <div>
                <p className="comment-head">
                  <strong>{user?.name ?? tr("알 수 없음")}</strong>
                  <time className="muted" dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
                  {m.userId === me.id && (
                    <ConfirmButton
                      className="link"
                      confirmText={tr("정말 삭제")}
                      onConfirm={() => action.mutate({ method: 'DELETE', path: `/comments/${m.id}` })}
                    >{tr("삭제")}</ConfirmButton>
                  )}
                </p>
                <div className="comment-body"><TranslatedText kind="comment" id={m.id} source={m.body}>{text => <p><MentionText text={text} users={users} me={me} /></p>}</TranslatedText></div>
              </div>
            </li>
          );
        })}
        {writing.map(({ agent, draft }) => (
          <li key={`writing-${agent.id}`} className="comment-writing" aria-busy={!draft?.commentId}>
            <Avatar user={agent} size={28} />
            <div>
              <p className="comment-head"><strong>{agent.name}</strong><span className="muted">{tr("방금")}</span></p>
              <p className="comment-body">
                {draft?.text ? <MentionText text={draft.text} users={users} me={me} /> : <span className="muted">{tr("답을 쓰고 있습니다")}</span>}
                {!draft?.commentId && <span className="caret" role="status" aria-label={tr("쓰는 중")} />}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {/* On a board closed, what was said stays, and nothing more is. */}
      {!isClosed && <div className="comment-form" ref={form}>
        <Avatar user={me} size={28} />
        <MessageComposer className="mention-field" label={tr("등록")} busy={action.isPending} disabled={!body.trim()} onSend={send}>
          {mentions.list}
          <textarea
            {...mentions.field}
            rows={2}
            maxLength={10_000}
            aria-label={tr("댓글")}
            placeholder={tr("@언급 · Enter 등록 · Shift+Enter 줄바꿈")}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (mentions.onKey(e)) return;
              if (!isEnter(e) || e.shiftKey) return;
              e.preventDefault();
              send();
            }}
          />
        </MessageComposer>
      </div>}
    </section>
  );
}
