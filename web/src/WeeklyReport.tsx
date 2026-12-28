import { addDays } from '../../shared/weekly.ts';
import { getLanguage, t as tr, messages } from './i18n.ts';
import { useAiEnabled, useFeatures } from './api.ts';
import { CalendarCheck, CalendarClock, ClipboardList, Copy, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { rightsOf } from '../../shared/ownership.ts';
import { isSuper, type BoardDetail, type Card, type ReportNote, type User } from '../../shared/types.ts';
import { columnsOf, period, range, type Row, type Week, weeklyFacts, weeklyTables } from '../../shared/weekly.ts';
import { useAction, useReportNotes } from './api.ts';
import { columnName, formatDay, PRIORITY_NAMES } from './format.ts';
import { copyRich } from './clipboard.ts';
import { Rail } from './Rail.tsx';
import { setSetting, useSetting } from './settings.ts';
import { cardPath, linkTo } from './router.ts';
import { useSummary } from './summary.ts';
import { Avatar, LabelChip, PriorityIcon, toast } from './ui.tsx';
import { WorkReport } from './WorkReport.tsx';

export const REPORT = '주간 보고';

const HEADS = messages(['#', '작업', '담당자', '상태', '기간', '우선순위', '하위 작업', '메모']);
/** Of the columns, so that the tables of both weeks line up. */
const COLUMNS = ['52px', 'auto', '112px', '132px', '116px', '92px', '104px', '26%'];

/** This week's work and next week's, as the cards are or in the 주간업무 form of the office. */
export function WeeklyReport({ data, users, me }: { data: BoardDetail; users: User[]; me: User }) {
  // The 주간업무 form only where the 슈퍼관리자 turned it on, as it is made for Korean public offices.
  const { workReport } = useFeatures();
  const picked = useSetting('reportForm');
  const chosen = workReport ? picked : 'cards';
  const title = data.given ? tr(REPORT) : `${data.board.name} ${tr(REPORT)}`;
  const form = workReport && (
    <div className="segments" role="group" aria-label={tr("보고 양식")}>
      <button aria-pressed={chosen === 'cards'} onClick={() => setSetting('reportForm', 'cards')}>{tr("카드 표")}</button>
      <button aria-pressed={chosen === 'work'} onClick={() => setSetting('reportForm', 'work')}>{tr("주간업무")}</button>
    </div>
  );
  if (chosen === 'work') return <WorkReport data={data} users={users} me={me} title={title} form={form} />;
  return <CardReport data={data} users={users} me={me} title={title} form={form} />;
}

/** This week's work and next week's, in tables to read or to copy into a report. */
function CardReport({ data, users, me, title, form }: { data: BoardDetail; users: User[]; me: User; title: string; form: ReactNode }) {
  const scope = useSetting('reportScope');
  const setScope = (to: typeof scope) => setSetting('reportScope', to);
  const area = useRef<HTMLDivElement>(null);
  const { board, columns, cards } = data;

  const made = weeklyTables(data, scope === 'mine' ? me : null);
  const weeks = made.weeks.map((w, i) => ({ ...w, Icon: [CalendarCheck, CalendarClock][i] }));
  const tables = made.tables.map((t, i) => ({ ...t, week: weeks[i] }));
  const { ids } = made;
  const notesQuery = useReportNotes(weeks.map((w) => w.from), ids);
  const notes = notesQuery.data ?? [];
  const noteOf = (card: Card, week: Week) => notes.find((n) => n.cardId === card.id && n.week === week.from);

  const nameOf = (id: number | null) => users.find((u) => u.id === id)?.name ?? tr("없음");
  const columnOf = (card: Card) => columnsOf(card, columns).find((c) => c.id === card.columnId);
  const parentOf = (c: Card) => c.from?.parentTitle ?? cards.find((p) => p.id === c.parentId)?.title;

  /** As text for each cell, in the order of HEADS. */
  const cellsOf = ({ card, isLate, subtasks }: Row, week: Week) => [
    `#${card.number}`,
    card.title,
    nameOf(card.assigneeId),
    `${columnOf(card)?.name ?? ''}${isLate ? tr(" (지연)") : ''}`,
    period(card),
    PRIORITY_NAMES[card.priority],
    subtasks ? `${subtasks.done}/${subtasks.total}` : '',
    noteOf(card, week)?.body ?? '',
  ];

  const who = scope === 'mine' ? me.name : board.name;
  /** The tables as the AI reads them. */
  const facts = weeklyFacts(tables, columns, users, (card, week) => noteOf(card, week)?.body, who);
  // Not before the memos are in, or it would differ from what the batch has read.
  const isReady = !ids.length || (notesQuery.isSuccess && !notesQuery.isPlaceholderData);
  const line = useSummary(board.id, scope === 'mine' ? 'weekly-mine' : 'weekly', isReady ? facts : null, who);

  const copy = () => {
    const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[ch]};`);
    const cell = 'border:1px solid #c4cad2;padding:4px 8px;text-align:left;vertical-align:top';
    const said = line.text ? `<p>${line.text.split('\n').map(escape).join('<br>')}</p>` : '';
    const html = said + tables
      .map(({ week, rows }) => `<p><b>${escape(`${tr(week.name)} (${(getLanguage() === 'ko' ? range(week) : formatDay(week.from) + ' – ' + formatDay(addDays(week.from, 4)))})`)}</b></p><table style="border-collapse:collapse"><tr>${HEADS.map((h) => `<th style="${cell};background:#f1f3f5">${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${cellsOf(r, week).map((v) => `<td style="${cell}">${escape(v)}</td>`).join('')}</tr>`).join('')}</table>`)
      .join('<br>');
    const plain = (line.text ? `${line.text}\n\n` : '') + tables
      .map(({ week, rows }) => [`${tr(week.name)} (${(getLanguage() === 'ko' ? range(week) : formatDay(week.from) + ' – ' + formatDay(addDays(week.from, 4)))})`, HEADS.join('\t'), ...rows.map((r) => cellsOf(r, week).map((v) => v.replace(/\s+/g, ' ')).join('\t'))].join('\n'))
      .join('\n\n');
    if (copyRich(html, plain)) toast(tr("표를 복사했습니다. 메일이나 문서, 엑셀에 붙여 넣으세요."));
    else toast(tr("복사하지 못했습니다. 브라우저가 클립보드를 막았을 수 있습니다."));
  };

  return (
    <>
      <Rail items={tables.map(({ week, rows }) => ({ id: week.name, name: tr(week.name), Icon: week.Icon, count: rows.length }))} area={area} />
      <section className="overview report" aria-label={tr(REPORT)}>
        <header className="panel-header">
          <h2><ClipboardList size={18} />{title}</h2>
          {form}
          <div className="segments" role="group" aria-label={tr("보고 범위")}>
            <button aria-pressed={scope === 'all'} onClick={() => setScope('all')}>{tr("보드 전체")}</button>
            <button aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>{tr("내 일만")}</button>
          </div>
          <button className="button" onClick={copy}><Copy size={14} />{tr(" 표 복사")}</button>
        </header>
        <div className="panel-body" ref={area}>
          <ReportLine line={line} />
          {tables.map(({ week, rows }) => (
            <section key={week.name} data-section={week.name} aria-label={tr(week.name)}>
              <h3><week.Icon size={16} />{tr(week.name)} <span className="report-range">{(getLanguage() === 'ko' ? range(week) : formatDay(week.from) + ' – ' + formatDay(addDays(week.from, 4)))}</span> <span className="count">{rows.length}</span></h3>
              {rows.length ? (
                <div className="report-table">
                  <table>
                    <colgroup>{COLUMNS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                    <thead><tr>{HEADS.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                    <tbody>
                      {rows.map((row) => {
                        const { card, isLate, subtasks } = row;
                        const column = columnOf(card);
                        const isDone = !!column?.isDone;
                        const assignee = users.find((u) => u.id === card.assigneeId);
                        const path = cardPath(board.id, card.number, card.from?.boardId);
                        const parent = parentOf(card);
                        return (
                          <tr key={card.id}>
                            <td className="report-key"><a {...linkTo(path)}>#{card.number}</a></td>
                            <td className="report-title">
                              <a {...linkTo(path)}>{card.title}</a>
                              {parent && <small>↑ {parent}</small>}
                              {card.from && <small>{card.from.boardName}</small>}
                            </td>
                            <td>{assignee ? <span className="report-who"><Avatar user={assignee} size={20} />{assignee.name}</span> : <span className="muted">{tr("없음")}</span>}</td>
                            <td><span className="report-status">{column && <LabelChip label={{ ...column, name: columnName(column.name) }} />}{isLate && <span className="report-late">{tr("지연")}</span>}</span></td>
                            <td className="report-period" data-late={isLate || undefined}>{card.dueDate ? period(card) : <span className="muted">{period(card)}</span>}</td>
                            <td className="report-priority"><PriorityIcon priority={card.priority} isDone={isDone} isBeside />{PRIORITY_NAMES[card.priority]}</td>
                            <td className="report-progress">
                              {subtasks ? (
                                <span title={tr("{0}개 중 {1}개 완료", { 0: subtasks.total, 1: subtasks.done })}>
                                  <meter min={0} max={subtasks.total} value={subtasks.done} />
                                  {subtasks.done}/{subtasks.total}
                                </span>
                              ) : <span className="muted">—</span>}
                            </td>
                            <td className="report-note">
                              <Note card={card} week={week} note={noteOf(card, week)} canWrite={rightsOf(card, cards, me.id, false, isSuper(me) && !card.from).work} users={users} me={me} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">{scope === 'mine' ? tr("내가 맡은 ") : ''}{week.name.replace(tr(" 할 일"), '')}{tr("에 할 일이 없습니다. 시작일이나 종료일이 이 주에 걸친 카드가 여기에 모입니다.")}</p>
              )}
            </section>
          ))}
        </div>
      </section>
    </>
  );
}

type Line = ReturnType<typeof useSummary>;

// The lines that were kept in the browser before the server kept them.
for (const key of Object.keys(localStorage)) if (key.startsWith('mira.report-line.')) localStorage.removeItem(key);

function ReportLine({ line }: { line: Line }) {
  const aiEnabled = useAiEnabled('summaries');
  const { text, isWriting, isChanged, error, canWrite } = line;
  const copy = () => navigator.clipboard.writeText(text).then(() => toast(tr("정리한 두 줄을 복사했습니다.")), () => toast(tr("복사하지 못했습니다.")));
  return (
    aiEnabled ? <aside className="report-line" aria-label={tr("AI 한 줄 정리")} aria-busy={isWriting || undefined}>
      <h3>
        <Sparkles size={16} />{tr("AI 한 줄 정리 ")}<span className="report-line-actions">
          {isWriting ? <button className="link" onClick={line.stop}>{tr("멈추기")}</button> : <button className="link" onClick={line.write} disabled={!canWrite}>{text ? tr("다시 쓰기") : tr("쓰기")}</button>}
          {text && !isWriting && <button className="link" onClick={copy}><Copy size={12} />{tr(" 복사")}</button>}
        </span>
      </h3>
      {text ? <p className="report-line-text">{text}{isWriting && <span className="caret" role="status" aria-label={tr("쓰는 중")} />}</p> : isWriting ? <p><span className="caret" role="status" aria-label={tr("쓰는 중")} /></p> : <p className="muted">{tr("아래 표를 메일에 넣을 두 줄로 정리합니다. 표 복사에도 함께 들어갑니다.")}</p>}
      {isChanged && !isWriting && <p className="muted">{tr("표가 바뀌었습니다. 다시 쓰면 지금 표로 정리합니다.")}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </aside> : null
  );
}

/** What the one who does a card says of it this week. Saved when they leave it. */
function Note({ card, week, note, canWrite, users, me }: { card: Card; week: Week; note: ReportNote | undefined; canWrite: boolean; users: User[]; me: User }) {
  const saved = note?.body ?? '';
  const [text, setText] = useState(saved);
  const [isEditing, setEditing] = useState(false);
  useEffect(() => {
    if (!isEditing) setText(saved);
  }, [saved, isEditing]);
  const save = useAction();
  const writer = note?.userId !== undefined && note.userId !== me.id ? users.find((u) => u.id === note.userId)?.name : undefined;

  if (!canWrite) return saved ? <span className="report-said" title={writer && tr("{0} 님이 씀", { 0: writer })}>{saved}</span> : null;
  return (
    <textarea
      aria-label={tr("#{0} {1} 메모", { 0: card.number, 1: week.name })}
      placeholder={tr("메모")}
      rows={1}
      maxLength={500}
      value={text}
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (text.trim() !== saved) save.mutate({ method: 'PUT', path: `/cards/${card.id}/report-notes/${week.from}`, body: { body: text } });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setText(saved);
          setTimeout(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
    />
  );
}
