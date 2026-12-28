import { t as tr, messages, getLanguage } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useSensor, useSensors } from '@dnd-kit/core';
import { CalendarSync, ChevronDown, CirclePlay, Ellipsis, ListPlus, ListTodo, LoaderCircle, Lock, Plus, SquareKanban, Stamp, Undo2, Users, Workflow } from 'lucide-react';
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { daysApart, inOrder, MAX_STEPS, moveStep, plan, type Step, withoutStep, workday } from '../../shared/process.ts';
import { EVERY_NAME, type Every, REPEATS, type Repeat, repeatText, runName, repeatWeekdays } from './repeat.ts';
import { type BoardItem, type Card, type Column, isAdmin, NO_BOARDS, NO_PROCESSES, type Process, type User } from '../../shared/types.ts';
import { queryClient, useAction, useBoards, useProcesses, useUsers, useHolidays } from './api.ts';
import { TRASH } from './BoardCards.tsx';
import { Trash } from './BoardColumn.tsx';
import { Calendar } from './Calendar.tsx';
import { FlowChart, type FlowNode } from './FlowChart.tsx';
import { formatDay, formatMonthDay, today } from './format.ts';
import { Gantt } from './Gantt.tsx';
import { NameForm, useCreateTemplate } from './Pickers.tsx';
import { EXAMPLE_CHANGE, EXAMPLES, TalkForm, useChat } from './ProcessChat.tsx';
import { cardPath, linkTo, navigate, SAME_PAGE } from './router.ts';
import { Splitter, usePushed } from './Splitter.tsx';
import { Strip } from './Strip.tsx';
import { NEW_STEP, Progress, TemplateStep } from './StepParts.tsx';
import { setSetting, useSetting } from './settings.ts';
import { Avatar, ConfirmBar, ConfirmButton, Dialog, Menu, PeopleOptions, toast } from './ui.tsx';

// The list is narrow: one column of templates.
/** One column of templates. On the strip: a new template and the menu at the top, and adding a step, for the flow chart, in the middle. */
const LAYOUT = { '--columns': 1, '--tabs': 2, '--pages': 1, '--places': 1 } as CSSProperties;

/** The templates of business processes, as a board has cards: the list on the left, the flow chart of the open one on the right. */
export function Templates({ processId, me }: { processId: number | null; me: User }) {
  const aiEnabled = useAiEnabled('process');
  const { data: processes, error } = useProcesses();
  const users = useUsers().data ?? [];
  const create = useCreateTemplate();
  const [pushed, setPushed] = usePushed('mira.pushed.template');
  useEffect(() => {
    if (processId !== null) return;
    const showLibrary = () => setPushed(null);
    showLibrary();
    addEventListener(SAME_PAGE, showLibrary);
    return () => removeEventListener(SAME_PAGE, showLibrary);
  }, [processId, setPushed]);
  const [isAdding, setAdding] = useState(false);
  /** The template being dragged, as a card is on the board: to the trash, to delete it. */
  const [dragged, setDragged] = useState<Process | null>(null);
  const [trashed, setTrashed] = useState<Process | null>(null);
  /** While a step of the flow chart is dragged: whether it is over the trash. */
  const [stepOver, setStepOver] = useState<boolean | null>(null);
  const remove = useAction();
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }));
  if (error && !processes) return <div className="center-message"><p>{error.message}</p></div>;
  if (!processes) return null;

  const open = processes.find((p) => p.id === processId) ?? processes[0];
  if (!open) {
    return (
      <div className="center-message process-start">
        <Stamp size={32} />
        <h1>{isAdmin(me) ? tr("프로세스 틀을 만들어 보세요") : tr("등록된 프로세스 틀이 없습니다")}</h1>
        <p>{isAdmin(me) ? (aiEnabled ? tr("절차가 있는 업무를 AI와 함께 흐름도로 그려 둡니다. 틀로 프로세스를 만들면 단계마다 카드가 든 보드가 생깁니다.") : tr("절차가 있는 업무를 흐름도로 관리합니다. 틀로 프로세스를 만들면 단계마다 카드가 든 보드가 생깁니다.")) : tr(NO_PROCESSES)}</p>
        {isAdmin(me) && <NameForm label={tr("틀 이름")} placeholder={tr("예: 신규 입사자 온보딩")} button={tr("만들기")} onSubmit={create} />}
      </div>
    );
  }
  const deleteTemplate = (p: Process) => {
    setTrashed(null);
    // The one open goes away: the first of the others is shown.
    remove.mutate({ method: 'DELETE', path: `/processes/${p.id}` }, { onSuccess: () => p.id === open.id && navigate('/templates', { replace: true }) });
  };
  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e) => setDragged(processes.find((p) => p.id === e.active.id) ?? null)}
      onDragEnd={(e) => {
        setDragged(null);
        if (e.over?.id === TRASH && dragged) setTrashed(dragged);
      }}
      onDragCancel={() => setDragged(null)}
    >
      <div className="workspace template-workspace" style={LAYOUT} data-pushed={pushed ?? undefined}>
        <TemplateList processes={processes} open={open} users={users} me={me} isAdding={isAdmin(me) && isAdding} onAdded={() => setAdding(false)} />
        <Splitter pushed={pushed} onPush={setPushed} names={{ left: tr("틀 목록"), right: tr("흐름도") }} />
        <Editor
          key={open.id}
          process={open}
          users={users}
          me={me}
          newTemplate={
            isAdmin(me) && <button className="strip-tab primary" aria-label={tr("새 틀")} data-tip={tr("새 틀")} onClick={() => { setPushed(null); setAdding(true); }}>
              <Plus size={18} />
            </button>
          }
          trash={<Trash isDragging={!!dragged || stepOver !== null} isOver={!!stepOver} what={tr("틀이나 단계를")} isNeutral />}
          onOverTrash={setStepOver}
          onShowRight={() => setPushed((side) => (side === 'right' ? null : side))}
        />
      </div>
      <DragOverlay dropAnimation={trashed ? null : undefined}>
        {dragged && (
          <div className="card template-card lifted">
            <b>{dragged.name}</b>
            <small>{about(dragged)}</small>
          </div>
        )}
      </DragOverlay>
      {trashed && (
        <Dialog label={tr("틀 삭제")} className="trash-dialog" onClose={() => setTrashed(null)}>
          <h2>{tr("틀을 삭제할까요?")}</h2>
          <p className="card-line">{trashed.name}</p>
          <p className="muted">{trashed.runs.length > 0 && tr("이 틀로 이미 만든 보드와 카드는 그대로 남습니다. ")}{tr("되돌릴 수 없습니다.")}</p>
          <div className="form-actions">
            <button className="button" data-autofocus onClick={() => setTrashed(null)}>{tr("취소")}</button>
            <button className="button danger" onClick={() => deleteTemplate(trashed)}>{tr("삭제")}</button>
          </div>
        </Dialog>
      )}
    </DndContext>
  );
}

/** What a template holds, in a line. */
const about = (p: Process) => [p.steps.length ? tr("{0}단계 · 근무일 {1}일", { 0: p.steps.length, 1: plan(p.steps).days }) : tr("아직 단계 없음"), p.repeat ? repeatText(p.repeat) : p.isRepeated && tr("반복")].filter(Boolean).join(' · ');

/** Each template, as a card. The processes made from the open one are under it. */
function TemplateList({ processes, open, users, me, isAdding, onAdded }: { processes: Process[]; open: Process; users: User[]; me: User; isAdding: boolean; onAdded: () => void }) {
  const create = useCreateTemplate();
  const boards = useBoards().data ?? [];
  const boardName = (id: number) => boards.find((b) => b.id === id)?.name;
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [open.id]);
  return (
    <section className="board template-list" aria-label={tr("프로세스 틀 목록")}>
      <div className="toolbar">
        <h2><Stamp size={16} />{tr(" 프로세스 틀 ")}<span className="count">{processes.length}</span></h2>
      </div>
      <p className="template-intro muted">{isAdmin(me) ? tr("기존 틀을 선택해 프로세스를 시작하거나 새 틀을 만드세요.") : tr("등록된 프로세스 틀과 진행 내역을 확인할 수 있습니다.")}</p>
      <ul ref={list} className="templates">
        {isAdding && (
          <li>
            <NameForm label={tr("틀 이름")} placeholder={tr("새 틀 이름")} onSubmit={(name) => create(name).then(onAdded)} onCancel={onAdded} />
          </li>
        )}
        {processes.map((p) => {
          const into = p.boardId && boardName(p.boardId);
          const isOpen = p.id === open.id;
          return (
            <li key={p.id}>
              <TemplateCard id={p.id} isOpen={isOpen} canMove={p.createdBy === me.id}>
                <b>{p.name}</b>
                <small>{about(p)}</small>
                {into && <small className="runs-count"><SquareKanban size={14} /> {into}{tr("에 넣기")}</small>}
                {p.runs.length > 0 && <small className="runs-count"><ListTodo size={14} />{tr(" 프로세스 ")}{p.runs.length}{tr("개")}</small>}
              </TemplateCard>
              {isOpen && p.runs.length > 0 && (
                <section className="template-runs" aria-label={tr("만든 프로세스")}>
                  <ul className="work-list">
                    {p.runs.map((r) => (
                      <li key={r.id}>
                        <a {...linkTo(r.cardNumber ? cardPath(r.boardId, r.cardNumber) : `/b/${r.boardId}`)}>
                          {r.cardNumber ? <SquareKanban size={16} /> : <CirclePlay size={16} />}
                          <span className="work-title">{r.name} <small>{r.cardNumber && tr("{0}의 카드 · ", { 0: boardName(r.boardId) ?? tr("보드") })}{formatDay(r.startDate)}{tr(" 시작 · ")}{users.find((u) => u.id === r.startedBy)?.name}</small></span>
                          <Progress done={r.done} total={r.cards} />
                        </a>
                      </li>
                    ))}
                  </ul>
                  <p className="muted">{tr("틀을 고쳐도 이미 만든 프로세스는 바뀌지 않습니다.")}</p>
                </section>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A template in the list, which opens it, and which who made it drags to the trash. */
function TemplateCard({ id, isOpen, canMove, children }: { id: number; isOpen: boolean; canMove: boolean; children: ReactNode }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id, disabled: !canMove });
  return (
    <a
      ref={setNodeRef}
      className="card template-card"
      {...linkTo(`/templates/${id}`)}
      {...listeners}
      draggable={false}
      aria-current={isOpen ? 'page' : undefined}
      aria-describedby={canMove ? attributes['aria-describedby'] : undefined}
      data-open={isOpen || undefined}
      data-dragging={isDragging || undefined}
    >
      {children}
    </a>
  );
}

/**
 * The flow chart of a template, with what the AI says, or the chosen step, below it, and the strip beside it:
 * a new template, a new step, the menu of this one, and the trash.
 */
function Editor(props: { process: Process; users: User[]; me: User; newTemplate: ReactNode; trash: ReactNode; onShowRight: () => void; onOverTrash: (isOver: boolean | null) => void }) {
  const aiEnabled = useAiEnabled('process');
  useHolidays(); // drawn again when the days off change
  const { process, users, me } = props;
  const action = useAction();
  const remove = useAction(() => navigate('/templates', { replace: true }));
  const [selected, setSelected] = useState<number | null>(null);
  const [past, setPast] = useState<Step[][]>([]);
  const [isStarting, setStarting] = useState(false);
  /** A step dragged to the trash, asked about before it goes. */
  const [trashedStep, setTrashedStep] = useState<Step | null>(null);
  const chat = useChat(process, users, me, (steps) => save(() => steps));
  /** Only who made a template changes it. Anyone may carry it out. */
  const isMine = process.createdBy === me.id;
  const steps = chat.draft ?? process.steps;
  const { slots, days } = plan(steps);
  const step = isMine && !chat.isBusy ? steps.find((s) => s.id === selected) : undefined;

  const key = ['processes'];
  /** Settles when the last change is on the server. */
  const saved = useRef<Promise<unknown>>(Promise.resolve());
  const change = (patch: Partial<Process>) => {
    void queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<Process[]>(key, (old) => old?.map((p) => (p.id === process.id ? { ...p, ...patch } : p)));
    saved.current = action.mutateAsync({ method: 'PATCH', path: `/processes/${process.id}`, body: patch }).catch(() => {}); // the error is already shown as a toast
  };
  /** The steps as last changed. A change made right after another one can come before the screen shows the first. */
  const current = () => queryClient.getQueryData<Process[]>(key)?.find((p) => p.id === process.id)?.steps ?? process.steps;
  function save(edit: (steps: Step[]) => Step[], isUndo = false) {
    const before = current();
    const sorted = inOrder(edit(before));
    // No order means a circle, when someone else linked the same steps the other way round.
    if (!sorted || JSON.stringify(sorted) === JSON.stringify(before)) return;
    setPast((past) => (isUndo ? past.slice(0, -1) : [...past.slice(-30), before]));
    change({ steps: sorted });
  }
  const assign = (ids: number[], assigneeId: number | null) => save((steps) => steps.map((s) => (ids.includes(s.id) ? { ...s, assigneeId } : s)));
  const addStep = (after: number[]) => {
    const id = Math.max(0, ...current().map((s) => s.id)) + 1;
    save((steps) => [...steps, { id, title: NEW_STEP, note: '', assigneeId: null, days: 1, after }]);
    setSelected(id);
  };

  // Esc leaves a field first, and then the step, as on the board.
  useEffect(() => {
    if (selected === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement;
      if (target.matches('input, textarea, select')) target.blur();
      else setSelected(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected]);

  const nodes: FlowNode[] = steps.map((s) => ({
    id: s.id,
    after: s.after,
    together: s.together,
    title: s.title,
    assignee: users.find((u) => u.id === s.assigneeId),
    meta: <span className="flow-days">{s.days}{tr("일")}</span>,
    isCritical: slots.get(s.id)!.isCritical,
    slack: slots.get(s.id)!.slack,
  }));
  const unassigned = steps.filter((s) => s.assigneeId === null).length;
  const isMade = !process.isRepeated && process.runs.length > 0;
  const [isStopping, stop] = useState(false);
  const isEmpty = !process.steps.length;
  const answer = chat.turns.at(-1);
  const isTimed = useSetting('processView') === 'time';
  const show = (isTimed: boolean) => setSetting('processView', isTimed ? 'time' : 'flow');
  /** The time line starts on the day it runs next by itself, or else on the next working day. */
  const start = process.nextRun ?? workday(today(), 0);

  return (
    <>
      <Strip
        board={
          <>
            {props.newTemplate}
            {isMine && (
              <Menu label={tr("틀 메뉴")} tip={tr("틀 메뉴")} className="strip-tab" trigger={<Ellipsis size={18} />}>
                {(close) => <ProcessMenu name={process.name} onRename={(name) => { change({ name }); close(); }} onDelete={() => remove.mutate({ method: 'DELETE', path: `/processes/${process.id}` })} />}
              </Menu>
            )}
          </>
        }
        boardPages={[]}
        ownPages={[]}
        cardPages={[]}
        right={
          isMine && (
            <button
              className="strip-tab"
              aria-label={tr("단계 추가")}
              data-tip={tr("단계 추가")}
              disabled={chat.isBusy || steps.length >= MAX_STEPS}
              onClick={() => {
                props.onShowRight();
                addStep([]);
              }}
            >
              <ListPlus size={18} />
            </button>
          )
        }
        trash={props.trash}
        onOpen={() => {}}
      />
      <section className="overview process" aria-label={tr("프로세스 틀: {0}", { 0: process.name })}>
        <header className="panel-header">
          <h2 title={process.name}><Workflow size={18} />{process.name}</h2>
          <div className="board-tools">
            {isMine && <button className="icon-button" aria-label={tr("되돌리기")} title={tr("되돌리기")} disabled={!past.length || chat.isBusy} onClick={() => save(() => past.at(-1)!, true)}><Undo2 size={16} /></button>}
            {isAdmin(me) && <button
              className="button small primary"
              disabled={!steps.length || chat.isBusy || isMade}
              title={isMade ? tr("이미 프로세스를 만들었습니다. 또 만들려면 반복 업무를 켜세요") : tr("단계마다 카드가 든 보드를 만듭니다")}
              aria-label={tr("프로세스 만들기")}
              onClick={() => setStarting(true)}
            >
              <ListTodo size={16} /> <span>{tr("프로세스 만들기")}</span>
            </button>}
          </div>
        </header>
        <div className="flow-facts template-settings">
          <IntoPicker value={process.boardId} newBoard={isAdmin(me)} disabled={!isMine} onChange={(boardId) => change({ boardId })} />
          <label className="check" title={tr("켜면 이 틀로 여러 번 만들 수 있습니다")}>
            <input
              type="checkbox"
              checked={process.isRepeated && !isStopping}
              disabled={!isMine}
              // Turned off, what it was set to repeat on is gone: that is asked first, below.
              onChange={(e) => (e.target.checked ? (stop(false), change({ isRepeated: true })) : process.repeat ? stop(true) : change({ isRepeated: false, repeat: null, nextRun: null }))}
            />{' '}{tr("반복 업무 ")}</label>
          {/* How often, only for what is repeated. */}
          {process.isRepeated && !isStopping && <RepeatPicker process={process} disabled={!isMine} onChange={(repeat) => change(repeat ? { repeat, isRepeated: true } : { repeat, nextRun: null })} />}
        </div>
        {isStopping && process.repeat && (
          <ConfirmBar
            text={tr("반복 업무를 끄면 정해 둔 반복({0})이 지워지고, 이 틀로 더는 저절로 만들어지지 않습니다.", { 0: repeatText(process.repeat) })}
            label={tr("반복 끄기")}
            onCancel={() => stop(false)}
            onConfirm={() => change({ isRepeated: false, repeat: null, nextRun: null })}
          />
        )}
        {steps.length > 0 && (
          <p className="flow-facts">
            <span className="view-switch" role="group" aria-label={tr("보기")}>
              <button aria-pressed={!isTimed} onClick={() => show(false)}>{tr("흐름도")}</button>
              <button aria-pressed={isTimed} onClick={() => show(true)}>{tr("일정")}</button>
            </span>
            <span>{steps.length}{tr("단계")}</span>
            <span>{tr("근무일 ")}{days}{tr("일")}</span>
            {unassigned > 0 && <span>{tr("담당자 미정 ")}{unassigned}{tr("단계")}</span>}
            {nodes.some((n) => n.isCritical) && (
              <>
                <span className="critical-key" title={tr("가장 오래 걸리는 줄입니다. 여기서 늦어지면 전체 일정이 늦어집니다")}><i />{tr(" 크리티컬 패스 ")}{nodes.filter((n) => n.isCritical).length}{tr("단계")}</span>
                <span title={tr("늦어져도 전체 일정이 그대로인 일반 작업입니다")}>{tr("여유 있는 작업 ")}{nodes.filter((n) => !n.isCritical).length}{tr("단계")}</span>
              </>
            )}
          </p>
        )}
        {steps.length && isTimed ? (
          <Gantt
            cards={asCards(steps, process.name, start, me)}
            columns={[PLANNED]}
            users={users}
            selected={step?.id}
            onPick={(id) => isMine && !chat.isBusy && setSelected(id === selected ? null : id)}
            tryDates={(id, from, to) => asCards(withSpan(steps, start, id, from, to), process.name, start, me)}
            onDates={chat.isBusy || !isMine ? undefined : (id, from, to) => save((steps) => withSpan(steps, start, id, from, to))}
            onTrash={chat.isBusy || !isMine ? undefined : (id) => setTrashedStep(steps.find((s) => s.id === id) ?? null)}
            onOverTrash={props.onOverTrash}
          />
        ) : steps.length ? (
          <FlowChart nodes={nodes} selected={step?.id} onPick={(id) => isMine && !chat.isBusy && setSelected(id === selected ? null : id)} onLeave={() => setSelected(null)} onMove={chat.isBusy || !isMine ? undefined : (id, spot) => save((steps) => moveStep(steps, id, spot))} onTrash={(id) => setTrashedStep(steps.find((s) => s.id === id) ?? null)} onOverTrash={props.onOverTrash} assign={{ users, me, isDisabled: chat.isBusy || !isMine, onChange: (id, assigneeId) => assign([id], assigneeId) }} />
        ) : (
          <div className="flow-empty muted">
            <Workflow size={32} />
            <p>{chat.isBusy ? tr("흐름도를 그리고 있습니다.") : isMine ? (aiEnabled ? tr("아래에서 AI에게 어떤 업무인지 말하면 여기에 흐름도가 그려집니다.") : tr("단계를 추가해 업무 절차를 구성하세요.")) : tr("아직 단계가 없습니다.")}</p>
            {!chat.isBusy && isMine && <button className="button" onClick={() => addStep([])}><Plus size={16} />{tr(" 직접 단계 추가")}</button>}
          </div>
        )}
        {step ? (
          <TemplateStep
            key={step.id}
            step={step}
            steps={steps}
            users={users}
            me={me}
            onPlan={(edit) => save(edit)}
            onChange={(edit) => save((steps) => steps.map((s) => (s.id === step.id ? { ...s, ...edit(s) } : s)))}
            onAddNext={() => addStep([step.id])}
            onDelete={() => {
              setSelected(null);
              save((steps) => withoutStep(steps, step.id));
            }}
            onClose={() => setSelected(null)}
          />
        ) : !isMine ? (
          <div className="process-talk">
            <p>{tr("프로세스 틀은 만든 사람만 고칠 수 있습니다. ")}{isAdmin(me) ? tr("이 틀로 프로세스를 만들 수는 있고, 만들 때 단계마다 담당자를 정할 수 있습니다.") : tr(NO_PROCESSES)}</p>
          </div>
        ) : !aiEnabled ? <div className="process-talk"><p>{tr("단계를 추가하거나 끌어서 업무 절차를 편집하세요.")}</p></div> : (
          <div className="process-talk" aria-live="polite">
            {chat.isBusy ? (
              <p role="status"><LoaderCircle size={16} className="spin" /> {isEmpty ? tr("흐름도를 그리고 있어요") : tr("흐름도를 고치고 있어요")} <button className="link" onClick={chat.stop}>{tr("멈추기")}</button></p>
            ) : chat.error ? (
              <p className="form-error" role="alert">{chat.error}</p>
            ) : (
              <p>{answer?.role === 'ai' ? answer.text : isEmpty ? tr("어떤 업무인지 알려 주세요. 단계, 담당자, 걸리는 날을 함께 말하면 더 정확합니다.") : tr("단계를 누르거나 끌어서 고치고, 아래에서 AI에게 말해도 됩니다.")}</p>
            )}
            {isEmpty && !chat.turns.length && !chat.isBusy && (
              <div className="talk-examples">
                {EXAMPLES.map((e) => <button key={e} className="button small" onClick={() => chat.send(e)}>{e}</button>)}
              </div>
            )}
            <TalkForm chat={chat} placeholder={isEmpty ? tr("예: 신규 입사자 온보딩. 계정 발급은 내가 하고 장비 준비와 동시에 진행") : tr(EXAMPLE_CHANGE)} />
          </div>
        )}
        {isStarting && isAdmin(me) && <StartDialog process={process} days={days} users={users} me={me} onAssign={isMine ? assign : undefined} whenSaved={() => saved.current} onClose={() => setStarting(false)} />}
        {trashedStep && (
          <Dialog label={tr("단계 삭제")} className="trash-dialog" onClose={() => setTrashedStep(null)}>
            <h2>{tr("단계를 삭제할까요?")}</h2>
            <p className="card-line">{steps.findIndex((s) => s.id === trashedStep.id) + 1}{tr("단계 ")}{trashedStep.title}</p>
            <p className="muted">{tr("앞뒤 단계는 바로 이어집니다. 되돌리기로 살릴 수 있습니다.")}</p>
            <div className="form-actions">
              <button className="button" data-autofocus onClick={() => setTrashedStep(null)}>{tr("취소")}</button>
              <button
                className="button danger"
                onClick={() => {
                  if (selected === trashedStep.id) setSelected(null);
                  save((steps) => withoutStep(steps, trashedStep.id));
                  setTrashedStep(null);
                }}
              >{tr("삭제")}</button>
            </div>
          </Dialog>
        )}
      </section>
    </>
  );
}

function ProcessMenu(props: { name: string; onRename: (name: string) => void; onDelete: () => void }) {
  const [name, setName] = useState<string | null>(null);
  if (name !== null) {
    return (
      <form className="label-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) props.onRename(name.trim()); }}>
        <input autoFocus maxLength={60} aria-label={tr("프로세스 이름")} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        <div className="form-actions"><button className="button small primary" disabled={!name.trim()}>{tr("저장")}</button></div>
      </form>
    );
  }
  return (
    <>
      <button onClick={() => setName(props.name)}>{tr("이름 바꾸기")}</button>
      <hr />
      <ConfirmButton className="danger" confirmText={tr("정말 삭제")} onConfirm={props.onDelete}>{tr("틀 삭제")}</ConfirmButton>
      <p className="menu-note">{tr("이미 만든 카드는 보드에 남습니다.")}</p>
    </>
  );
}

// ---- Making cards ----

function StartDialog(props: {
  process: Process;
  days: number;
  users: User[];
  me: User;
  /** Changes the template. Without it who does what holds only for this time. */
  onAssign?: (ids: number[], assigneeId: number | null) => void;
  whenSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { process, days, users, me, onClose } = props;
  const [chosen, setChosen] = useState<Record<number, number | null>>({});
  const onAssign = props.onAssign ?? ((ids: number[], assigneeId: number | null) => setChosen((now) => ({ ...now, ...Object.fromEntries(ids.map((id) => [id, assigneeId])) })));
  const [start, setStart] = useState(() => workday(today(), 0));
  // Named as what it makes by itself is, by its week or month, until another name is written.
  const nameFor = (start: string) => (process.repeat ? runName(process.name, process.repeat.every, start) : process.isRepeated ? tr("{0} {1}회차", { 0: process.name, 1: process.runs.length + 1 }) : process.name);
  const [written, setName] = useState<string | null>(null);
  const name = written ?? nameFor(start);
  // 일반멤버 make no boards: what they make goes into their own one, unless the template says another.
  const own = (useBoards().data ?? []).find((b) => b.isPersonal)?.id ?? null;
  const [chosenInto, setInto] = useState(process.boardId);
  /** Who sees the board it makes: the team, or the one who makes it and those who do its steps. */
  const [isPublic, setPublic] = useState(false);
  const into = chosenInto ?? (isAdmin(me) ? null : own);
  const action = useAction();
  const steps = process.steps.map((s) => (s.id in chosen ? { ...s, assigneeId: chosen[s.id] } : s));
  const unassigned = steps.filter((s) => s.assigneeId === null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await props.whenSaved(); // the server makes the cards from the steps as it knows them
    const { boardId, cardNumber } = await action.mutateAsync({ method: 'POST', path: `/processes/${process.id}/run`, body: { name: name.trim(), startDate: start, assignees: chosen, boardId: into, ...(into === null && { isPublic }) } });
    toast(cardNumber ? tr("하위 작업 {0}개가 든 카드를 만들었습니다.", { 0: steps.length }) : tr("카드 {0}개가 든 프로세스를 만들었습니다.", { 0: steps.length }));
    onClose();
    navigate(cardNumber ? cardPath(boardId, cardNumber) : `/b/${boardId}`);
  };
  return (
    <Dialog label={tr("프로세스 만들기")} className="start-dialog" onClose={onClose}>
      <h2>{tr("프로세스 만들기")}</h2>
      <form onSubmit={(e) => void submit(e).catch(() => setBusy(false))}>
        <div>
          <label>{tr("이름 ")}<input required maxLength={60} data-autofocus value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
            <small>{process.isRepeated ? tr("누구의 일인지, 몇 월 일인지 적으면 구분하기 쉽습니다. ") : ''}{into ? tr("이 이름으로 카드가 생기고, 단계는 그 하위 작업이 됩니다.") : tr("이 이름으로 보드가 생깁니다.")}</small>
          </label>
          <label>{tr("만드는 곳 ")}<IntoSelect value={into} newBoard={isAdmin(me)} onChange={setInto} />
          </label>
          {into === null && (
            <div className="start-reach">
              <span>{tr("공개 범위")}</span>
              <div className="segments" role="group" aria-label={tr("공개 범위")}>
                <button type="button" aria-pressed={isPublic} onClick={() => setPublic(true)}><Users size={14} />{tr(" 공개")}</button>
                <button type="button" aria-pressed={!isPublic} onClick={() => setPublic(false)}><Lock size={14} />{tr(" 비공개")}</button>
              </div>
              <small>{isPublic ? tr("외부를 뺀 팀원 모두가 보고 일합니다.") : tr("나와 단계 담당자만 보고 일합니다.")}</small>
            </div>
          )}
          <dl>
            <dt>{into ? tr("하위 작업") : tr("카드")}</dt><dd>{steps.length}{tr("개")}</dd>
            <dt>{tr("시작")}</dt><dd>{formatDay(workday(start, 0))}</dd>
            <dt>{tr("끝")}</dt><dd>{formatDay(workday(start, days - 1))} <small>{tr("근무일 ")}{days}{tr("일")}</small></dd>
          </dl>
          <section className="start-people" aria-label={tr("담당자")}>
            <header>
              <h3>{tr("담당자")}</h3>
              {unassigned.length > 1 && (
                <select aria-label={tr("담당자 없는 단계 모두 지정")} value="" onChange={(e) => onAssign(unassigned.map((s) => s.id), Number(e.target.value))}>
                  <option value="" disabled>{tr("빈 단계 ")}{unassigned.length}{tr("개 한 번에 지정")}</option>
                  {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}{u.id === me.id ? tr(" (나)") : ''}</option>)}
                </select>
              )}
            </header>
            <ol>
              {steps.map((s, i) => {
                const assignee = users.find((u) => u.id === s.assigneeId);
                return (
                  <li key={s.id} data-empty={!assignee || undefined}>
                    <span className="card-key">{i + 1}</span>
                    <span title={s.title}>{s.title}</span>
                    {assignee && <Avatar user={assignee} size={20} />}
                    <select aria-label={tr("{0} 담당자", { 0: s.title })} value={s.assigneeId ?? ''} onChange={(e) => onAssign([s.id], Number(e.target.value) || null)}>
                      <PeopleOptions users={users} me={me} chosen={s.assigneeId} />
                    </select>
                  </li>
                );
              })}
            </ol>
          </section>
          <button className="button primary" disabled={busy || !name.trim()}>{tr("만들기")}</button>
        </div>
        <section aria-label={tr("시작일")}>
          <h3>{tr("시작일")}</h3>
          <Calendar value={start} onPick={(date) => date && setStart(date)} isInline />
        </section>
      </form>
    </Dialog>
  );
}

/** The time line of a template: the steps as cards that nobody has begun, from `start`. */
const PLANNED: Column = messages({ id: 0, name: '할 일', isDone: false, color: 'gray' });
/**
 * A step of a template with the dates its bar was dragged to on the time line that begins on `start`: how many working
 * days it takes, and how many it waits after what it waits for. It cannot begin before that.
 */
function withSpan(steps: Step[], start: string, id: number, from: string, to: string): Step[] {
  const { slots } = plan(steps);
  return steps.map((s) => {
    if (s.id !== id) return s;
    const base = slots.get(s.id)!.start - (s.lag ?? 0);
    const lag = Math.max(0, daysApart(start, workday(from, 0)) - base);
    const days = Math.max(1, daysApart(start, workday(to, 0)) + 1 - base - lag);
    const { lag: _, ...rest } = s;
    return lag ? { ...rest, lag, days } : { ...rest, days };
  });
}

function asCards(steps: Step[], name: string, start: string, me: User): Card[] {
  const { slots } = plan(steps);
  return steps.map((s, i): Card => {
    const { start: first, end, isCritical, slack } = slots.get(s.id)!;
    return {
      id: s.id, number: i + 1, parentId: null, columnId: PLANNED.id, title: s.title, priority: 'medium',
      dueDate: workday(start, end - 1), startDate: null, doneDate: null, dueFrom: `${workday(start, first)}T00:00:00`,
      createdBy: me.id, assigneeId: s.assigneeId, labelIds: [], aiLabelIds: [], checkDone: 0, checkTotal: 0, commentCount: 0, fileCount: 0,
      updatedAt: '', after: s.after, together: s.together,
      process: { runId: 0, name, step: i + 1, total: steps.length, isCritical, slack, planned: { from: null, to: null } },
    };
  });
}

/** Where what is made from a template goes: a board of its own, or a card with subtasks in a board there is. */
/** `newBoard`: whether the user may make a board, as 서브관리자 and 슈퍼관리자 may. */
function IntoSelect({ value, newBoard, disabled, onChange, ...rest }: { value: number | null; newBoard: boolean; disabled?: boolean; onChange: (boardId: number | null) => void; 'aria-label'?: string }) {
  const boards = (useBoards().data ?? []).filter((b: BoardItem) => (!b.isProcess && !b.isTutorial && !b.closedAt) || b.id === value);
  return (
    <select {...rest} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(Number(e.target.value) || null)}>
      <option value="" disabled={!newBoard} title={newBoard ? undefined : tr(NO_BOARDS)}>{tr("새 보드로 만들기")}</option>
      {boards.map((b) => <option key={b.id} value={b.id}>{b.name}{tr(" 보드에 넣기")}</option>)}
    </select>
  );
}

function IntoPicker(props: { value: number | null; newBoard: boolean; disabled?: boolean; onChange: (boardId: number | null) => void }) {
  return (
    <label className="monthly" title={tr("새 보드로 만들거나, 고른 보드에 카드 하나로 넣습니다. 단계는 그 카드의 하위 작업이 됩니다")}>
      <SquareKanban size={16} />
      <Choice disabled={props.disabled}>
        <IntoSelect {...props} aria-label={tr("만드는 곳")} />
      </Choice>
    </label>
  );
}

/** A list to choose from, marked as one, as the board picker is: the bare word would not say so. */
function Choice({ disabled, children }: { disabled?: boolean; children: ReactNode }) {
  return (
    <>
      {children}
      {!disabled && <ChevronDown className="choice-mark" size={14} aria-hidden />}
    </>
  );
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
/** The days of a month, as many as it can have: 29 in February. */
const daysIn = (month: number) => new Date(Date.UTC(2024, month, 0)).getUTCDate();
const FIRST: Record<Every, number> = { day: 1, week: 1, month: 1, quarter: 1, year: 101 };

/** How often the template makes something by itself, as if its maker pressed the button. */
function RepeatPicker({ process, disabled, onChange }: { process: Process; disabled: boolean; onChange: (repeat: Repeat | null) => void }) {
  const { repeat } = process;
  const next = process.nextRun;
  const on = (value: number) => repeat && onChange({ ...repeat, on: value });
  const month = repeat?.every === 'year' ? Math.floor(repeat.on / 100) : 1;
  return (
    <label className="monthly" title={tr("고른 날마다 이 틀로 저절로 만들어집니다. 그 날짜가 없는 달에는 말일에 만들어집니다")}>
      <CalendarSync size={16} />
      <Choice disabled={disabled}><select aria-label={tr("자동으로 만들기")} value={repeat?.every ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? { every: e.target.value as Every, on: FIRST[e.target.value as Every] } : null)}>
        <option value="">{tr("자동으로 만들지 않음")}</option>
        {REPEATS.map((every) => <option key={every} value={every}>{EVERY_NAME[every]}</option>)}
      </select></Choice>
      {repeat?.every === 'week' && (
        <Choice disabled={disabled}><select aria-label={tr("요일")} value={repeat.on} disabled={disabled} onChange={(e) => on(Number(e.target.value))}>
          {repeatWeekdays().map((d, i) => <option key={i} value={i + 1}>{d}</option>)}
        </select></Choice>
      )}
      {(repeat?.every === 'month' || repeat?.every === 'quarter') && (
        <Choice disabled={disabled}><select aria-label={tr("날짜")} value={repeat.on} disabled={disabled} onChange={(e) => on(Number(e.target.value))}>
          {DAYS.map((d) => <option key={d} value={d}>{repeat.every === 'quarter' ? tr("첫 달 ") : ''}{d}{tr("일")}</option>)}
        </select></Choice>
      )}
      {repeat?.every === 'year' && (
        <>
          <Choice disabled={disabled}><select aria-label={tr("월")} value={month} disabled={disabled} onChange={(e) => { const m = Number(e.target.value); on(m * 100 + Math.min(repeat.on % 100, daysIn(m))); }}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Intl.DateTimeFormat(getLanguage(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, i, 1)))}</option>)}
          </select></Choice>
          <Choice disabled={disabled}><select aria-label={tr("날짜")} value={repeat.on % 100} disabled={disabled} onChange={(e) => on(month * 100 + Number(e.target.value))}>
            {DAYS.slice(0, daysIn(month)).map((d) => <option key={d} value={d}>{d}{tr("일")}</option>)}
          </select></Choice>
        </>
      )}
      {next && repeat && <small>{tr("다음 ")}{formatMonthDay(process.nextRun!)}</small>}
    </label>
  );
}
