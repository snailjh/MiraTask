import { getLanguage } from './i18n.ts';
import { messages, t as tr } from './i18n.ts';
import { formatMonth, weekdays } from './format.ts';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, CircleCheck, Pencil, RefreshCw, SquareKanban } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { calendarSources, calendarSourceNames, type CalendarEntry, type CalendarSource, type ImportSource, type SyncStatus, type CalendarSyncSettings } from '../../shared/calendar.ts';
import { localDay, utcDay } from '../../shared/dates.ts';
import { holidayOn } from '../../shared/holidays.ts';
import { formatDay } from './format.ts';
import { api, ApiError, useAction, useFeatures, useHolidays } from './api.ts';
import { linkTo } from './router.ts';
import { ConfirmButton, Dialog } from './ui.tsx';

const stepDay = (date: string, days: number) => utcDay(Date.parse(date) + days * 86_400_000);
const weekday = (date: string) => new Date(date).getUTCDay();
const sourceNames = messages(calendarSourceNames);
const dayOf = (date: string) => date.endsWith('Z') ? localDay(new Date(date)) : date.slice(0, 10);
const localTime = (date: string) => {
  if (!date.endsWith('Z')) return date.slice(0, 16);
  const time = new Date(date);
  return `${localDay(time)}T${time.toTimeString().slice(0, 5)}`;
};
const onDay = (event: CalendarEntry, date: string) =>
  dayOf(event.start) <= date && (date < dayOf(event.end) || (date === dayOf(event.end) && (date === dayOf(event.start) || localTime(event.end).slice(11) > '00:00')));

function timeLabel(item: CalendarEntry) {
  if (item.start.length === 10) return '';
  const start = localTime(item.start);
  const end = localTime(item.end);
  if (start === end) return ' · ' + start.slice(11);
  if (start.slice(0, 10) === end.slice(0, 10)) return ` · ${start.slice(11)}–${end.slice(11)}`;
  return ` · ${start.slice(5).replace('T', ' ')} – ${end.slice(5).replace('T', ' ')}`;
}

export function CalendarView({ userId, onClose }: { userId: number; onClose: () => void }) {
  useHolidays();
  const today = localDay();
  const [selected, select] = useState(localDay);
  const [month, setMonth] = useState(() => selected.slice(0, 7));
  const [visible, setVisible] = useState<CalendarSource[]>([...calendarSources]);
  const [edit, setEdit] = useState<CalendarEntry | 'new' | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const first = `${month}-01`;
  const from = stepDay(first, -weekday(first));
  const to = stepDay(from, 42);
  const query = useQuery({
    queryKey: ['calendar', userId, from],
    queryFn: () => api<{ items: CalendarEntry[]; warnings: ImportSource[]; sync: SyncStatus[] }>('GET', `/calendar?from=${from}&to=${to}`),
    refetchInterval: (query) => query.state.data?.sync.length ? 60_000 : false,
  });
  const sources = calendarSources.filter((source) => source === 'personal' || source === 'work' ||
    query.data?.sync.some((item) => item.source === source) || query.data?.items.some((item) => item.source === source));
  const items = (query.data?.items ?? []).filter((item) => visible.includes(item.source));
  const agenda = items.filter((item) => onDay(item, selected)).sort((a, b) => localTime(a.start).localeCompare(localTime(b.start)));
  const move = (by: number) => {
    const date = new Date(first);
    date.setUTCMonth(date.getUTCMonth() + by);
    const next = utcDay(date);
    setMonth(next.slice(0, 7));
    select(next);
  };
  const refresh = () => { void query.refetch(); };
  return (
    <Dialog label={tr("내 일정")} className="side-panel schedule" onClose={onClose}>
      <header>
        <h2><CalendarDays size={18} aria-hidden="true" />{tr("내 일정")}</h2>
        <div className="schedule-actions">
          <button className="button small" aria-label={tr("연결 및 동기화")} title={tr("연결 및 동기화")} onClick={() => setSyncOpen(true)}><RefreshCw size={16} /><span>{tr("연결 및 동기화")}</span></button>
          <button className="button small primary" aria-label={tr("일정 추가")} title={tr("일정 추가")} onClick={() => setEdit('new')}><CalendarPlus size={16} /><span>{tr("일정 추가")}</span></button>
        </div>
      </header>
      {query.data?.sync.filter((item) => item.failed).map((item) =>
        <p className="form-error" key={item.source}>{sourceNames[item.source]}{tr(" 동기화 실패 · ")}{new Date(item.synced).toLocaleString(getLanguage())}{tr(" 기준으로 표시합니다.")}</p>)}
      <div className="schedule-controls">
        <button className="icon-button" aria-label={tr("이전 달")} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <strong aria-live="polite">{formatMonth(first)}</strong>
        <button className="icon-button" aria-label={tr("다음 달")} onClick={() => move(1)}><ChevronRight size={18} /></button>
        <button className="button small" onClick={() => { select(today); setMonth(today.slice(0, 7)); }}>{tr("오늘")}</button>
        <div className="schedule-sources" role="group" aria-label={tr("표시할 일정")}>
          {sources.map((source) => <button key={source} className="quiet" data-source={source} aria-pressed={visible.includes(source)}
            onClick={() => setVisible((prev) => prev.includes(source) ? prev.filter((item) => item !== source) : [...prev, source])}>
            <i className="schedule-dot" />{sourceNames[source]}
          </button>)}
        </div>
      </div>
      {query.isError && <p role="alert">{query.error.message} <button className="button small" onClick={refresh}>{tr("다시 시도")}</button></p>}
      {query.data?.warnings.map((source) => <p key={source} role="alert">{sourceNames[source]}{tr(" 일정을 표시할 수 없습니다. 연결 상태를 확인해 주세요.")}</p>)}
      <div className="schedule-body">
        <div className="schedule-month days">
          {weekdays().map((name) => <span className="schedule-weekday" key={name}>{name}</span>)}
          {Array.from({ length: stepDay(from, 35).slice(0, 7) === month ? 42 : 35 }, (_, i) => {
            const date = stepDay(from, i);
            const dayItems = items.filter((item) => onDay(item, date));
            const holiday = holidayOn(date);
            return <button key={date} type="button" className="schedule-day" title={holiday}
              data-holiday={holiday || undefined} data-other={date.slice(0, 7) !== month || undefined}
              aria-label={[date, holiday, tr("일정 ") + dayItems.length + tr("개")].filter(Boolean).join(', ')}
              aria-pressed={date === selected} aria-current={date === today ? 'date' : undefined} onClick={() => select(date)}>
              <span className="schedule-number">{Number(date.slice(-2))}</span>
              {holiday && <small>{holiday}</small>}
              <span className="schedule-dots" aria-hidden="true">{sources.filter((source) => dayItems.some((item) => item.source === source)).map((source) =>
                <i key={source} className="schedule-dot" data-source={source} />)}</span>
            </button>;
          })}
        </div>
        <section className="schedule-agenda" aria-live="polite">
          <h2><time dateTime={selected}>{formatDay(selected)}</time>{!!agenda.length && <small>{agenda.length}</small>}</h2>
          {holidayOn(selected) && <p className="danger">{holidayOn(selected)}</p>}
          <ul>{agenda.map((item) => {
            const Icon = item.href ? (item.done ? CircleCheck : SquareKanban) : CalendarDays;
            const label = <>
              <Icon size={16} data-source={item.source} />
              <span>{item.mark === 'start' ? tr("시작 · {0}", { 0: item.title }) : item.mark === 'due' ? tr("마감 · {0}", { 0: item.title }) : item.title}</span>
              {item.href ? <ChevronRight size={14} /> : item.source === 'personal' && <Pencil size={14} />}
              <small>{sourceNames[item.source]}{timeLabel(item)}</small>
            </>;
            return <li key={item.id} data-done={item.done || undefined}>{item.href ? <a {...linkTo(item.href, onClose)}>{label}</a>
              : item.source === 'personal' ? <button onClick={() => setEdit(item)}>{label}</button> : <div>{label}</div>}</li>;
          })}</ul>
          {!agenda.length && <p className="muted">{query.isPending ? tr("일정을 불러오는 중입니다.") : tr("표시할 일정이 없습니다.")}</p>}
        </section>
      </div>
      {edit && <EventForm entry={edit === 'new' ? null : edit} date={selected} onClose={() => setEdit(null)} onChange={() => { setEdit(null); refresh(); }} />}
      {syncOpen && <CalendarSync connections={query.data?.sync ?? []} onClose={() => setSyncOpen(false)} onChange={refresh} />}
    </Dialog>
  );
}

function EventForm({ entry, date, onClose, onChange }: { entry: CalendarEntry | null; date: string; onClose: () => void; onChange: () => void }) {
  const action = useAction(onChange);
  const [title, setTitle] = useState(entry?.title ?? '');
  const [allDay, setAllDay] = useState(!entry || entry.start.length === 10);
  const [start, setStart] = useState(entry ? localTime(entry.start) : date);
  const [end, setEnd] = useState(entry ? entry.end.length === 10 ? stepDay(entry.end, -1) : localTime(entry.end) : date);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || end < start || (!allDay && start === end)) return;
    action.mutate({
      method: entry ? 'PUT' : 'POST', path: entry ? `/calendar/events/${entry.id}` : '/calendar/events',
      body: { title, start: allDay ? start : new Date(start).toISOString(), end: allDay ? stepDay(end, 1) : new Date(end).toISOString() },
    });
  };
  return <Dialog label={entry ? tr("일정 편집") : tr("일정 추가")} onClose={onClose}>
    <form className="schedule-form" onSubmit={submit}>
      <h2>{entry ? tr("일정 편집") : tr("일정 추가")}</h2>
      <label>{tr("제목")}<input autoFocus required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="schedule-check"><input type="checkbox" checked={allDay} onChange={(e) => {
        setAllDay(e.target.checked);
        setStart(e.target.checked ? start.slice(0, 10) : `${start}T09:00`);
        setEnd(e.target.checked ? end.slice(0, 10) : `${end}T10:00`);
      }} />{tr(" 종일")}</label>
      <label>{tr("시작")}<input required type={allDay ? 'date' : 'datetime-local'} value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <label>{tr("종료")}<input required type={allDay ? 'date' : 'datetime-local'} min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      <footer>
        {entry && <ConfirmButton className="button danger" confirmText={tr("정말 삭제")} onConfirm={() => action.mutateAsync({ method: 'DELETE', path: `/calendar/events/${entry.id}` }).then(() => {}, () => {})}>{tr("삭제")}</ConfirmButton>}
        <button className="button primary" disabled={action.isPending || !title.trim() || end < start || (!allDay && start === end)}>{tr("저장")}</button>
      </footer>
    </form>
  </Dialog>;
}

function CalendarSync({ connections, onClose, onChange }: { connections: SyncStatus[]; onClose: () => void; onChange: () => void }) {
  const setting = useQuery({ queryKey: ['calendar-sync-settings'], queryFn: () => api<CalendarSyncSettings>('GET', '/calendar/sync-settings'), refetchInterval: 60_000 });
  const features = useFeatures();
  // A service only where it is turned on under 관리 › 기능, or where it is synced already.
  const offered = (['naver', 'google', 'icloud'] as const).filter((s) => features[`${s}Calendar`] || connections.some((c) => c.source === s));
  const [source, setSource] = useState<ImportSource | undefined>(offered[0]);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [calendars, setCalendars] = useState<{ id: string; name: string }[]>([]);
  const [calendar, setCalendar] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = connections.find((item) => item.source === source);
  const reset = () => {
    setSecret('');
    setUsername('');
    setCalendars([]);
    setCalendar('');
    setError('');
  };
  const run = async (disconnect = false) => {
    if (busy || !source) return;
    setBusy(true);
    setError('');
    try {
      if (current) {
        await api(disconnect ? 'DELETE' : 'POST', `/calendar/sync/${source}`);
      } else if (source !== 'google' && !calendar) {
        const list = await api<typeof calendars>('POST', `/calendar/sync/${source}/list`, { username, password: secret });
        setCalendars(list);
        setCalendar(list[0].id);
        return;
      } else {
        await api('PUT', '/calendar/sync', source === 'google' ? { source, url: secret } : { source, username, password: secret, calendar });
      }
      reset();
    } catch (e) {
      const action = disconnect ? tr("연결 해제") : current ? tr("동기화") : source !== 'google' && !calendar ? tr("목록 조회") : tr("연결");
      const status = e instanceof ApiError && e.status ? ' (HTTP ' + e.status + ')' : '';
      setError(sourceNames[source] + ' ' + action + tr(" 실패") + status + ' · ' + (e as Error).message);
    } finally {
      onChange();
      setBusy(false);
    }
  };
  if (!source) return <Dialog label={tr("연결 및 동기화")} onClose={onClose}>
    <div className="schedule-form">
      <h2>{tr("연결 및 동기화")}</h2>
      <p className="muted">{tr("슈퍼관리자가 캘린더 동기화를 모두 꺼 두었습니다. 관리 › 기능에서 켤 수 있습니다.")}</p>
      <footer><button className="button primary" onClick={onClose}>{tr("닫기")}</button></footer>
    </div>
  </Dialog>;
  return <Dialog label={tr("연결 및 동기화")} onClose={onClose}>
    <form className="schedule-form" onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <h2>{tr("연결 및 동기화")}</h2>
      <p className="muted">{setting.data
        ? setting.data.minutes ? tr("연결한 캘린더의 일정을 ") + setting.data.minutes + tr("분마다 자동으로 가져옵니다.") : tr("자동 동기화가 꺼져 있습니다. ‘지금 동기화’를 누르면 가져옵니다.")
        : tr("자동 동기화 주기를 확인하는 중입니다.")}{tr(" 최초 연결과 수동 동기화는 즉시 실행합니다. 자동 동기화 주기는 슈퍼관리자가 설정합니다.")}</p>
      <p className="muted">{tr("서버 확인과 화면 갱신에 각각 최대 1분, 일정 조회 시간이 추가될 수 있습니다. 화면을 닫아도 자동 동기화는 계속됩니다.")}</p>
      {setting.error && <p className="form-error" role="alert">{tr("동기화 주기를 확인하지 못했습니다.")}</p>}
      <label>{tr("캘린더 서비스")}<select disabled={busy} value={source} onChange={(e) => { reset(); setSource(e.target.value as ImportSource); }}>
        {offered.map((s) => <option key={s} value={s}>{sourceNames[s]}</option>)}
      </select></label>
      {current ? <p role="status">{current.failed ? tr("동기화 실패 · 마지막 성공") : tr("마지막 동기화")} {new Date(current.synced).toLocaleString(getLanguage())}</p>
        : source === 'google' ? <>
          <p className="muted">{tr("구글 캘린더 설정에서 연결할 달력을 선택한 뒤 ‘캘린더 통합’의 비공개 iCal 주소를 복사하세요.")}</p>
          <label>{tr("비공개 iCal 주소")}<input required type="password" autoComplete="off" disabled={busy} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
        </> : <>
          <p className="muted">{source === 'icloud'
            ? <><a href="https://account.apple.com/" target="_blank" rel="noopener noreferrer">{tr("Apple 계정")}</a>{tr("의 ‘로그인 및 보안’에서 앱 암호를 발급받아 입력하세요. 이중 인증이 필요합니다.")}</>
            : tr("네이버 2단계 인증 설정에서 발급한 애플리케이션 비밀번호를 사용하세요.")}</p>
          <label>{source === 'icloud' ? tr("Apple 계정 이메일") : tr("네이버 아이디")}<input type={source === 'icloud' ? 'email' : 'text'} required disabled={busy} value={username} onChange={(e) => { setUsername(e.target.value); setCalendar(''); setCalendars([]); }} /></label>
          <label>{source === 'icloud' ? tr("앱 암호") : tr("애플리케이션 비밀번호")}<input required type="password" autoComplete="off" disabled={busy} value={secret} onChange={(e) => { setSecret(e.target.value); setCalendar(''); setCalendars([]); }} /></label>
          {!!calendars.length && <label>{tr("읽어올 캘린더")}<select disabled={busy} value={calendar} onChange={(e) => setCalendar(e.target.value)}>
            {calendars.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
        </>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <footer>
        {current && <ConfirmButton className="button danger" disabled={busy} confirmText={tr("연결 및 동기화 내역 제거")} onConfirm={() => run(true)}>{tr("연결 해제")}</ConfirmButton>}
        <button className="button primary" disabled={busy}>{busy ? tr("확인 중…") : current ? tr("지금 동기화") : source !== 'google' && !calendar ? tr("캘린더 찾기") : tr("연결")}</button>
      </footer>
    </form>
  </Dialog>;
}
