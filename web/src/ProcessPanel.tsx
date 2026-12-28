import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { CalendarDays, CalendarPlus, LinkHorizontal, LoaderCircle, Lock, Plus, Stamp, TriangleExclamationPoint, Undo2, Workflow, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { changeOf, datesOf, daysOf, inOrder, MAX_STEPS, moveStep, plan, reschedule, type Step, withLags, withoutStep, workday, workdays } from '../../shared/process.ts';
import type { BoardDetail, Card, Column, User } from '../../shared/types.ts';
import { queryClient, useAction, useProcesses, useHolidays } from './api.ts';
import { DateField } from './Calendar.tsx';
import { DELAYS, delaysOf } from './delay.ts';
import { FlowChart, type FlowNode } from './FlowChart.tsx';
import { daysUntil, formatDay, formatDue, isWaiting, stageOf, today } from './format.ts';
import { Gantt, startLimits } from './Gantt.tsx';
import { toRow } from './timeline.ts';
import { Summary, useNotes } from './Overview.tsx';
import { people } from '../../shared/aiText.ts';
import { matchSteps } from './processAi.ts';
import { EXAMPLE_CHANGE, TalkForm, useChat } from './ProcessChat.tsx';
import { CardPreview } from './CardPreview.tsx';
import { cardPath, linkTo, navigate } from './router.ts';
import { Before, NEW_STEP, type Planned, Progress, Slack, type StepEdit, StepFields, StepTitle } from './StepParts.tsx';
import { setSetting, useSetting } from './settings.ts';
import { ConfirmButton, Dialog, SlackMark } from './ui.tsx';

/** A board made from a process: its steps beside the board, and where an open card stands. */

type Cards = { cards: Card[]; columns: Column[] };

/** The day from which the others are counted. Any will do, as long as it stays the same. */
const firstDay = (steps: Step[]) => steps.flatMap((s) => s.from ?? []).toSorted()[0] ?? today();

function toSteps({ cards, columns }: Cards): Step[] {
  const steps = cards
    .filter((c) => c.process)
    .sort((a, b) => a.process!.step - b.process!.step)
    .map((c): Step => ({
      id: c.id, title: c.title, note: '', assigneeId: c.assigneeId, days: daysOf(c), after: c.after, together: c.together,
      from: c.dueFrom?.slice(0, 10) ?? null, to: c.dueDate, start: stageOf(columns, c.columnId) === 'todo' ? null : c.startDate,
    }));
  return withLags(steps, firstDay(steps));
}

/** The cards as they will be when their steps have changed from `before` to `after`, where none is new. The server works it out the same way. */
function withSteps({ cards, columns }: Cards, before: Step[], after: Step[]): Card[] {
  const change = changeOf(before, after);
  const first = firstDay(before);
  const dates = reschedule(
    before,
    after.map((s, i) => ({ ...s, dates: datesOf(before.find((b) => b.id === s.id)!, change.steps[i]), isDone: stageOf(columns, cards.find((c) => c.id === s.id)!.columnId) === 'done' })),
    first,
  );
  const dated = withLags(after.map((s) => {
    const { from, to } = dates.get(s.id) ?? before.find((b) => b.id === s.id)!;
    return { ...s, from, to, days: from && to ? workdays(from, to) : s.days };
  }), first);
  const { slots } = plan(dated);
  return cards.filter((c) => !change.remove.includes(c.id) && !change.remove.includes(c.parentId ?? 0)).map((c) => {
    const i = dated.findIndex((s) => s.id === c.id);
    if (i < 0) return c;
    const { title, assigneeId, after: links, together, from, to, start } = dated[i];
    const { isCritical, slack } = slots.get(c.id)!;
    const { together: _, ...rest } = c;
    return {
      ...rest, ...(together?.length && { together }), title, assigneeId, after: links, startDate: start ?? c.startDate, dueDate: to ?? null,
      dueFrom: from && from !== c.dueFrom?.slice(0, 10) ? `${from}T00:00:00` : c.dueFrom,
      process: { ...c.process!, step: i + 1, total: dated.length, isCritical, slack },
    };
  });
}

/** Gives a step other dates. Once the work on it has begun, its first day is the one on which that happened. */
const withDates = (steps: Step[], id: number, from: string, to: string): Step[] =>
  steps.map((s) => {
    if (s.id !== id) return s;
    if (!s.start) return { ...s, from, to };
    return { ...s, start: from, from: from !== s.start || s.from! > to ? from : s.from, to };
  });

/** Changes the steps of the process of a board, which are its cards. */
function useProcessEdit(boardId: number) {
  const action = useAction();
  const [past, setPast] = useState<Step[][]>([]);
  const key = ['board', boardId];
  const current = () => toSteps(queryClient.getQueryData<BoardDetail>(key)!);
  /** The change that is on its way. The next one waits for it, as it may need the id of a new card. */
  const busy = useRef<Promise<unknown> | null>(null);

  async function send(edit: (steps: Step[]) => Step[], isUndo: boolean): Promise<number> {
    const before = current();
    const after = inOrder(edit(before));
    // No order means a circle, when someone else linked the same steps the other way round.
    if (!after || JSON.stringify(after) === JSON.stringify(before)) return 0;
    const change = changeOf(before, after);
    const isNew = after.some((s) => s.id < 0);
    // A deleted card cannot be brought back, so what came before that cannot either.
    if (isNew || change.remove.length) setPast([]);
    else setPast((past) => (isUndo ? past.slice(0, -1) : [...past.slice(-30), before]));
    if (!isNew) {
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<BoardDetail>(key, (old) => old && { ...old, cards: withSteps(old, before, after) });
    }
    return (await action.mutateAsync({ method: 'POST', path: `/boards/${boardId}/process`, body: change })).id;
  }

  /** Gives the id of the first new step, or 0. */
  function save(edit: (steps: Step[]) => Step[], isUndo = false): Promise<number> {
    const result = (busy.current ? busy.current.then(() => send(edit, isUndo)) : send(edit, isUndo)).catch(() => 0); // the error is already shown as a toast
    busy.current = result;
    void result.then(() => {
      if (busy.current === result) busy.current = null;
    });
    return result;
  }
  const last = past.at(-1);
  return {
    save,
    undo: last && (() => void save((steps) => {
      const ids = new Set(steps.map((s) => s.id));
      const back = last.filter((s) => ids.has(s.id)).map((s) => ({ ...s, after: s.after.filter((id) => ids.has(id)) }));
      return [...back, ...steps.filter((s) => !last.some((l) => l.id === s.id))];
    }, true)),
  };
}

/** Beside the board of a process: its flow chart, to see how far it is and to change it. */
export function ProcessPanel({ data, users, me }: { data: BoardDetail; users: User[]; me: User }) {
  const aiEnabled = useAiEnabled('process');
  useHolidays(); // drawn again when the days off change
  const { board } = data;
  const template = useProcesses().data?.find((p) => p.runs.some((r) => r.boardId === board.id));
  const { save, undo } = useProcessEdit(board.id);
  /** How the steps go is for who started the process. The others see it, and do their own steps. */
  const canEdit = board.createdBy === me.id;
  const [selected, setSelected] = useState<number | null>(null);
  const isTimed = useSetting('processView') === 'time';
  const show = (isTimed: boolean) => setSetting('processView', isTimed ? 'time' : 'flow');
  /** What the AI wants, when cards would be deleted for it. */
  const [asked, setAsked] = useState<Step[] | null>(null);
  const steps = toSteps(data);
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const chat = useChat({ id: `board-${board.id}`, name: board.name, steps }, users, me, (answer, source) => {
    // Local graph edits already carry persistent IDs, including when two cards have the same title.
    const next = matchSteps(steps, answer, source);
    if (steps.some((s) => !next.some((n) => n.id === s.id))) setAsked(next);
    else void save(() => next);
  });
  const step = chat.isBusy || !canEdit ? undefined : steps.find((s) => s.id === selected);
  /** The card of a step, to read over the flow. */
  const [peeked, setPeeked] = useState<number | null>(null);
  const peekedCard = peeked === null ? undefined : cards.get(peeked);
  /** Picking a step changes it, or, for who may not, shows its card. */
  const pick = (id: number) => {
    if (!canEdit) return setPeeked(id);
    if (!chat.isBusy) setSelected(id === selected ? null : id);
  };
  /** Pressed twice, its card, and not its settings below too, which the card has the most of. */
  const open = canEdit
    ? (id: number) => {
        setSelected(null);
        setPeeked(id);
      }
    : undefined;
  const addStep = async (after: number[]) => {
    const id = await save((steps) => [...steps, { id: -1, title: NEW_STEP, note: '', assigneeId: null, days: 1, after }]);
    if (id) setSelected(id);
  };

  // Esc leaves the step first, and then the process.
  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || (e.target as HTMLElement).matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setSelected(null);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [!step]);

  const stateOf = (c: Card) => {
    const stage = stageOf(data.columns, c.columnId);
    return stage === 'done' ? 'done' : isWaiting(c, data) ? 'waiting' : stage === 'doing' ? 'doing' : 'next';
  };
  const hasCritical = [...cards.values()].some((c) => c.process?.isCritical);
  const nodes = steps.map((s): FlowNode => {
    const card = cards.get(s.id)!;
    const state = stateOf(card);
    const row = toRow(card, data.columns, today());
    return {
      id: s.id,
      after: s.after,
      together: s.together,
      title: s.title,
      assignee: users.find((u) => u.id === s.assigneeId),
      meta: (
        <>
          {row.from && row.to && <span className="flow-days" title={state === 'done' ? tr("한 근무일") : tr("근무일")}>{workdays(row.from, row.to)}{tr("일")}</span>}
          {card.dueDate && <em data-late={(state !== 'done' && daysUntil(card.dueDate) < 0) || undefined}>{formatDue(card.dueDate)}</em>}
        </>
      ),
      isCritical: card.process!.isCritical,
      slack: card.process!.slack,
      state,
    };
  });
  const answer = chat.turns.at(-1);
  const title = board.name.endsWith(tr("프로세스")) ? board.name : tr("{0} 프로세스", { 0: board.name });
  const removed = asked ? steps.filter((s) => !asked.some((n) => n.id === s.id)) : [];

  return (
    <section className="overview process" aria-label={title}>
      <header className="panel-header">
        <h2 title={title}><Workflow size={18} />{title}</h2>
        <Progress done={nodes.filter((n) => n.state === 'done').length} total={nodes.length} />
        {canEdit && (
          <>
            <button className="icon-button" aria-label={tr("되돌리기")} title={tr("되돌리기")} disabled={!undo || chat.isBusy} onClick={undo}><Undo2 size={16} /></button>
            <button className="icon-button" aria-label={tr("단계 추가")} title={tr("단계 추가")} disabled={chat.isBusy || steps.length >= MAX_STEPS} onClick={() => void addStep([])}><Plus size={18} /></button>
          </>
        )}
        {template && <a className="button small" {...linkTo(`/templates/${template.id}`)} title={tr("이 프로세스를 만든 틀: {0}", { 0: template.name })}><Stamp size={16} />{tr(" 틀 보기")}</a>}
      </header>
      <div className="flow-facts">
        <div className="view-switch" role="group" aria-label={tr("보기")}>
          <button aria-pressed={!isTimed} onClick={() => show(false)}>{tr("흐름도")}</button>
          <button aria-pressed={isTimed} onClick={() => show(true)}>{tr("일정")}</button>
        </div>
        {isTimed ? (
          <>
            {hasCritical && <><span className="bar-key" data-critical><i />{tr(" 크리티컬 패스")}</span><span className="bar-key"><i />{tr(" 일반 작업")}</span></>}
            <span className="bar-key is-free"><i />{tr(" 여유")}</span><span className="bar-key is-planned"><i />{tr(" 처음 계획")}</span>
          </>
        ) : (
          <>
            <span className="state-key" data-state="done">{tr("완료")}</span><span className="state-key" data-state="doing">{tr("진행 중")}</span>
            <span className="state-key" data-state="next">{tr("시작할 수 있음")}</span><span className="state-key" data-state="waiting">{tr("대기")}</span>
            {hasCritical && <span className="critical-key"><i />{tr(" 크리티컬 패스")}</span>}
          </>
        )}
      </div>
      {steps.length && isTimed ? (
        <Gantt
          cards={steps.map((s) => cards.get(s.id)!)}
          columns={data.columns}
          users={users}
          selected={step?.id}
          onPick={pick}
          onOpen={open}
          tryDates={(id, from, to) => withSteps(data, steps, withDates(steps, id, from, to))}
          onDates={chat.isBusy || !canEdit ? undefined : (id, from, to) => void save((steps) => withDates(steps, id, from, to))}
        />
      ) : steps.length ? (
        <FlowChart
          nodes={nodes}
          selected={step?.id}
          onPick={pick}
          onOpen={open}
          onLeave={() => setSelected(null)}
          onMove={chat.isBusy || !canEdit ? undefined : (id, spot) => void save((steps) => moveStep(steps, id, spot))}
          assign={{ users, me, members: data.members.userIds, isDisabled: chat.isBusy || !canEdit, onChange: (id, assigneeId) => void save((steps) => steps.map((s) => (s.id === id ? { ...s, assigneeId } : s))) }}
        />
      ) : (
        <div className="flow-empty muted">
          <Workflow size={32} />
          <p>{tr("프로세스의 단계가 모두 삭제되었습니다.")}</p>
          {canEdit && <button className="button" onClick={() => void addStep([])}><Plus size={16} />{tr(" 단계 추가")}</button>}
        </div>
      )}
      {isTimed && steps.length > 0 && <Delays data={data} cards={steps.map((s) => cards.get(s.id)!)} users={users} me={me} />}
      {step ? (
        <StepDrawer
          key={step.id}
          step={step}
          steps={steps}
          users={users}
          me={me}
          members={data.members.userIds}
          onPlan={(edit) => void save(edit)}
          path={`/b/${board.id}/${cards.get(step.id)!.number}`}
          card={cards.get(step.id)!}
          data={data}
          onDates={(from, to) => void save((steps) => withDates(steps, step.id, from, to))}
          onChange={(edit) => void save((steps) => steps.map((s) => (s.id === step.id ? { ...s, ...edit(s) } : s)))}
          onAddNext={() => void addStep([step.id])}
          onDelete={() => {
            setSelected(null);
            void save((steps) => withoutStep(steps, step.id));
          }}
          onClose={() => setSelected(null)}
        />
      ) : !canEdit ? (
        <div className="process-talk">
          <p>{tr("프로세스의 흐름은 프로세스를 실행한 사람만 고칠 수 있습니다. 단계를 누르면 그 카드가 열립니다.")}</p>
        </div>
      ) : !aiEnabled ? <div className="process-talk"><p>{tr("단계를 누르거나 끌어서 편집하세요.")}</p></div> : (
        <div className="process-talk" aria-live="polite">
          {chat.isBusy ? (
            <p role="status"><LoaderCircle size={16} className="spin" />{tr(" 흐름도를 고치고 있어요 ")}<button className="link" onClick={chat.stop}>{tr("멈추기")}</button></p>
          ) : chat.error ? (
            <p className="form-error" role="alert">{chat.error}</p>
          ) : (
            <p>{answer?.role === 'ai' ? answer.text : isTimed ? tr("막대를 끌면 일정이 옮겨지고, 막대의 양 끝을 끌면 시작일과 종료일이 바뀝니다. 뒤에 오는 단계도 함께 옮겨집니다.") : tr("단계를 누르거나 끌어서 고치고, 아래에서 AI에게 말해도 됩니다. 틀은 바뀌지 않습니다.")}</p>
          )}
          <TalkForm chat={chat} placeholder={tr(EXAMPLE_CHANGE)} />
        </div>
      )}
      {peekedCard && (
        <CardPreview
          card={peekedCard}
          data={data}
          users={users}
          me={me}
          onOpen={() => {
            setPeeked(null);
            navigate(cardPath(board.id, peekedCard.number));
          }}
          onClose={() => setPeeked(null)}
        />
      )}
      {asked && (
        <Dialog label={tr("단계 삭제")} className="trash-dialog" onClose={() => setAsked(null)}>
          <h2>{tr("단계 ")}{removed.length}{tr("개를 삭제할까요?")}</h2>
          <p>{tr("AI가 고친 흐름도에는 아래 단계가 없습니다.")}</p>
          <ul className="removed">{removed.map((s) => <li key={s.id}><span className="card-key">#{cards.get(s.id)!.number}</span> {s.title}</li>)}</ul>
          <p className="muted">{tr("카드에 쓴 본문, 댓글, 첨부파일도 함께 삭제되고 되돌릴 수 없습니다.")}</p>
          <div className="form-actions">
            <button className="button" data-autofocus onClick={() => setAsked(null)}>{tr("고치지 않기")}</button>
            <button className="button danger" onClick={() => { setAsked(null); void save(() => asked); }}>{tr("삭제하고 고치기")}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** Below the time line of a process that is late: why that is, as the AI reads it from the dates and from what is written on the cards. */
function EnabledDelays({ data, cards, users, me }: { data: BoardDetail; cards: Card[]; users: User[]; me: User }) {
  const found = delaysOf(cards, data.columns, today());
  const { notes, isReady } = useNotes((found?.ids ?? []).map((id) => ({ id })));
  if (!found) return null;
  return (
    <section className="delays" aria-label={tr("지연 사유")}>
      <h3><TriangleExclamationPoint size={16} />{tr("지연 사유")}</h3>
      <Summary
        boardId={data.board.id}
        kind="delays"
        name={tr("지연 사유")}
        task={DELAYS}
        facts={isReady ? found.facts(notes, people(users)) : null}
        me={me}
        users={users}
        cards={cards.map((c) => ({ id: c.id, number: c.number, title: c.title, path: cardPath(data.board.id, c.number), hasAssignee: c.assigneeId !== null }))}
      />
    </section>
  );
}

interface StepTime {
  card: Card;
  data: Cards;
  onDates: (from: string, to: string) => void;
}

/** When a step begins and ends. Each can be changed by itself. */
function StepDates({ step, card, data, onDates }: StepTime & { step: Step }) {
  const isDone = stageOf(data.columns, card.columnId) === 'done';
  const from = step.start ?? step.from ?? null;
  const to = (isDone && card.doneDate) || step.to || null;
  if (isDone) {
    return from && to && <span className="prop fixed" title={tr("끝난 단계입니다")}><CalendarDays size={16} /> <span className="prop-name">{tr("한 날")}</span> {formatDay(from < to ? from : to)}{from < to && ` ~ ${formatDay(to)}`}</span>;
  }
  const { min, max } = startLimits(card, data);
  return (
    <div className="prop-dates">
      <DateField
        name={tr("시작일")} Icon={CalendarPlus} value={from} period={{ from, to, picks: 'from' }} min={min} max={max} isRequired
        title={step.start ? tr("일을 시작한 날") : min && tr("앞 단계가 끝난 다음 날부터 고를 수 있습니다. 종료일보다 뒤로 옮기면 종료일도 함께 옮겨집니다.")}
        onSave={(date) => onDates(date!, to && to >= date! ? to : workday(date!, step.days - 1))}
      />
      <DateField name={tr("종료일")} Icon={CalendarDays} value={to} period={{ from, to, picks: 'to' }} min={from ?? undefined} isRequired onSave={(date) => onDates(from ?? date!, date!)} />
    </div>
  );
}

/** Below the flow chart of a board: the chosen step. What else there is to it is on its card. */
function StepDrawer(props: StepEdit & Planned & StepTime & { path: string; onAddNext: () => void; onDelete: () => void; onClose: () => void }) {
  const { step, steps } = props;
  return (
    <section className="step step-drawer" aria-label={tr("단계: {0}", { 0: step.title })}>
      <header>
        <span className="card-key">{steps.indexOf(step) + 1}{tr("단계")}</span>
        <StepTitle {...props} />
        <a className="button small" {...linkTo(props.path)}>{tr("카드 열기")}</a>
        <button className="icon-button" aria-label={tr("닫기")} title={tr("닫기 (Esc)")} onClick={props.onClose}><X size={18} /></button>
      </header>
      <div className="props"><StepFields {...props} /><StepDates {...props} /></div>
      <div className="step-more">
        <Slack {...props} />
        {steps.length > 1 && <section aria-label={tr("선행 단계")}><h3>{tr("선행 단계")}</h3><Before {...props} /></section>}
      </div>
      <div className="form-actions">
        <button className="button small" disabled={steps.length >= MAX_STEPS} onClick={props.onAddNext}><Plus size={16} />{tr(" 다음 단계 추가")}</button>
        <ConfirmButton className="button small danger" confirmText={tr("카드까지 삭제")} onConfirm={props.onDelete}>{tr("단계 삭제")}</ConfirmButton>
      </div>
    </section>
  );
}

/** Where an open card stands in its process: what it waits for, and what waits for it. */
export function ProcessStrip({ card, cards, boardId, columns }: { card: Card; cards: Card[]; boardId: number; columns: { id: number; isDone: boolean }[] }) {
  if (!card.process) return null;
  const { step, total, isCritical } = card.process;
  const before = cards.filter((c) => card.after.includes(c.id));
  const next = cards.filter((c) => c.after.includes(card.id));
  const isDone = (c: Card) => !!columns.find((k) => k.id === c.columnId)?.isDone;
  const list = (title: string, found: Card[]) => found.length > 0 && (
    <p>
      <span className="muted">{title}</span>
      {found.map((c) => <a key={c.id} {...linkTo(`/b/${boardId}/${c.number}`)} data-done={isDone(c) || undefined}><LinkHorizontal size={12} /> #{c.number} {c.title}{isDone(c) && ' ✓'}</a>)}
    </p>
  );
  return (
    <section className="process-strip" aria-label={tr("프로세스에서의 위치")}>
      <p>
        <a {...linkTo(`/b/${boardId}/process`)} title={tr("프로세스 보기")}><Workflow size={16} /> <b>{total}{tr("단계 중 ")}{step}{tr("단계")}</b></a>
        {isCritical && <span className="critical-mark">{tr("크리티컬")}</span>}
        {!isDone(card) && <SlackMark card={card} />}
        {!isDone(card) && before.some((c) => !isDone(c)) && <span className="waiting-mark"><Lock size={12} />{tr(" 앞 단계를 완료해야 시작할 수 있습니다")}</span>}
      </p>
      {list(tr("앞 단계"), before)}
      {list(tr("다음 단계"), next)}
    </section>
  );
}

function Delays(props: Parameters<typeof EnabledDelays>[0]) {
  const enabled = useAiEnabled('summaries');
  return enabled ? <EnabledDelays {...props} /> : null;
}
