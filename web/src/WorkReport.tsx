import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { useQueries } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ClipboardList, Copy, ListTree, Plus, Sparkles, Square, SquareCheck, Workflow, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { today } from '../../shared/format.ts';
import { isSuper, type BoardDetail, type CardDetail, type User, type WorkReportSettings } from '../../shared/types.ts';
import { withReport } from '../../shared/workReportAi.ts';
import { addDays, mondayOf } from '../../shared/weekly.ts';
import { GOES_ON, lineText, slashed, MOST_SOURCES, MOST_WEEKS, moved, NO_SETTINGS, type Line, type Period, periodHead, periodOf, REPORT_HEADING, type ReportItem, type Source, type Task, workReport, workReportHtml, workReportText } from '../../shared/workReport.ts';
import { rightsOf } from '../../shared/ownership.ts';
import { api, boardQuery, queryClient, refreshAll, useAction, useBoards, useReportItems, useWorkReport } from './api.ts';
import { copyRich } from './clipboard.ts';
import { cardPath, linkTo } from './router.ts';
import { Menu, toast } from './ui.tsx';
import { type DraftCard, ReportDraft } from './WorkReportAi.tsx';

/**
 * The 주간업무 of a team in the form its office keeps: two periods side by side, made of the cards of the board and of
 * the boards it takes in, to be copied into a 한글 document.
 */
export function WorkReport({ data, users, me, title, form }: { data: BoardDetail; users: User[]; me: User; title: string; form: ReactNode }) {
  const aiEnabled = useAiEnabled('reportDrafts');
  const { board } = data;
  /** Someone's own board, which has all their cards: it is their report, and takes in no other board. */
  const isOwn = !!data.given;
  const team = isOwn ? me.name : board.name;
  const settingsQuery = useWorkReport(board.id);
  const saved = settingsQuery.data ?? NO_SETTINGS;
  const save = useAction();
  /** Shown at once, and each change made on the last, while the server is still saving them. */
  const change = (to: Partial<WorkReportSettings>) => {
    const key = ['board', board.id, 'work-report'];
    const next = { ...(queryClient.getQueryData<WorkReportSettings>(key) ?? saved), ...to };
    void queryClient.cancelQueries({ queryKey: key, exact: true }); // what it would bring is from before
    queryClient.setQueryData(key, next);
    save.mutate({ method: 'PUT', path: `/boards/${board.id}/work-report`, body: next });
  };

  // The week it is published in: the first period ends with it, and the second starts after it.
  const [week, setWeek] = useState(() => mondayOf(today()));
  const [before, after] = saved.weeks;
  const periods: [Period, Period] = [periodOf(addDays(week, -7 * (before - 1)), before), periodOf(addDays(week, 7), after)];

  const boards = useBoards().data ?? [];
  const sourceData = useQueries({ queries: saved.sources.map((s) => boardQuery(s.boardId)) });
  const ours = data.members.userIds ?? [];
  const sources: Source[] = [
    { board, isRun: false, cards: data.cards, columns: data.columns, onlyOf: null },
    ...saved.sources.flatMap((s, i) => {
      const d = sourceData[i]?.data;
      return d ? [{ board: d.board, isRun: !!boards.find((b) => b.id === s.boardId)?.isProcess, cards: d.cards, columns: d.columns, onlyOf: s.onlyOurs ? ours : null }] : [];
    }),
  ];
  // What is shown asks for the ㆍ of its cards, and is shown again with them.
  const ids = [...new Set(workReport(sources, periods, saved, () => []).flatMap((t) => t.sides.flat().map((l) => /^c(\d+)@/.exec(l.key ?? '')?.[1]).filter((id) => id !== undefined).map(Number)))];
  const tasksIds = [...new Set(workReport(sources, periods, saved, () => []).flatMap((t) => (/^c(\d+)$/.exec(t.key) ? [Number(t.key.slice(1))] : [])))];
  const said = useReportItems(ids, tasksIds).data;
  /** What a card says: its own list, or else the AI's draft. */
  const listOf = (id: number): ReportItem[] => said?.items[id] ?? (aiEnabled ? said?.drafts[id]?.map((it) => ({ ...it, isDraft: true })) : undefined) ?? [];
  const tasks = workReport(sources, periods, saved, listOf);
  const writing = aiEnabled ? said?.writing.length ?? 0 : 0;
  /** Whether the AI is writing the draft of a 과제 now, or it waits its turn. */
  const stateOf = (task: Task): 'now' | 'waits' | null => {
    if (!aiEnabled) return null;
    const id = Number(/^c(\d+)$/.exec(task.key)?.[1]);
    if (!said?.writing.includes(id)) return null;
    return said.now === id ? 'now' : 'waits';
  };
  const nameOf = (id: number) => users.find((u) => u.id === id)?.name ?? '';
  const total = tasks.reduce((n, t) => n + Math.max(1, ...t.sides.map((s) => s.length)), 0) + Math.max(0, tasks.length - 1);

  const copy = () => {
    const html = workReportHtml(team, periods, tasks, nameOf);
    const plain = workReportText(periods, tasks, nameOf);
    if (copyRich(html, plain)) toast(tr("표를 복사했습니다. 한글 2022에서 글자만 들어가면 Ctrl+Alt+V(골라 붙이기)에서 HTML 형식을 고르세요."));
    else toast(tr("복사하지 못했습니다. 브라우저가 클립보드를 막았을 수 있습니다."));
  };

  const setDate = (key: string, to: string) => {
    const dates = { ...saved.dates };
    if (to.trim()) dates[key] = to.trim();
    else delete dates[key];
    change({ dates });
  };
  const move = (task: Task, by: -1 | 1) => change({ order: moved(tasks, task.key, by) });

  // A 과제 that is a card, which the AI can write the list under 보고 of, for who may change it.
  const [drafting, setDrafting] = useState<DraftCard | null>(null);
  const draftOf = (task: Task): DraftCard | null => {
    if (!aiEnabled) return null;
    for (const s of sources) {
      const card = s.cards.find((c) => `c${c.id}` === task.key);
      if (card) return rightsOf(card, s.cards, me.id, false, isSuper(me) && !card.from).work ? { card, columns: s.columns, subtasks: s.cards.filter((c) => c.parentId === card.id) } : null;
    }
    return null;
  };
  const span = (p: Period) => `${slashed(p.from)}~${slashed(addDays(p.to, -2))}`;

  /** The card and the item of its list that a line of a body or a draft is, if the user may change that card. */
  const placeOf = (l: Line) => {
    const m = /^c(\d+)i(\d+)@/.exec(l.key ?? '');
    if (!m) return null;
    const id = Number(m[1]);
    for (const s of sources) {
      const card = s.cards.find((c) => c.id === id);
      if (card) return rightsOf(card, s.cards, me.id, false, isSuper(me) && !card.from).work ? { card, n: Number(m[2]) } : null;
    }
    return null;
  };
  const editable = (l: Line) => placeOf(l) !== null;
  /** A line written anew, or taken away when emptied, with what is under it: the card's list goes into its body so. */
  const saveLine = async (l: Line, to: string) => {
    const place = placeOf(l);
    if (!place) return;
    const list = listOf(place.card.id).map(({ isDraft: _, ...it }) => it);
    const it = list[place.n];
    if (!it || to === it.text) return;
    let next: ReportItem[];
    if (to) next = list.map((x, i) => (i === place.n ? { ...x, text: to } : x));
    else {
      let end = place.n + 1;
      while (it.depth === 0 && end < list.length && list[end].depth === 1) end++;
      next = [...list.slice(0, place.n), ...list.slice(end)];
    }
    try {
      const detail = await api<CardDetail>('GET', `/cards/${place.card.id}`);
      await api('PATCH', `/cards/${place.card.id}`, { description: withReport(detail.description, next) });
    } catch (e) {
      toast(e instanceof Error ? e.message : tr("고치지 못했습니다."));
    }
    void refreshAll();
  };
  const canAdd = boards.filter((b) => !b.isPersonal && !b.isTutorial && b.id !== board.id && !saved.sources.some((s) => s.boardId === b.id));

  return (
    <section className="overview report work-report" aria-label={tr("주간업무")}>
      <header className="panel-header">
        <h2><ClipboardList size={18} />{title}</h2>
        {form}
        <button className="button" onClick={copy} disabled={!tasks.length}><Copy size={14} />{tr(" 표 복사")}</button>
      </header>
      <div className="panel-body">
        <div className="work-controls">
          <div className="work-week" role="group" aria-label={tr("기준 주")}>
            <button type="button" className="icon-button" aria-label={tr("이전 주")} title={tr("이전 주")} onClick={() => setWeek(addDays(week, -7))}><ChevronLeft size={16} /></button>
            <span>{week === mondayOf(today()) ? tr("이번 주 기준") : tr("{0} 기준", { 0: periodHead(periodOf(week, 1)) })}</span>
            <button type="button" className="icon-button" aria-label={tr("다음 주")} title={tr("다음 주")} onClick={() => setWeek(addDays(week, 7))}><ChevronRight size={16} /></button>
            {week !== mondayOf(today()) && <button type="button" className="link" onClick={() => setWeek(mondayOf(today()))}>{tr("이번 주로")}</button>}
          </div>
          {([tr("앞 기간"), tr("뒤 기간")] as const).map((name, i) => (
            <label key={name} className="work-span">
              {name}
              <select value={saved.weeks[i]} onChange={(e) => change({ weeks: saved.weeks.map((w, j) => (j === i ? Number(e.target.value) : w)) as [number, number] })}>
                {Array.from({ length: MOST_WEEKS }, (_, n) => <option key={n} value={n + 1}>{n + 1}{tr("주")}</option>)}
              </select>
            </label>
          ))}
        </div>

        {!isOwn && <div className="work-sources" role="group" aria-label={tr("가져올 보드")}>
          <span className="work-source is-base" title={tr("이 보드의 카드는 모두 들어갑니다.")}>{board.name}</span>
          {saved.sources.map((s, i) => {
            const b = sourceData[i]?.data?.board ?? boards.find((x) => x.id === s.boardId);
            const isRun = boards.find((x) => x.id === s.boardId)?.isProcess;
            return (
              <span key={s.boardId} className="work-source">
                {isRun && <Workflow size={14} aria-label={tr("프로세스")} />}
                {b?.name ?? '…'}
                <label title={tr("이 보드 멤버가 맡은 카드만 가져옵니다.")}>
                  <input type="checkbox" checked={s.onlyOurs} onChange={(e) => change({ sources: saved.sources.map((o) => (o.boardId === s.boardId ? { ...o, onlyOurs: e.target.checked } : o)) })} />{tr("우리 팀 담당만 ")}</label>
                <button type="button" className="icon-button" aria-label={tr("{0} 빼기", { 0: b?.name ?? tr("보드") })} title={tr("빼기")} onClick={() => change({ sources: saved.sources.filter((o) => o.boardId !== s.boardId) })}><X size={14} /></button>
              </span>
            );
          })}
          {saved.sources.length < MOST_SOURCES && canAdd.length > 0 && (
            <Menu label={tr("보드 추가")} className="link" trigger={<><Plus size={14} />{tr(" 보드 추가")}</>}>
              {(close) => canAdd.map((b) => (
                <button key={b.id} type="button" onClick={() => {
                  close();
                  change({ sources: [...saved.sources, { boardId: b.id, onlyOurs: true }] });
                }}>
                  {b.isProcess && <Workflow size={14} />}{b.name}
                </button>
              ))}
            </Menu>
          )}
        </div>}

        {writing > 0 && <p className="work-writing" role="status"><Sparkles size={14} />{tr("AI가 보고 목록 초안 ")}{writing}{tr("개를 쓰고 있습니다. 다 쓰는 대로 표에 들어갑니다.")}</p>}
        {tasks.length ? (
          <div className="work-paper">
            <table className="work-table">
              <colgroup><col style={{ width: '4%' }} /><col style={{ width: '33%' }} /><col style={{ width: '9%' }} /><col style={{ width: '33%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: 70 }} /></colgroup>
              <thead>
                <tr><th aria-label={tr("부서")} /><th>{periodHead(periods[0])}</th><th>{tr("완료일정")}</th><th>{periodHead(periods[1])}</th><th>{tr("완료일정")}</th><th>{tr("담당")}</th><th aria-label={tr("순서")} /></tr>
              </thead>
              <tbody>
                {tasks.flatMap((task, ti) => {
                  const height = Math.max(1, ...task.sides.map((s) => s.length));
                  const name = task.sides.flat()[0]?.text;
                  const isLast = ti === tasks.length - 1;
                  const state = stateOf(task);
                  // Said once, by the first ◇ of the 과제.
                  const firstSide = task.sides.findIndex((s) => s.length > 0);
                  // Set apart by an empty row, as in the form, which has no lines between them.
                  const gap = ti > 0 ? [<tr key={`${task.key}-gap`} className="work-gap" aria-hidden><td /><td /><td /><td /><td /><td className="work-order" /></tr>] : [];
                  return [...gap, ...Array.from({ length: height }, (_, i) => (
                    <tr key={`${task.key}-${i}`} className={isLast && i === height - 1 ? 'is-end' : undefined} data-writing={state ?? undefined}>
                      {ti === 0 && i === 0 && <td className="work-team" rowSpan={total}>{[...team.replace(/\s+/g, '')].map((ch, k) => <span key={k}>{ch}</span>)}</td>}
                      {task.sides.map((side, si) => {
                        const l = side[i];
                        return [
                          <td key={`t${si}`} className="work-line" data-mark={l?.mark} data-draft={l?.isDraft || undefined} title={l?.isDraft ? tr("AI 초안: 고치면 카드 본문의 보고 목록이 됩니다") : undefined}>
                            {l && (editable(l) ? <LineCell line={l} onSave={(to) => void saveLine(l, to)} /> : <LineFace line={l} />)}
                            {state && i === 0 && si === firstSide && (
                              <span className="work-ai" data-state={state} role="status" title={state === 'now' ? tr("AI가 이 과제의 보고 목록 초안을 쓰고 있습니다. 다 쓰면 표에 들어갑니다.") : tr("AI가 앞의 초안을 다 쓰면 이 과제를 씁니다.")}>
                                <Sparkles size={12} />{state === 'now' ? tr("AI 쓰는 중") : tr("AI 대기")}
                              </span>
                            )}
                          </td>,
                          <td key={`d${si}`} className="work-date">{l?.key && <DateCell value={l.date} auto={l.auto} isWritten={l.date !== l.auto} label={tr("{0} 완료일정", { 0: l.text })} onSave={(to) => setDate(l.key!, to === l.auto ? '' : to)} />}</td>,
                        ];
                      })}
                      {i === 0 && <td className="work-who" data-end={isLast || undefined} rowSpan={height}>{task.who.map((id) => <span key={id}>{nameOf(id)}</span>)}</td>}
                      {i === 0 && (
                        <td className="work-order" rowSpan={height}>
                          {draftOf(task) && <button type="button" className="icon-button" aria-label={tr("{0} AI 보고 정리", { 0: name })} title={tr("AI 보고 정리: 본문과 댓글로 보고 목록을 씁니다")} onClick={() => setDrafting(draftOf(task))}><Sparkles size={14} /></button>}
                          <button type="button" className="icon-button" aria-label={tr("{0} 위로", { 0: name })} title={tr("위로")} disabled={ti === 0} onClick={() => move(task, -1)}><ArrowUp size={14} /></button>
                          <button type="button" className="icon-button" aria-label={tr("{0} 아래로", { 0: name })} title={tr("아래로")} disabled={ti === tasks.length - 1} onClick={() => move(task, 1)}><ArrowDown size={14} /></button>
                        </td>
                      )}
                    </tr>
                  ))];
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{tr("이 두 기간에 한 일과 할 일이 없습니다. 기간에 걸친 카드와 그 하위 작업이 여기에 모입니다.")}</p>
        )}
        <p className="muted work-help">{tr("◇는 카드 제목입니다. 하위 작업은 번호가 붙은 - 줄(")}<ListTree size={12} />{tr(" #5)로 나오고, 누르면 그 카드가 열립니다. 카드 본문에 ‘")}{REPORT_HEADING}{tr("’ 제목을 두고 그 아래에 목록을 쓰면 첫 단계는 -, 그 아래는 ㆍ 줄이 되고, 체크리스트였다면 줄 앞에 체크 상자가 보입니다. 담당자나 기간이 따로 있는 일은 하위 작업으로, 그 일의 진행 내용은 본문 체크리스트로 씁니다. 체크한 할 일은 앞 기간에만, 체크하지 않은 할 일은 뒤 기간에만 나옵니다. 한글로 복사한 표는 회사 양식대로 둘 다 - 줄입니다. 줄 끝에 (12/23)처럼 쓰면 완료일정이 됩니다. ")}{aiEnabled && tr("목록이 없는 카드는 AI가 본문과 댓글을 읽고 초안을 저절로 써서 옅게 보여 줍니다. 줄을 눌러 고치거나 지우면 그 목록이 본문에 들어가고, ✦ 버튼은 AI에게 다시 쓰게 합니다.")}{tr("완료일정은 눌러서 고쳐 쓸 수 있고, 지우면 자동 값(끝낸 날, 기간 안의 종료일, 아니면 ‘")}{GOES_ON}{tr("’)으로 돌아갑니다. ")}</p>
      </div>
      {drafting && <ReportDraft of={drafting} periods={{ done: span(periods[0]), planned: span(periods[1]) }} users={users} onClose={() => setDrafting(null)} />}
    </section>
  );
}

/** 완료일정 as the cards say it, or written by hand. Emptied, it goes back to what the cards say. */
function DateCell({ value, auto, isWritten, label, onSave }: { value: string; auto: string; isWritten: boolean; label: string; onSave: (to: string) => void }) {
  const [text, setText] = useState(value);
  const [isEditing, setEditing] = useState(false);
  useEffect(() => {
    if (!isEditing) setText(value);
  }, [value, isEditing]);
  return (
    <input
      aria-label={label}
      title={isWritten ? tr("직접 쓴 값입니다. 지우면 '{0}'(으)로 돌아갑니다.", { 0: auto }) : undefined}
      data-written={isWritten || undefined}
      maxLength={20}
      value={text}
      placeholder={auto}
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (text.trim() !== value) onSave(text.trim() || auto);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setText(value);
          setTimeout(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

/** Whether a line of a body was a checklist item, ticked or not: told apart from the 작업 that are cards. */
function Tick({ done }: { done: boolean | null | undefined }) {
  if (done === true) return <SquareCheck size={12} className="work-tick" role="img" aria-label={tr("체크함")} />;
  if (done === false) return <Square size={12} className="work-tick" role="img" aria-label={tr("체크 안 함")} />;
  return null;
}

/** A line that is not to be written here: a 작업 that is a card opens it; else its words. */
function LineFace({ line }: { line: Line }) {
  if (line.card) {
    const { boardId, number, fromBoardId } = line.card;
    return (
      <a className="work-card" {...linkTo(cardPath(boardId, number, fromBoardId))} title={tr("하위 작업 카드 열기")}>
        <span aria-hidden>- </span>
        <ListTree size={12} />
        <span className="card-key">#{number}</span> {line.text}
      </a>
    );
  }
  return (
    <>
      {line.mark !== '◇' && <Tick done={line.done} />}
      {lineText(line).trim()}
    </>
  );
}

/** The words of a line of a body or a draft, to write anew. Emptied, the line goes. */
function LineCell({ line, onSave }: { line: Line; onSave: (to: string) => void }) {
  const [text, setText] = useState(line.text);
  const [isEditing, setEditing] = useState(false);
  useEffect(() => {
    if (!isEditing) setText(line.text);
  }, [line.text, isEditing]);
  return (
    <span className="work-edit">
      <span aria-hidden>{line.mark === '-' ? '- ' : 'ㆍ '}</span>
      <Tick done={line.done} />
      <textarea
      rows={1}
        aria-label={tr("{0} 고치기", { 0: line.text })}
        value={text}
        maxLength={200}
        onFocus={() => setEditing(true)}
        onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))}
        onBlur={() => {
          setEditing(false);
          if (text.trim() !== line.text) onSave(text.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            setText(line.text);
            setTimeout(() => (e.target as HTMLTextAreaElement).blur());
          }
        }}
      />
    </span>
  );
}
