import { getLanguage, t as tr, messages } from './i18n.ts';
import { BookText, Bot, CalendarDays, CircleArrowUp, CalendarOff, CalendarSync, DatabaseBackup, Import, Megaphone, Settings, ShieldCheck, Sparkles, ToggleRight, Truck, X, type LucideIcon } from 'lucide-react';
import { syncMinutes, type CalendarSyncSettings } from '../../shared/calendar.ts';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { backupTrouble } from './backupTrouble.ts';
import { AI_FEATURES, type AiFeature, type AuditEntry, type BackupPlace, type BatchRun, type BatchSchedule, isSuper as isSuperRole, type LabelRedo as Redo, type OracleWord, type PendingInvite, type Progress as Done, type Role, ROLE_NAMES as sourceRoles, type SummaryRun, type User } from '../../shared/types.ts';
import { LANGUAGES } from '../../shared/locales.ts';
import { BoardImport } from './BoardImport.tsx';
import { BoardMoveIn } from './BoardMove.tsx';
import { JiraImport } from './JiraImport.tsx';
import { ConfluenceImport } from './ConfluenceImport.tsx';
import { MovedIn, MoveIn, MoveOut, useRestart } from './Move.tsx';
import { AnnouncementEditor } from './Announcement.tsx';
import { UpdatePanel } from './Update.tsx';
import { api, isLowOnSpace, queryClient, useAction, useAiEnabled, useAiServer, useAudit, useTeamAi, useBackups, useBatch, useFeatures, useHolidays, useInvites, useMe, useModels, useStorage, useUpdate, useUsers } from './api.ts';
import { useQuery } from '@tanstack/react-query';
import { DateField } from './Calendar.tsx';
import { Progress } from './StepParts.tsx';
import { formatDay, formatMoment, formatSize, formatTime, today } from './format.ts';
import { linkTo } from './router.ts';
import { NameForm } from './Pickers.tsx';
import { Avatar, ConfirmBar, ConfirmButton, Dialog, EditableText } from './ui.tsx';

const roleNames = messages(sourceRoles);
const SCHEDULES: [BatchSchedule, string][] = messages([['off', '끄기'], ['daily', '매일'], ['weekly', '매주']]);
const HOURS: [number, string][] = messages([[0, '끄기'], [-1, '실시간'], [1, '1시간'], [2, '2시간'], [3, '3시간'], [6, '6시간'], [12, '12시간'], [24, '24시간']]);

/** How often the AI writes the summaries anew, for the boards that people have looked at in the last week. */
function SummaryBatch() {
  const { data, error } = useQuery({
    queryKey: ['summaries', 'batch'],
    queryFn: () => api<{ hours: number; last: SummaryRun | null; progress: Done | null }>('GET', '/summary-batch'),
    // Followed while it runs.
    refetchInterval: (q) => (q.state.data?.progress ? 1000 : false),
  });
  const action = useAction();
  if (error) return <p className="form-error" role="alert">{error.message}</p>;
  if (!data) return null;
  const { last, progress } = data;
  return (
    <>
      <p className="muted">{tr("AI 요약, 지연 사유, 주간 보고의 AI 한 줄 정리가 대상입니다. 처음 열 때 한 번 쓰고, 그 뒤로는 사용자가 누를 때와 아래 주기마다 새로 씁니다. 지난 7일 동안 본 것만, 그 뒤로 바뀐 것이 있을 때 다시 씁니다. 실시간은 보드를 열 때 바뀐 것이 있으면 바로 다시 씁니다.")}</p>
      <div className="batch-controls">
        <div className="segments" role="group" aria-label={tr("요약 주기")}>
          {HOURS.map(([value, name]) => (
            <button key={value} aria-pressed={data.hours === value} onClick={() => action.mutate({ method: 'PATCH', path: '/summary-batch', body: { hours: value } })}>
              {name}
            </button>
          ))}
        </div>
        <button className="button small" disabled={!!progress} onClick={() => action.mutate({ method: 'POST', path: '/summary-batch/run', body: {} })}>{tr("지금 실행")}</button>
      </div>
      <p className="muted summary-run">
        {progress ? (
          <>{tr("요약하는 중입니다. ")}{progress.total > 0 && <Progress {...progress} />}</>
        ) : !last ? tr("아직 실행한 적이 없습니다.") : (
          <>
            <time dateTime={last.finishedAt} title={new Date(last.finishedAt).toLocaleString(getLanguage())}>{formatTime(last.finishedAt)}</time>{tr(" 실행: 새로 씀 ")}{last.written}{tr(" · 바뀐 것 없음 ")}{last.same}{tr(" · 실패 ")}{last.failed}
            {last.error && <span className="form-error"> {last.error}</span>}
          </>
        )}
      </p>
    </>
  );
}

/** Gives the cards their labels anew, to see what the AI makes of them now. */
function LabelRedo() {
  const key = ['labels', 'redo'];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api<Redo | null>('GET', '/ai/labels/redo'),
    refetchInterval: (q) => (q.state.data && q.state.data.done < q.state.data.total ? 1000 : false),
  });
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: key }));
  const isRunning = !!data && data.done < data.total;
  return (
    <>
      <p className="muted">{tr("끝나지 않은 카드에서 AI가 붙인 라벨을 떼고 다시 붙입니다. 라벨이 하나도 없는 카드에는 완료된 카드에도 붙입니다. 사람이 고른 라벨과 그 카드는 그대로 둡니다. 보드에 있는 라벨은 지우지 않습니다.")}</p>
      <div className="batch-controls">
        <ConfirmButton className="button small" confirmText={tr("한 번 더 누르면 다시 붙입니다")} disabled={action.isPending || isRunning} onConfirm={() => action.mutate({ method: 'POST', path: '/ai/labels/redo', body: {} })}>{tr("라벨 다시 붙이기")}</ConfirmButton>
        {data && (
          <span className="muted redo-state" role="status">
            {isRunning ? <span>{tr("다시 붙이는 중입니다. ")}<Progress {...data} /></span> : data.total ? tr("카드 {0}장에 다시 붙였습니다.", { 0: data.total }) : tr("다시 붙일 카드가 없습니다.")}
            {isRunning && data.error && <span className="form-error">{tr("AI에 닿지 않아 5분 뒤에 다시 해 봅니다. ")}{data.error}</span>}
          </span>
        )}
      </div>
    </>
  );
}

const STATUS: Record<BatchRun['status'], [string, string]> = messages({
  waiting: ['대기', 'gray'],
  running: ['실행 중', 'blue'],
  done: ['성공', 'green'],
  failed: ['실패', 'red'],
});

/** For admins: the backups, the days off of the company, which model the AI is, how often it writes the board guides, and what came of it. */
/** The parts of the admin dialog, each on a tab of its own, in the order of the list down its left. */
const TABS = messages([['notice', '공지'], ['features', '기능'], ['update', '업데이트'], ['holidays', '회사 휴일'], ['calendar', '캘린더 동기화'], ['ai', 'AI 설정'], ['agents', 'AI 에이전트'], ['guides', '보드 지침서'], ['backup', '백업'], ['move', '이사'], ['import', '가져오기'], ['security', '보안과 기록']] as const);
type Tab = (typeof TABS)[number][0];
/** The tabs under one heading, which goes away when none of them is there for whoever looks. */
const GROUP_NAMES = messages({ general: '일반', schedule: '일정', ai: 'AI', data: '데이터', security: '보안' });
const GROUPS: readonly { name: keyof typeof GROUP_NAMES; tabs: readonly Tab[] }[] = [
  { name: 'general', tabs: ['notice', 'features', 'update'] },
  { name: 'schedule', tabs: ['holidays', 'calendar'] },
  { name: 'ai', tabs: ['ai', 'agents', 'guides'] },
  { name: 'data', tabs: ['backup', 'move', 'import'] },
  { name: 'security', tabs: ['security'] },
];
const TAB_ICONS: Record<Tab, LucideIcon> = {
  notice: Megaphone, features: ToggleRight, update: CircleArrowUp, holidays: CalendarOff, calendar: CalendarSync, ai: Sparkles,
  agents: Bot, guides: BookText, backup: DatabaseBackup, move: Truck, import: Import, security: ShieldCheck,
};
/** The settings of the system, which only 슈퍼관리자s change. */
const SUPER_TABS: readonly Tab[] = ['backup', 'move', 'notice', 'features', 'update', 'ai', 'agents', 'calendar'];

function CalendarSettings() {
  const key = ['calendar-sync-settings'];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => api<CalendarSyncSettings>('GET', '/calendar/sync-settings') });
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: key }));
  if (error) return <p className="form-error" role="alert">{error.message}</p>;
  if (!data) return <p className="muted">{tr("설정을 불러오는 중입니다.")}</p>;
  return <>
    <p className="muted">{tr("캘린더의 ‘연결 및 동기화’에서 고를 수 있는 서비스입니다. 끄더라도 이미 연결한 동기화는 그대로 이어집니다.")}</p>
    <FeatureChoice feature="naverCalendar" name={tr("네이버 캘린더")} about={tr("네이버 아이디와 애플리케이션 비밀번호로 연결합니다.")} />
    <FeatureChoice feature="googleCalendar" name={tr("구글 캘린더")} about={tr("구글 캘린더의 비공개 iCal 주소로 연결합니다.")} />
    <FeatureChoice feature="icloudCalendar" name={tr("iCloud 캘린더")} about={tr("Apple 계정과 앱 암호로 연결합니다.")} />
    <h3 className="feature-group">{tr("외부 캘린더 자동 동기화")}</h3>
    <p className="muted">{tr("모든 사용자의 구글·네이버·iCloud 캘린더에 적용합니다. 화면을 닫아도 서버에서 동기화합니다. 연결할 때와 ‘지금 동기화’를 누를 때는 즉시 가져옵니다.")}</p>
    <div className="segments calendar-sync-options" role="group" aria-label={tr("캘린더 동기화 주기")}>
      {syncMinutes.map((minutes) => <button key={minutes} aria-pressed={data.minutes === minutes} disabled={action.isPending}
        onClick={() => action.mutate({ method: 'PATCH', path: '/calendar/sync-settings', body: { minutes } })}>
        {minutes ? minutes === 60 ? tr("1시간") : minutes + tr("분") : tr("자동 동기화 끄기")}
      </button>)}
    </div>
    <p className="muted">{tr("서버는 1분마다 동기화 대상을 확인합니다. 조회 시간이 추가될 수 있으며, 열린 캘린더 화면은 1분마다 최신 결과를 확인합니다. 실패하면 마지막으로 가져온 일정을 유지합니다.")}</p>
  </>;
}

/** `needsOtp`: an admin who has to set up two-step login first, which `onOtp` goes to. */
export function AdminDialog({ me, needsOtp, onOtp, onClose }: { me: User; needsOtp: boolean; onOtp: () => void; onClose: () => void }) {
  const isSuper = isSuperRole(me);
  const aiEnabled = useAiEnabled();
  const agentsOn = useAiEnabled('agents');
  const guidesOn = useAiEnabled('guides');
  const summariesOn = useTeamAi('summaries'); // the team's batch, whatever the admin reads for themselves
  const labelsOn = useAiEnabled('labels');
  const chatOn = useAiEnabled('chat');
  const tabsHere = TABS.filter(([id]) => (isSuper || !SUPER_TABS.includes(id)) && (id !== 'agents' || agentsOn) && (id !== 'guides' || guidesOn));
  const storage = useStorage(!needsOtp && isSuper).data;
  const hasTrouble = useBackups(!needsOtp && isSuper).data?.some((p) => (p.error || p.last) && backupTrouble(p)) || (storage && isLowOnSpace(storage));
  const hasUpdate = !!useUpdate(!needsOtp && isSuper).data?.isNewer;
  const [selectedTab, setTab] = useState<Tab | null>(null);
  // Until one is picked, it opens where something needs a look, as the ! on the top bar said.
  const opensOn = hasTrouble && tabsHere.some(([id]) => id === 'backup') ? 'backup' : hasUpdate && tabsHere.some(([id]) => id === 'update') ? 'update' : null;
  // It stays there when what needed the look is done, such as the update it was opened for.
  useEffect(() => { if (opensOn) setTab((now) => now ?? opensOn); }, [opensOn]);
  const tab = tabsHere.find(([id]) => id === selectedTab)?.[0] ?? opensOn ?? tabsHere[0][0];
  const names = new Map<Tab, string>(tabsHere);
  const tabs = useRef<HTMLDivElement>(null);
  /** The arrow keys go from tab to tab, as in any tab list. */
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabsHere[(tabsHere.findIndex(([id]) => id === tab) + step + tabsHere.length) % tabsHere.length][0];
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`#admin-tab-${next}`)?.focus();
  };
  return (
    <Dialog label={tr("관리")} className="side-panel batch-dialog" onClose={onClose}>
      <h2><Settings size={18} aria-hidden="true" />{tr("관리")}</h2>
      {needsOtp ? (
        <div className="backup-note admin-otp-note" role="alert">
          <p>{tr("관리자는 2단계 인증을 꼭 써야 합니다. 켜기 전까지는 관리 기능을 쓸 수 없습니다.")}</p>
          <button className="button small primary" onClick={onOtp}>{tr("2단계 인증 켜기")}</button>
        </div>
      ) : (
        <>
          <div className="admin-body">
          <nav className="admin-nav" role="tablist" aria-orientation="vertical" aria-label={tr("관리 항목")} ref={tabs} onKeyDown={onKey}>
            {GROUPS.map((g) => {
              const here = g.tabs.filter((id) => names.has(id));
              return here.length > 0 && (
                <div key={g.name} className="admin-group" role="presentation">
                  <b role="presentation">{GROUP_NAMES[g.name]}</b>
                  {here.map((id) => {
                    const Icon = TAB_ICONS[id];
                    return (
                      <button key={id} id={`admin-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls="admin-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>
                        <Icon size={16} aria-hidden="true" />{names.get(id)}
                        {id === 'backup' && hasTrouble && <span className="tab-alert" title={tr("확인할 것이 있습니다")} />}
                        {id === 'update' && hasUpdate && <span className="tab-alert is-news" title={tr("새 버전이 나왔습니다")} />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>
          <div className="tab-panel" id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
            {tab === 'backup' && (
              <>
                <BackupState />
                <RestoreBackup />
                <h3>{tr("디스크")}</h3>
                <StorageState />
              </>
            )}
            {tab === 'move' && (
              <>
                <MovedIn />
                <h3>{tr("다른 서버로 이사")}</h3>
                <MoveOut />
                <h3>{tr("다른 서버에서 가져오기")}</h3>
                <MoveIn />
              </>
            )}
            {tab === 'security' && (
              <>
                {isSuper && (
                  <>
                    <h3>{tr("관리자 2단계 인증")}</h3>
                    <AdminOtp />
                    <h3>{tr("메일 (SMTP)")}</h3>
                    <MailSettings />
                  </>
                )}
                <h3>{tr("아직 쓰지 않은 초대 링크")}</h3>
                <PendingInvites />
                <h3>{tr("관리 기록")}</h3>
                <AuditLog />
              </>
            )}
            {tab === 'notice' && <AnnouncementEditor />}
            {tab === 'features' && <Features />}
            {tab === 'update' && <UpdatePanel />}
            {tab === 'holidays' && <Holidays />}
            {tab === 'calendar' && <CalendarSettings />}
            {tab === 'ai' && (
              <>
                <AiActivation />
                {!aiEnabled && <>
                <h3>{tr("AI 서버")}</h3>
                <AiReset />
                </>}
                {aiEnabled && <>
                <AiFeatureSwitches />
                <h3>{tr("AI 서버")}</h3>
                <ServerPicker />
                <h3>{tr("AI 모델")}</h3>
                <ModelPicker />
                <h3>{tr("임베딩 모델")}</h3>
                <EmbedPicker />
                <h3>{tr("팀이 함께 보는 글의 언어")}</h3>
                <TeamLanguage />
                {chatOn && <>
                <h3>{tr("미라가 배운 말")}</h3>
                <OracleWords />
                </>}
                {summariesOn && <>
                <h3>{tr("AI 요약 배치")}</h3>
                <SummaryBatch />
                </>}
                {labelsOn && <>
                <h3>{tr("AI 라벨")}</h3>
                <LabelRedo />
                </>}
                </>}
              </>
            )}
            {tab === 'agents' && <Agents />}
            {tab === 'guides' && <GuideBatch onClose={onClose} />}
            {tab === 'import' && (
              <>
                <BoardMoveIn onClose={onClose} />
                <JiraImport onClose={onClose} />
                <ConfluenceImport onClose={onClose} />
                <BoardImport onClose={onClose} />
                {isSuper && <p className="muted">{tr("다른 Mira Task 서버의 자료를 통째로 옮겨 오려면 이사 탭에서 이사용 파일을 가져오세요.")} <button type="button" className="tab-jump" onClick={() => setTab('move')}>{tr("이사 탭 열기")}</button></p>}
              </>
            )}
          </div>
          </div>
        </>
      )}
    </Dialog>
  );
}

/** One of the parts the 슈퍼관리자 turns on or off for everyone, with what it does. */
function FeatureChoice({ name, about, feature }: { name: string; about: string; feature: keyof ReturnType<typeof useFeatures> }) {
  const features = useFeatures();
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['me'] }));
  return <>
    <h3>{name}</h3>
    <div className="segments" role="group" aria-label={name}>
      <button aria-pressed={features[feature]} disabled={action.isPending} onClick={() => action.mutate({ method: 'PUT', path: '/features', body: { [feature]: true } })}>{tr("켜기")}</button>
      <button aria-pressed={!features[feature]} disabled={action.isPending} onClick={() => action.mutate({ method: 'PUT', path: '/features', body: { [feature]: false } })}>{tr("끄기")}</button>
    </div>
    <p className="muted">{about}</p>
  </>;
}

/** The parts made for some places only, which the 슈퍼관리자 turns on or off for everyone. */
function Features() {
  const choice = (feature: keyof ReturnType<typeof useFeatures>, name: string, about: string) => <FeatureChoice feature={feature} name={name} about={about} />;
  return <>
    <p className="muted">{tr("한국에서 쓰도록 만든 기능입니다. 서버를 한국어로 처음 설정하면 한국 공휴일이 켜진 채로 시작합니다. 네이버, 구글, iCloud 캘린더는 캘린더 동기화에서 켜고 끕니다.")}</p>
    {choice('koreanHolidays', tr("한국 공휴일"), tr("설날, 추석, 대체공휴일 같은 한국 공휴일을 캘린더에 표시하고, 프로세스 일정을 짤 때 주말처럼 쉬는 날로 셉니다. 끄면 주말과 회사 휴일만 쉬는 날이 됩니다. 이미 정해진 날짜는 바뀌지 않습니다."))}
    {choice('workReport', tr("주간업무 양식"), tr("한국 공공기관의 주간업무 보고 양식입니다. 켜면 주간 보고에 카드 표와 함께 주간업무 양식이 생겨, 두 기간을 ◇ - ㆍ 줄로 정리해 한글(HWP) 문서에 붙여 넣을 수 있습니다. 끄면 카드 표만 보이고, 써 둔 내용은 그대로 남습니다."))}
    <p className="muted">{tr("AI 요약, 보드에 묻기, AI 라벨 같은 AI 기능은 AI 설정의 기능별 사용에서 하나씩 켜고 끕니다.")}</p>
  </>;
}

function AiActivation() {
  const enabled = useAiEnabled();
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['me'] }));
  return <>
    <h3>{tr("AI 기능 활성화")}</h3>
    <div className="segments" role="group" aria-label={tr("AI 기능 활성화")}>
      <button aria-pressed={enabled} disabled={action.isPending} onClick={() => action.mutate({ method: 'PATCH', path: '/ai/feature', body: { enabled: true } })}>{tr("켜기")}</button>
      <button aria-pressed={!enabled} disabled={action.isPending} onClick={() => action.mutate({ method: 'PATCH', path: '/ai/feature', body: { enabled: false } })}>{tr("끄기")}</button>
    </div>
    {action.error && <p className="form-error" role="alert">{action.error.message}</p>}
    <p className="muted">{tr("모든 사용자에게 적용됩니다. 끄면 AI 기능과 관련 메뉴를 숨기고 자동 실행을 중지합니다. 켤 때는 AI 서버에 대화용 모델이 있는지 먼저 확인합니다.")}</p>
  </>;
}

/** What each part of the AI does, in the order of the switches. */
const aiFeatureNames = (): Record<AiFeature, [string, string]> => ({
  summaries: [tr("AI 요약"), tr("보드와 내 작업의 요약, 프로세스의 지연 사유, 주간 보고의 한 줄 정리")],
  chat: [tr("보드에 묻기"), tr("채팅의 미라에게 보고 있는 보드의 일과 사용법을 묻기")],
  memory: [tr("미라의 기억"), tr("미라가 각자와 나눈 대화를 남겨 지난 대화를 이어 답함. 대화는 본인만 봄")],
  writing: [tr("본문에서 AI에게 요청"), tr("카드 본문의 @@ 요청, 고른 문단 다듬기, 본문 정리")],
  process: [tr("프로세스 흐름도 그리기"), tr("AI에게 업무를 말하면 프로세스의 단계를 그려 줌")],
  labels: [tr("AI 라벨"), tr("카드에 라벨을 자동으로 붙임")],
  guides: [tr("보드 지침서 정리"), tr("카드와 댓글에서 보드의 규칙을 모아 지침서를 씀")],
  agents: [tr("AI 에이전트"), tr("카드 댓글에서 @로 부르는 AI 팀원")],
  reportDrafts: [tr("주간업무 초안"), tr("주간업무 양식에 들어갈 줄을 AI가 미리 씀")],
  translation: [tr("콘텐츠 번역"), tr("카드 제목·본문·댓글을 각자 고른 언어로 번역")],
  search: [tr("비슷한 카드 찾기"), tr("검색할 때 글자가 달라도 뜻이 비슷한 카드를 함께 보여 줌")],
});

/** Each part of the AI, on or off for everyone, while the AI as a whole is on. */
function AiFeatureSwitches() {
  const features = useMe().data?.aiFeatures;
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['me'] }));
  if (!features) return null;
  const names = aiFeatureNames();
  return <>
    <h3>{tr("기능별 사용")}</h3>
    <p className="muted">{tr("모든 사용자에게 적용됩니다. 끈 기능은 메뉴와 버튼을 숨기고 자동 실행도 멈춥니다. 이미 쓴 내용은 지우지 않고, 다시 켜면 그대로 보입니다.")}</p>
    <ul className="ai-features">
      {AI_FEATURES.map((f) => {
        const [name, about] = names[f];
        return (
          <li key={f}>
            <div><strong>{name}</strong><small className="muted">{about}</small>
              {action.error && (action.variables?.body as Record<string, boolean> | undefined)?.[f] && <small className="form-error" role="alert">{action.error.message}</small>}</div>
            <div className="segments" role="group" aria-label={name}>
              <button aria-pressed={features[f]} disabled={action.isPending} onClick={() => action.mutate({ method: 'PATCH', path: '/ai/features', body: { [f]: true } })}>{tr("켜기")}</button>
              <button aria-pressed={!features[f]} disabled={action.isPending} onClick={() => action.mutate({ method: 'PATCH', path: '/ai/features', body: { [f]: false } })}>{tr("끄기")}</button>
            </div>
          </li>
        );
      })}
    </ul>
  </>;
}

/**
 * What the oracle learned from Mira (server/oracle.ts): the words people ask by that the manual does not use, each with
 * the page it is of. One learned wrong is taken back here, and not learned again.
 */
function OracleWords() {
  const words = useQuery({ queryKey: ['oracle'], queryFn: () => api<{ words: OracleWord[] }>('GET', '/ai/oracle') }).data?.words;
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['oracle'] }));
  return (
    <>
      <p className="muted">{tr("사용법에 없는 말로 물어도, 미라가 어느 페이지인지 확신하고 사용법 검색도 같은 페이지를 찾은 질문이 두 번 나오면, 그 말을 그 페이지의 말로 배웁니다. 다음부터는 AI 없이도 그 말로 페이지를 찾습니다. 잘못 배운 말은 지우면 다시 배우지 않습니다.")}</p>
      {words && !words.length && <p className="muted">{tr("아직 배운 말이 없습니다.")}</p>}
      {!!words?.length && (
        <ul className="oracle-words">
          {words.map((w) => (
            <li key={w.id}>
              <span><strong>{w.word}</strong> → {w.title ?? w.slug}</span>
              <small className="muted">{tr("질문 {0}개에서 배움 · {1}", { 0: w.heard, 1: formatMoment(w.learnedAt) })}</small>
              <button className="button small" disabled={action.isPending} onClick={() => action.mutate({ method: 'DELETE', path: `/ai/oracle/${w.id}` })}>{tr("삭제")}</button>
            </li>
          ))}
        </ul>
      )}
      {action.error && <p className="form-error" role="alert">{action.error.message}</p>}
    </>
  );
}

/** The accounts that an AI works with: apart from the people, made with a name alone, since no one logs in with them. */
function Agents() {
  const agents = useUsers().data?.filter((u) => u.isAgent) ?? [];
  const action = useAction();
  /** Counts the agents made here, so that the field is empty again after each. */
  const [made, setMade] = useState(0);
  return (
    <>
      <p className="muted">{tr("카드 댓글에서 @이름으로 부르면 AI가 카드를 읽고 댓글로 답하는 계정입니다. 모든 보드에 들어가 있고, 사람이 로그인할 수는 없습니다. 팀원 목록에는 나오지 않습니다.")}</p>
      {agents.length > 0 && (
        <ul className="agent-list">
          {agents.map((u) => (
            <li key={u.id}>
              <Avatar user={u} size={28} />
              <EditableText value={u.name} label={tr("{0} 이름", { 0: u.name })} maxLength={40} required onSave={(name) => action.mutate({ method: 'PATCH', path: `/agents/${u.id}`, body: { name } })} />
              {!u.active && <span className="tag">{tr("비활성")}</span>}
              {u.active ? (
                <ConfirmButton className="button small" title={tr("댓글에서 불러도 답하지 않습니다")} confirmText={tr("정말 비활성화")} onConfirm={() => action.mutate({ method: 'PATCH', path: `/agents/${u.id}`, body: { active: false } })}>{tr("비활성화")}</ConfirmButton>
              ) : (
                <button className="button small" onClick={() => action.mutate({ method: 'PATCH', path: `/agents/${u.id}`, body: { active: true } })}>{tr("다시 활성화")}</button>
              )}
              <ConfirmButton className="button small" title={tr("에이전트와 그 에이전트가 단 댓글을 지웁니다. 되돌릴 수 없습니다")} confirmText={tr("댓글과 함께 영구 삭제")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/agents/${u.id}` })}>{tr("삭제")}</ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      <NameForm key={made} autoFocus={false} label={tr("새 AI 에이전트 이름")} placeholder={tr("새 AI 에이전트 이름 (예: Mira)")} button={tr("에이전트 추가")} onSubmit={(name) => action.mutateAsync({ method: 'POST', path: '/agents', body: { name } }).then(() => setMade((n) => n + 1))} />
    </>
  );
}

/** How the AI puts together the guides of the boards, now and then, and what it has done. */
function GuideBatch({ onClose }: { onClose: () => void }) {
  const { data, error } = useBatch();
  const users = useUsers().data ?? [];
  const action = useAction();
  return (
    <>
      <p className="muted">{tr("AI가 보드의 모든 카드를 읽고 보드 지침서를 정리합니다. 지난번 이후 내용이 바뀐 보드만 읽고, LM Studio가 꺼져 있으면 켜질 때까지 기다립니다.")}</p>
      {error && <p className="form-error" role="alert">{error.message}</p>}
      {data && (
        <>
          <div className="batch-controls">
            <div className="segments" role="group" aria-label={tr("실행 주기")}>
              {SCHEDULES.map(([value, name]) => (
                <button key={value} aria-pressed={data.schedule === value} onClick={() => action.mutate({ method: 'PATCH', path: '/batch', body: { schedule: value } })}>
                  {name}
                </button>
              ))}
            </div>
            <button className="button small" onClick={() => action.mutate({ method: 'POST', path: '/batch/run', body: {} })}>{tr("모든 보드 지금 실행")}</button>
          </div>
          <h3>{tr("수행 내역")}</h3>
          {data.runs.length === 0 && <p className="muted">{tr("아직 실행한 적이 없습니다.")}</p>}
          <ul className="batch-runs">
            {data.runs.map((r) => {
              const [name, color] = STATUS[r.status];
              const starter = r.userId === null ? tr("자동") : (users.find((u) => u.id === r.userId)?.name ?? tr("알 수 없음"));
              const details = [
                starter,
                r.cards !== null && tr("카드 {0}개", { 0: r.cards }),
                r.finishedAt && r.status === 'done' && duration(r),
                r.model && shortName(r.model),
              ].filter(Boolean).join(' · ');
              return (
                <li key={r.id}>
                  <details>
                    <summary>
                      <span className={`label ${color}`}>{name}</span>
                      <strong>{r.boardName}</strong>
                      <span className="muted">{details}</span>
                      <time className="muted" dateTime={r.startedAt} title={new Date(r.startedAt).toLocaleString(getLanguage())}>{formatTime(r.startedAt)}</time>
                    </summary>
                    <div>
                      {r.error && <p className="form-error">{r.error}</p>}
                      {r.result && <pre>{r.result}</pre>}
                      {r.isPrivate && <p className="muted">{tr("개인 보드라 내용은 본인만 볼 수 있습니다.")}</p>}
                      {!r.error && !r.result && !r.isPrivate && <p className="muted">{tr("끝나면 결과가 여기에 나옵니다.")}</p>}
                      {r.boardId !== null && !r.isPrivate && <a {...linkTo(`/b/${r.boardId}/guide`, onClose)}>{tr("지침서 열기")}</a>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

/** What is wrong with the backups of a place, or null. */

function BackupState() {
  const { data, error } = useBackups();
  const action = useAction();
  if (error) return <p className="form-error" role="alert">{error.message}</p>;
  if (!data) return null;
  return (
    <>
      <p className="muted">{tr("매일 한 번 알아서 백업합니다. 최근 14일은 매일, 그 전 12주는 주마다 하나씩 남기고, 직접 만든 백업은 지우지 않습니다.")}</p>
      <ul className="backup-places">
        {data.map((p) => {
          const trouble = backupTrouble(p);
          return (
            <li key={p.dir}>
              <span className={`label ${trouble ? 'red' : 'green'}`}>{trouble ? tr("확인 필요") : tr("정상")}</span>
              <div>
                <code>{p.dir}</code>
                {trouble && <p className="form-error">{trouble}</p>}
                {p.last && <p className="muted">{tr("마지막 백업 ")}{formatTime(p.last.at)} · {formatSize(p.last.size)}{tr(" · 모두 ")}{p.count}{tr("개")}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {data.length > 0 && data.every((p) => p.isSameDisk) && (
        <p className="backup-note">{tr("백업이 자료와 같은 디스크에 있어서, 디스크가 고장 나면 함께 잃습니다. 아래에 외장 디스크나 NAS의 폴더를 적으면 거기에도 저장합니다.")}</p>
      )}
      <div className="batch-controls">
        <button className="button small" disabled={action.isPending} onClick={() => action.mutate({ method: 'POST', path: '/backups' })}>{tr("지금 백업")}</button>
      </div>
      <OtherPlace current={data[1]?.dir ?? null} />
    </>
  );
}

/**
 * One of the backups in place of all there is now, which is backed up first. The server sets it aside and starts
 * again to put it in place; whoever is logged in then logs in as they could when it was made.
 */
function RestoreBackup() {
  const places: BackupPlace[] = useBackups().data ?? [];
  const [chosen, setChosen] = useState('');
  const [password, setPassword] = useState('');
  const [isSure, setSure] = useState(false);
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [done, setDone] = useState<{ at: string; restarts: boolean } | null>(null);
  const choices = places.flatMap((p) => p.backups.map((b) => ({ ...b, dir: p.dir, key: `${p.dir}\n${b.name}` })));
  if (done) return <><h3>{tr("백업으로 되돌리기")}</h3><Restoring at={done.at} restarts={done.restarts} /></>;
  if (!choices.length) return null;
  const pick = choices.find((b) => b.key === chosen);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pick) return setError(tr("되돌릴 백업을 골라 주세요."));
    setBusy(true);
    setError('');
    try {
      setDone(await api<{ at: string; restarts: boolean }>('POST', '/backups/restore', { dir: pick.dir, name: pick.name, password }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <h3>{tr("백업으로 되돌리기")}</h3>
    <form className="move-form" onSubmit={submit}>
      <p className="muted">{tr("고른 백업을 만든 때로 이 서버의 보드, 카드, 계정과 모든 기록을 되돌립니다. 지금 자료는 먼저 백업해 두고, 서버가 다시 시작하면 그때의 계정으로 로그인합니다.")}</p>
      <label>{tr("백업 ")}
        <select value={chosen} onChange={(e) => setChosen(e.target.value)} disabled={isBusy} required>
          <option value="">{tr("골라 주세요")}</option>
          {places.filter((p) => p.backups.length).map((p) => (
            <optgroup key={p.dir} label={p.dir}>
              {p.backups.map((b) => (
                <option key={b.name} value={`${p.dir}\n${b.name}`}>{formatMoment(b.at)} · {formatSize(b.size)} · {b.isAuto ? tr("자동") : tr("직접")}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label>{tr("내 비밀번호 ")}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" disabled={isBusy} />
      </label>
      <label className="check"><input type="checkbox" checked={isSure} onChange={(e) => setSure(e.target.checked)} disabled={isBusy} />{tr("백업한 뒤에 바뀐 것은 이 서버에서 사라지고, 되돌리기 직전 백업에만 남습니다")}</label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button small danger" disabled={isBusy || !isSure || !pick}>{isBusy ? tr("백업을 확인하는 중") : tr("이 백업으로 되돌리기")}</button>
    </form>
    </>
  );
}

/** While the server starts again to put the backup in place; then the page loads anew. */
function Restoring({ at, restarts }: { at: string; restarts: boolean }) {
  const isLate = useRestart(restarts);
  return (
    <div className="move-made" role="status">
      <p><strong>{tr("{0}에 만든 백업을 확인했습니다.", { 0: formatMoment(at) })}</strong></p>
      <p>{isLate ? tr("서버가 다시 켜지지 않으면 서버를 직접 다시 시작해 주세요. 켜지면 백업한 때로 돌아갑니다.") : tr("서버를 다시 시작해 백업한 때로 되돌리는 중입니다. 끝나면 화면을 다시 불러옵니다.")}</p>
    </div>
  );
}

/** What the attached files take, and the room left on their disk, below which uploads stop. */
function StorageState() {
  const s = useStorage().data;
  if (!s) return null;
  return (
    <>
      <p className="muted">{tr("첨부파일과 프로필 사진 ")}{s.files}{tr("개 · ")}{formatSize(s.bytes)}{tr(" · 디스크 남은 공간 ")}{formatSize(s.free)} / {formatSize(s.total)}</p>
      {isLowOnSpace(s) && <p className="form-error" role="alert">{tr("디스크 공간이 얼마 남지 않았습니다. ")}{formatSize(s.floor)}{tr("보다 적게 남으면 파일을 올릴 수 없습니다. 오래된 백업이나 큰 파일을 정리해 주세요.")}</p>}
    </>
  );
}

/** Whether admins have to log in with a code from an app too. Only an admin who does may require it. */
type MailState = { from: string | null; source: 'admin' | 'env' | null; smtp: { host: string; port: number; secure: boolean; user: string; from: string | null } | null };

/**
 * The SMTP account that the server sends from: the codes that check an address is someone's, forgotten passwords and
 * 알림 메일. The server is asked to take it before it is kept. Without one here, the one of `.env`, if any.
 */
function MailSettings() {
  const { data } = useQuery({ queryKey: ['admin-mail'], queryFn: () => api<MailState>('GET', '/admin/mail') });
  const [form, setForm] = useState<{ host: string; port: string; secure: boolean; user: string; pass: string; from: string } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [isBusy, setBusy] = useState(false);
  if (!data) return null;
  const shown = form ?? {
    host: data.smtp?.host ?? '', port: String(data.smtp?.port ?? 465), secure: data.smtp?.secure ?? true,
    user: data.smtp?.user ?? '', pass: '', from: data.smtp?.from ?? '',
  };
  const edit = (change: Partial<typeof shown>) => setForm({ ...shown, ...change });
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await task();
      await queryClient.invalidateQueries({ queryKey: ['admin-mail'] });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(async () => {
    await api('PUT', '/admin/mail', {
      host: shown.host.trim(), port: Number(shown.port), secure: shown.secure, user: shown.user.trim(),
      ...(shown.pass && { pass: shown.pass }), ...(shown.from.trim() && { from: shown.from.trim() }),
    });
    setForm(null);
    setNote(tr("SMTP 서버에 연결해 확인하고 저장했습니다."));
  });
  const test = () => run(async () => {
    const { to } = await api<{ to: string }>('POST', '/admin/mail/test');
    setNote(tr("{0}(으)로 테스트 메일을 보냈습니다. 받은편지함을 확인해 주세요.", { 0: to }));
  });
  const isSame = !!data.smtp && shown.host === data.smtp.host && shown.user === data.smtp.user;
  return (
    <>
      <p className="muted">
        {data.from
          ? tr("켜져 있습니다. {0}에서 초대 가입과 이메일 변경 때 인증번호를, 비밀번호를 잊었을 때 임시 비밀번호를, 켠 사람에게 알림 메일을 보냅니다.", { 0: data.from })
          : tr("꺼져 있습니다. 메일을 보낼 계정이 없어 이메일 주소를 확인하지 않고 가입되고, 비밀번호 찾기와 알림 메일도 쓸 수 없습니다.")}
        {data.source === 'env' && tr(" 지금은 서버의 .env 설정을 씁니다. 여기서 저장하면 이 설정이 대신 쓰입니다.")}
      </p>
      <form className="mail-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>{tr("SMTP 서버")}<input required maxLength={200} placeholder="smtp.gmail.com" value={shown.host} onChange={(e) => edit({ host: e.target.value })} /></label>
        <label>{tr("포트")}<input required type="number" min={1} max={65535} value={shown.port} onChange={(e) => {
          const port = e.target.value;
          edit({ port, secure: port === '465' ? true : port === '587' ? false : shown.secure });
        }} /></label>
        <label>{tr("암호화")}
          <select aria-label={tr("암호화")} value={shown.secure ? 'tls' : 'starttls'} onChange={(e) => edit({ secure: e.target.value === 'tls' })}>
            <option value="tls">{tr("SSL/TLS (보통 465)")}</option>
            <option value="starttls">{tr("STARTTLS (보통 587)")}</option>
          </select>
        </label>
        <label>{tr("계정")}<input required maxLength={200} autoComplete="off" placeholder="team@example.com" value={shown.user} onChange={(e) => edit({ user: e.target.value })} /></label>
        <label>{tr("비밀번호")}<input type="password" required={!isSame} maxLength={500} autoComplete="new-password" placeholder={isSame ? tr("저장됨 · 바꾸려면 새로 입력") : tr("앱 비밀번호")} value={shown.pass} onChange={(e) => edit({ pass: e.target.value })} /></label>
        <label>{tr("보내는 주소 (선택)")}<input type="email" maxLength={200} placeholder={tr("비우면 계정 주소")} value={shown.from} onChange={(e) => edit({ from: e.target.value })} /></label>
        <div className="form-actions">
          {data.from && <button type="button" className="button small" disabled={isBusy} onClick={() => void test()}>{tr("나에게 테스트 메일")}</button>}
          {data.source === 'admin' && <ConfirmButton type="button" className="button small" disabled={isBusy} confirmText={tr("지우기")} onConfirm={() => run(() => api('DELETE', '/admin/mail').then(() => setForm(null)))}>{tr("이 설정 지우기")}</ConfirmButton>}
          <button className="button small primary" disabled={isBusy || !form}>{isBusy ? tr("연결 확인 중…") : tr("연결 확인 후 저장")}</button>
        </div>
      </form>
      <p className="muted">{tr("Gmail과 네이버 메일은 계정 비밀번호 대신 그 계정에서 만든 앱 비밀번호를 넣어야 합니다.")}</p>
      {note && <p className="form-note" role="status">{note}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

function AdminOtp() {
  const { data } = useQuery({ queryKey: ['admin-otp'], queryFn: () => api<{ required: boolean }>('GET', '/admin/otp') });
  const action = useAction();
  // Picked first, and made only when confirmed below: it changes at once how every admin logs in.
  const [picked, pick] = useState<boolean | null>(null);
  if (!data) return null;
  const set = (required: boolean) => action.mutate({ method: 'PUT', path: '/admin/otp', body: { required } }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }) });
  return (
    <>
      <p className="muted">{tr("켜면 관리자는 로그인할 때 인증 앱의 코드도 입력해야 하고, 2단계 인증을 켜지 않은 관리자는 관리 기능을 쓸 수 없습니다. 내가 2단계 인증을 쓰고 있어야 켤 수 있습니다.")}</p>
      <div className="segments" role="group" aria-label={tr("관리자 2단계 인증")}>
        {([[false, tr("선택")], [true, tr("필수")]] as const).map(([value, name]) => (
          <button key={name} aria-pressed={(picked ?? data.required) === value} disabled={action.isPending} onClick={() => pick(value === data.required ? null : value)}>
            {name}
          </button>
        ))}
      </div>
      {picked !== null && (
        <ConfirmBar
          text={picked ? tr("필수로 바꾸면 관리자는 로그인할 때 인증 앱의 코드도 넣어야 하고, 2단계 인증을 켜지 않은 관리자는 관리 기능을 바로 쓸 수 없게 됩니다.") : tr("선택으로 바꾸면 관리자도 비밀번호만으로 로그인할 수 있습니다.")}
          label={picked ? tr("필수로 바꾸기") : tr("선택으로 바꾸기")}
          onCancel={() => pick(null)}
          onConfirm={() => set(picked)}
        />
      )}
    </>
  );
}

/** Where a link to join goes, in words. */
export const inviteTarget = (i: PendingInvite) => (i.boardName ? tr("{0} 보드", { 0: i.boardName }) : tr("팀({0})", { 0: roleNames[i.role] }));

/** Links to join that nobody has used yet, of everyone, which admins can take back. */
function PendingInvites() {
  const invites = useInvites().data;
  const users = useUsers().data ?? [];
  if (!invites) return null;
  if (!invites.length) return <p className="muted">{tr("쓰지 않은 초대 링크가 없습니다.")}</p>;
  return <InviteList invites={invites} users={users} />;
}

/** Links to join, each with who made it and until when it works, and a button that takes it back. */
export function InviteList({ invites, users }: { invites: PendingInvite[]; users: User[] }) {
  const action = useAction();
  const nameOf = (id: number | null) => users.find((u) => u.id === id)?.name;
  return (
    <ul className="pending-invites" aria-label={tr("쓰지 않은 초대 링크")}>
      {invites.map((i) => (
        <li key={i.id}>
          <div>
            <strong>{inviteTarget(i)}</strong>
            <p className="muted">
              {nameOf(i.createdBy) ? tr("{0}님이", { 0: nameOf(i.createdBy) }) : tr("예전에")} {i.createdAt ? tr("{0}에 ", { 0: formatTime(i.createdAt) }) : ''}{tr("만듦 · ")}{formatTime(i.expiresAt)}{tr("까지 ")}</p>
          </div>
          <ConfirmButton className="button small" confirmText={tr("정말 취소")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/invites/${i.id}` })}>{tr("취소")}</ConfirmButton>
        </li>
      ))}
    </ul>
  );
}

/** What admins did to accounts and to who may join, the latest first. */
function AuditLog() {
  const entries = useAudit().data;
  const users = useUsers().data ?? [];
  if (!entries) return null;
  if (!entries.length) return <p className="muted">{tr("아직 기록이 없습니다.")}</p>;
  const name = (id: number | null) => users.find((u) => u.id === id)?.name ?? tr("알 수 없는 사람");
  return (
    <ul className="audit-log" aria-label={tr("관리 기록")}>
      {entries.map((e) => (
        <li key={e.id}>
          <time className="muted" dateTime={e.at}>{formatTime(e.at)}</time>
          <span>{auditText(e, name)}</span>
        </li>
      ))}
    </ul>
  );
}

/** One thing that was done, in a sentence. */
export function auditText(e: AuditEntry, name: (id: number | null) => string): string {
  const [actor, user] = [tr("{0}님이", { 0: name(e.actorId) }), tr("{0}님", { 0: name(e.userId) })];
  switch (e.action) {
    case 'invite': return tr("{0} {1} 초대 링크를 만들었습니다.", { 0: actor, 1: e.detail });
    case 'invite-cancel': return tr("{0} {1} 초대 링크를 취소했습니다.", { 0: actor, 1: e.detail });
    case 'invite-parent': return tr("{0} {1}의 초대 관계를 변경했습니다. {2}", { 0: actor, 1: user, 2: e.detail });
    case 'join': return tr("{0}이 {1}초대 링크로 {2}에 가입했습니다.", { 0: user, 1: e.actorId === null ? '' : tr("{0}님의 ", { 0: name(e.actorId) }), 2: e.detail });
    case 'reset-link': return tr("{0} {1}의 비밀번호 재설정 링크를 만들었습니다.", { 0: actor, 1: user });
    case 'password-reset': return tr("{0}이 재설정 링크로 비밀번호를 바꿨습니다.", { 0: user });
    case 'jira-import': return tr("{0} Jira 프로젝트 {1}을 가져왔습니다.", { 0: actor, 1: e.detail });
    case 'password-mail': return tr("{0}이 메일로 받은 임시 비밀번호로 로그인해 비밀번호를 바꿨습니다.", { 0: user });
    case 'sso-link': return tr("{0}이 {1} 계정으로 처음 로그인해 연결했습니다.", { 0: user, 1: e.detail });
    case 'sso-unlink': return tr("{0}이 {1} 계정 연결을 끊었습니다.", { 0: user, 1: e.detail });
    case 'sso-takeover': return tr("{0}의 이메일이 확인되지 않아, {1} 로그인으로 계정을 넘겨받으며 기존 비밀번호·2단계 인증·로그인·API 토큰을 없앴습니다.", { 0: user, 1: e.detail });
    case 'board-import': return tr("{0} 보드를 가져왔습니다: {1}", { 0: actor, 1: e.detail });
    case 'token-add': return tr("{0}이 API 토큰 {1}을 만들었습니다.", { 0: user, 1: e.detail });
    case 'token-delete': return tr("{0}이 API 토큰 {1}을 지웠습니다.", { 0: user, 1: e.detail });
    case 'board-close': return tr("{0} 보드를 종료했습니다: {1}", { 0: actor, 1: e.detail });
    case 'board-move-out': return tr("{0} 보드를 다른 서버로 옮길 파일을 만들었습니다: {1}", { 0: actor, 1: e.detail });
    case 'board-move-in': return tr("{0} 다른 서버의 보드를 가져왔습니다: {1}", { 0: actor, 1: e.detail });
    case 'board-open': return tr("{0} 종료된 보드를 다시 열었습니다: {1}", { 0: actor, 1: e.detail });
    case 'webhook-add': return tr("{0} 웹훅을 걸었습니다: {1}", { 0: actor, 1: e.detail });
    case 'webhook-delete': return tr("{0} 웹훅을 지웠습니다: {1}", { 0: actor, 1: e.detail });
    case 'otp-removed': return tr("{0} {1}의 2단계 인증을 해제했습니다.", { 0: actor, 1: user });
    case 'role': return tr("{0} {1}을 {2}로 바꿨습니다.", { 0: actor, 1: user, 2: roleNames[e.detail as Role] ?? tr("일반멤버") });
    case 'guest-in': return tr("{0} 외부 사람이던 {1}을 팀원으로 들였습니다.", { 0: actor, 1: user });
    case 'deactivate': return tr("{0} {1}을 비활성화했습니다.", { 0: actor, 1: user });
    case 'activate': return tr("{0} {1}을 다시 활성화했습니다.", { 0: actor, 1: user });
    case 'agent-add': return tr("{0} AI 에이전트 {1}을 추가했습니다.", { 0: actor, 1: e.detail });
    case 'feature': return tr("{0} 기능 설정을 바꿨습니다: {1}", { 0: actor, 1: e.detail.replace(/^aiLanguage (\w+)$/, (_, id: string) => `${tr("팀이 함께 보는 글의 언어")} ${LANGUAGES.find((l) => l.id === id)?.name ?? id}`).replace(/^workReport /, `${tr("주간업무 양식")} `).replace(/^koreanHolidays /, `${tr("한국 공휴일")} `).replace(/^naverCalendar /, `${tr("네이버 캘린더")} `).replace(/^googleCalendar /, `${tr("구글 캘린더")} `).replace(/^icloudCalendar /, `${tr("iCloud 캘린더")} `).replace(/^releaseNotice /, `${tr("업데이트 내용 공지")} `).replace(/^autoUpdate on (\d+)-(\d+)$/, (_, from: string, to: string) => `${tr("자동 업데이트")} ${tr("켜기")} (${tr("{0}시~{1}시", { 0: from, 1: to })})`).replace(/^autoUpdate /, `${tr("자동 업데이트")} `).replace(/ on$/, ` ${tr("켜기")}`).replace(/ off$/, ` ${tr("끄기")}`) });
    case 'agent-delete': return tr("{0} AI 에이전트 {1}을 삭제했습니다.", { 0: actor, 1: e.detail });
    case 'agent-rename': return tr("{0} AI 에이전트 {1}의 이름을 {2}로 바꿨습니다.", { 0: actor, 1: e.detail, 2: name(e.userId) });
    case 'agent': return e.detail === 'on' ? tr("{0} {1}을 AI 에이전트로 표시했습니다.", { 0: actor, 1: user }) : tr("{0} {1}의 AI 에이전트 표시를 해제했습니다.", { 0: actor, 1: user });
    case 'admin-otp': return e.detail === 'on' ? tr("{0} 관리자 2단계 인증을 필수로 바꿨습니다.", { 0: actor }) : tr("{0} 관리자 2단계 인증을 선택으로 바꿨습니다.", { 0: actor });
    case 'announcement': {
      const [kind, ...said] = e.detail.split(' ');
      const text = said.join(' ');
      return kind === 'remove' ? tr("{0} 공지를 내렸습니다: {1}", { 0: actor, 1: text }) : kind === 'edit' ? tr("{0} 공지를 고쳤습니다: {1}", { 0: actor, 1: text }) : tr("{0} 공지를 올렸습니다: {1}", { 0: actor, 1: text });
    }
    case 'move-out': {
      const [boards, cards, files] = e.detail.split(' ');
      return tr("{0} 다른 서버로 옮길 이사용 파일을 만들었습니다. 보드 {1}개, 카드 {2}개, 파일 {3}개.", { 0: actor, 1: boards, 2: cards, 3: files });
    }
    case 'move-in': {
      const [boards, cards, files] = e.detail.split(' ');
      return tr("{0} 다른 서버의 이사용 파일을 가져와 이 서버의 자료를 바꿨습니다. 보드 {1}개, 카드 {2}개, 파일 {3}개.", { 0: actor, 1: boards, 2: cards, 3: files });
    }
    case 'update': return e.detail.endsWith(' auto')
      ? tr("서버가 정한 시간에 스스로 새 버전으로 업데이트를 시작했습니다: {0}", { 0: e.detail.slice(0, -' auto'.length) })
      : tr("{0} 새 버전으로 업데이트를 시작했습니다: {1}", { 0: actor, 1: e.detail });
    case 'backup-restore': {
      const [made, before] = e.detail.split(' ');
      return before
        ? tr("{0} {1}에 만든 백업으로 서버를 되돌렸습니다. 되돌리기 전 자료는 {2} 백업에 남아 있습니다.", { 0: actor, 1: formatMoment(made), 2: formatMoment(before) })
        : tr("{0} {1}에 만든 백업으로 서버를 되돌렸습니다.", { 0: actor, 1: formatMoment(made) });
    }
    case 'backup-place': return e.detail ? tr("{0} 다른 디스크 백업 폴더를 {1}로 정했습니다.", { 0: actor, 1: e.detail }) : tr("{0} 다른 디스크 백업을 그만 쓰게 했습니다.", { 0: actor });
    case 'ai-enabled': return tr("{0} AI 기능을 {1}했습니다.", { 0: actor, 1: e.detail === 'on' ? tr("활성화") : tr("비활성화") });
    case 'ai-feature': {
      const [feature, on] = e.detail.split(' ');
      const what = aiFeatureNames()[feature as AiFeature]?.[0] ?? feature;
      return on === 'on' ? tr("{0} AI 기능 {1}을 켰습니다.", { 0: actor, 1: what }) : tr("{0} AI 기능 {1}을 껐습니다.", { 0: actor, 1: what });
    }
    case 'ai-server': return tr("{0} AI 서버를 {1}로 바꿨습니다.", { 0: actor, 1: e.detail });
    case 'oracle-refuse': {
      const [word, ...page] = e.detail.split(' ');
      return tr("{0} 미라가 배운 말을 지웠습니다: {1} → {2}", { 0: actor, 1: word, 2: page.join(' ') });
    }
    case 'mail-server': return e.detail ? tr("{0} 메일을 보낼 SMTP 계정을 {1}로 정했습니다.", { 0: actor, 1: e.detail }) : tr("{0} 페이지에서 정한 SMTP 설정을 지웠습니다.", { 0: actor });
    case 'link-add': return tr("{0} 즐겨찾기 링크를 추가했습니다: {1}", { 0: actor, 1: e.detail });
    case 'link-edit': return tr("{0} 즐겨찾기 링크를 고쳤습니다: {1}", { 0: actor, 1: e.detail });
    case 'link-delete': return tr("{0} 즐겨찾기 링크를 지웠습니다: {1}", { 0: actor, 1: e.detail });
    case 'group-add': return tr("{0} 그룹을 만들었습니다: {1}", { 0: actor, 1: e.detail });
    case 'group-rename': return tr("{0} 그룹 이름을 바꿨습니다: {1}", { 0: actor, 1: e.detail });
    case 'group-delete': return tr("{0} 그룹을 지웠습니다: {1}", { 0: actor, 1: e.detail });
  }
}

/** The folder on another disk where backups also go. The server checks that it can write there, and backs up at once. */
function OtherPlace({ current }: { current: string | null }) {
  const action = useAction();
  const [dir, setDir] = useState(current ?? '');
  useEffect(() => setDir(current ?? ''), [current]);
  const save = (e: FormEvent) => {
    e.preventDefault();
    action.mutate({ method: 'PUT', path: '/backups/place', body: { dir: dir.trim() || null } });
  };
  return (
    <form className="inline-form" onSubmit={save}>
      <span className="muted">{tr("다른 디스크")}</span>
      <input className="wide" aria-label={tr("다른 디스크의 백업 폴더")} placeholder={tr("다른 디스크의 폴더, 예: /Volumes/백업디스크/mira")} maxLength={500} value={dir} onChange={(e) => setDir(e.target.value)} />
      <button className="button small" disabled={action.isPending || dir.trim() === (current ?? '')}>{action.isPending ? tr("백업하는 중") : tr("저장")}</button>
      {current && (
        <ConfirmButton className="button small" title={tr("이 디스크에는 더 백업하지 않습니다. 이미 있는 백업은 남습니다")} disabled={action.isPending} confirmText={tr("정말 그만 쓰기")} onConfirm={() => action.mutate({ method: 'PUT', path: '/backups/place', body: { dir: null } })}>{tr("그만 쓰기")}</ConfirmButton>
      )}
    </form>
  );
}

/** Days off besides the public holidays. Those of past years are not shown. */
function Holidays() {
  const holidays = useHolidays().data ?? [];
  const action = useAction();
  const [date, setDate] = useState<string | null>(null);
  const [name, setName] = useState('');
  const shown = holidays.filter((h) => h.date >= `${today().slice(0, 4)}-01-01`);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!date || !name.trim()) return;
    action.mutate({ method: 'PUT', path: `/holidays/${date}`, body: { name: name.trim() } }, { onSuccess: () => { setDate(null); setName(''); } });
  };
  return (
    <>
      <p className="muted">{tr("공휴일 말고 회사가 쉬는 날입니다. 달력과 공정표에 휴일로 보이고, 프로세스 단계의 일정을 짤 때 주말처럼 건너뜁니다. 이미 정해 둔 일정은 바뀌지 않습니다.")}</p>
      {shown.length > 0 && (
        <ul className="holiday-list">
          {shown.map((h) => (
            <li key={h.date}>
              <span>{formatDay(h.date)}</span>
              <strong>{h.name}</strong>
              <ConfirmButton className="icon-button" aria-label={tr("{0} 삭제", { 0: h.name })} title={tr("지우면 프로세스 일정이 이 날도 일하는 날로 다시 셈합니다")} disabled={action.isPending} confirmText={tr("정말 삭제")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/holidays/${h.date}` })}>
                <X size={16} />
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={add}>
        <DateField name={tr("날짜")} Icon={CalendarDays} value={date} onSave={setDate} />
        <input aria-label={tr("휴일 이름")} placeholder={tr("예: 창립기념일")} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="button small" disabled={!date || !name.trim() || action.isPending}>{tr("추가")}</button>
      </form>
    </>
  );
}

const shortName = (id: string) => id.split('/').at(-1)!;

/** What the AI writes for everyone, in one language: what each person asks it is answered in their own. */
function TeamLanguage() {
  const { data } = useAiServer();
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['ai'] }));
  if (!data) return null;
  return (
    <>
      <p className="muted">{tr("자동 라벨, 보드 지침서, AI 에이전트의 답을 이 언어로 씁니다. 요약, 채팅, 글쓰기는 저마다 고른 화면 언어로 답합니다. 서버를 처음 설정한 언어로 시작합니다.")}</p>
      <select aria-label={tr("팀이 함께 보는 글의 언어")} value={data.language} disabled={action.isPending}
        onChange={(e) => action.mutate({ method: 'PUT', path: '/ai/language', body: { language: e.target.value } })}>
        {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </>
  );
}

/**
 * All that was chosen of the AI let go of at once, back to the server's own setting (.env): also with the AI off, and
 * when the server chosen does not answer any more.
 */
function AiReset() {
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    setError('');
    try {
      await api('DELETE', '/ai/server');
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p className="muted">{tr("AI 설정 지우기는 여기서 고른 서버 주소와 토큰, AI 모델, 임베딩 모델을 모두 지우고 서버 설정(.env)의 값으로 돌아갑니다. 그 서버가 지금 응답하지 않아도 지웁니다.")}</p>
      <ConfirmButton className="button small danger" disabled={isBusy} confirmText={tr("지우고 서버 기본값으로")} onConfirm={() => void reset()}>{tr("AI 설정 지우기")}</ConfirmButton>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

/** LM Studio on the computer of the server, or on another one in the same network, which may have a stronger GPU. */
function ServerPicker() {
  const { data } = useAiServer();
  const [text, setText] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  if (!data) return null;
  const choose = async (body: { url: string | null; token?: string | null }) => {
    setBusy(true);
    setError('');
    try {
      await api('PATCH', '/ai/server', body);
      setText('');
      setToken('');
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Only a token: for the address there is.
  const submit = () => void choose({ url: text.trim() || data.chosen, ...(token.trim() && { token: token.trim() }) });
  return (
    <>
      <p className="muted">{tr("LM Studio의 서버 주소입니다. 다른 컴퓨터의 LM Studio를 쓰려면 그 컴퓨터에서 서버를 켜고 'Serve on Local Network'를 켠 뒤, 그 컴퓨터의 주소를 적으세요. 검색에 쓰는 임베딩 모델(text-embedding-bge-m3)도 그 컴퓨터에 받아 두어야 합니다. LM Studio에서 API 토큰을 요구하게 했다면 그 토큰도 적으세요. ")}</p>
      <p className="server-now">{tr("지금 쓰는 곳: ")}<code>{data.url}</code> {data.chosen ? tr("(관리자가 고름)") : tr("(서버 기본값)")}
        {data.hasToken && tr(" · 토큰 사용")}
      </p>
      <form className="inline-form server-form" onSubmit={(e) => { e.preventDefault(); if (text.trim() || token.trim()) submit(); }}>
        <input className="wide" aria-label={tr("AI 서버 주소")} placeholder={tr("예: 192.168.0.10:1234")} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
        <input
          type="password"
          autoComplete="off"
          aria-label={tr("API 토큰")}
          placeholder={data.hasToken ? tr("토큰 저장됨 · 바꾸려면 새로 입력") : tr("API 토큰 (필요할 때만)")}
          maxLength={500}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <button className="button small" disabled={!(text.trim() || token.trim()) || isBusy}>{isBusy ? tr("연결 확인 중…") : tr("연결")}</button>
        {data.hasToken && <button type="button" className="button small" disabled={isBusy} onClick={() => void choose({ url: data.chosen, token: null })}>{tr("토큰 지우기")}</button>}
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      <AiReset />
    </>
  );
}

function ModelPicker() {
  const { data, error, isFetching, refetch } = useModels();
  const action = useAction();
  // Picked first, and used only when confirmed below: every member's AI changes with it, and a model not yet loaded takes memory.
  const [picked, pick] = useState<string | null>(null);
  if (error) {
    return (
      <div className="model-picker">
        <p className="form-error" role="alert">{error.message}</p>
        <button className="button small" disabled={isFetching} onClick={() => void refetch()}>{tr("다시 확인")}</button>
      </div>
    );
  }
  if (!data) return <p className="muted model-picker">{tr("모델을 찾고 있습니다.")}</p>;
  const { models, auto, chosen, needs } = data;
  const used = models.find((m) => m.id === (chosen ?? auto));
  return (
    <>
      <p className="muted">{tr("모든 팀원의 요약, 본문의 @@, 프로세스 틀, 보드 지침서에 이 모델을 씁니다.")}</p>
      <div className="model-picker">
        <select
          aria-label={tr("AI 모델")}
          value={picked ?? chosen ?? ''}
          disabled={action.isPending}
          onChange={(e) => pick(e.target.value === (chosen ?? '') ? null : e.target.value)}
        >
          <option value="">{auto ? tr("자동 (지금은 {0})", { 0: shortName(auto) }) : tr("쓸 수 있는 모델 없음")}</option>
          {chosen && !models.some((m) => m.id === chosen) && <option value={chosen}>{shortName(chosen)}{tr(" · 지금은 없어서 자동으로 고름")}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>{shortName(m.id)}{m.loaded ? '' : tr(" · 처음에 느림")}</option>
          ))}
        </select>
      </div>
      {picked !== null && (() => {
        const next = models.find((m) => m.id === (picked || auto));
        return (
          <ConfirmBar
            text={tr("모든 팀원의 AI가 이 모델로 바뀝니다: {0}.{1}", { 0: picked ? shortName(picked) : tr("자동으로 고름"), 1: next && !next.loaded ? tr(" 이 모델은 아직 올라가 있지 않아, 처음 답할 때 LM Studio가 올리느라 느리고 메모리를 더 씁니다.") : '' })}
            label={tr("이 모델로 바꾸기")}
            onCancel={() => pick(null)}
            onConfirm={() => action.mutateAsync({ method: 'PATCH', path: '/ai/models', body: { chosen: picked || null } }).finally(() => refetch())}
          />
        );
      })()}
      {used?.context !== undefined && (used.context < needs ? (
        <p className="form-error" role="alert">{tr("LM Studio가 이 모델을 ")}{used.context.toLocaleString(getLanguage())}{tr("토큰 컨텍스트로 올렸습니다. AI는 한 번에 ")}{needs.toLocaleString(getLanguage())}{tr("토큰까지 읽도록 맞춰 있어서, 큰 보드에서는 답하지 못합니다. LM Studio에서 이 모델의 Context Length를 ")}{needs.toLocaleString(getLanguage())}{tr("으로 올려 주세요. ")}</p>
      ) : <p className="muted">{tr("컨텍스트 ")}{used.context.toLocaleString(getLanguage())}{tr("토큰")}</p>)}
    </>
  );
}

/** The model that reads what cards and labels mean, for finding similar cards, asking a board and merging labels. */
function EmbedPicker() {
  const { data, isFetching, refetch } = useModels();
  const action = useAction();
  const [picked, pick] = useState<string | null>(null);
  if (!data) return isFetching ? <p className="muted model-picker">{tr("모델을 찾고 있습니다.")}</p> : null;
  const { embeddings = [], embedModel, embedChosen, embedDefault } = data;
  const isThere = (id: string | null | undefined) => !!id && embeddings.some((m) => m === id || m.split(':')[0] === id);
  return (
    <>
      <p className="muted">{tr("비슷한 카드 찾기, 보드에 묻기의 카드 고르기, 비슷한 라벨 합치기에 씁니다. 바꾸면 모든 카드를 새 모델로 다시 읽습니다.")}</p>
      <div className="model-picker">
        <select
          aria-label={tr("임베딩 모델")}
          value={picked ?? embedChosen ?? ''}
          disabled={action.isPending}
          onChange={(e) => { action.reset(); pick(e.target.value === (embedChosen ?? '') ? null : e.target.value); }}
        >
          <option value="">{embedDefault ? tr("기본 ({0})", { 0: shortName(embedDefault) }) + (isThere(embedDefault) ? '' : tr(" · 지금은 없음")) : tr("기본")}</option>
          {embedChosen && !isThere(embedChosen) && <option value={embedChosen}>{shortName(embedChosen)}{tr(" · 지금은 없음")}</option>}
          {embeddings.filter((m) => m !== embedDefault).map((m) => <option key={m} value={m}>{shortName(m)}</option>)}
        </select>
      </div>
      {!embeddings.length && <p className="form-error" role="alert">{tr("AI 서버에 임베딩 모델이 없습니다. LM Studio에서 bge-m3를 받아 주세요.")}</p>}
      {embeddings.length > 0 && !isThere(embedModel) && picked === null && <p className="form-error" role="alert">{tr("지금 쓰는 임베딩 모델이 AI 서버에 없습니다. 위에서 있는 모델로 바꿔 주세요.")}</p>}
      {action.error && <p className="form-error" role="alert">{action.error.message}</p>}
      {picked !== null && (
        <ConfirmBar
          text={tr("임베딩 모델을 바꿉니다: {0}. 모든 카드와 라벨을 새 모델로 다시 읽고, 그동안은 비슷한 카드가 덜 찾아질 수 있습니다.", { 0: shortName(picked || embedDefault || '') })}
          label={tr("이 모델로 바꾸기")}
          onCancel={() => pick(null)}
          onConfirm={() => action.mutateAsync({ method: 'PATCH', path: '/ai/embed-model', body: { chosen: picked || null } }).then(() => pick(null), () => {}).finally(() => refetch())}
        />
      )}
    </>
  );
}

function duration({ startedAt, finishedAt }: BatchRun) {
  const seconds = Math.max(1, Math.round((Date.parse(finishedAt!) - Date.parse(startedAt)) / 1000));
  return seconds < 60 ? tr("{0}초", { 0: seconds }) : tr("{0}분 {1}초", { 0: Math.floor(seconds / 60), 1: seconds % 60 });
}
