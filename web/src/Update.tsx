import { getLanguage, t as tr, messages } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import type { UpdateStatus, UpdateStep } from '../../shared/types.ts';
import { queryClient, useAction, useUpdate } from './api.ts';
import { formatDay, formatTime } from './format.ts';
import { checkVersion, useNewVersion } from './newVersion.ts';
import { notesOfVersion } from './releaseNotes.ts';
import { ConfirmButton } from './ui.tsx';

/** The steps of an update as the 슈퍼관리자 follows them: those of the button, then the watch, then done. */
type Phase = UpdateStep | 'verify' | 'done';
const PHASES = messages({ backup: '백업', download: '새 버전 받기', build: '설치와 빌드', restart: '다시 시작', verify: '새 버전 확인', done: '완료' }) as Record<Phase, string>;
const ORDER: Phase[] = ['backup', 'download', 'build', 'restart', 'verify', 'done'];
/** How much of the bar each step fills, about as long as it takes: building takes most. */
const WEIGHTS: Record<Phase, number> = { backup: 5, download: 10, build: 45, restart: 10, verify: 30, done: 0 };
/** Why this server is not updated by the button, and how it is then. */
const BY_HAND = messages({
  git: 'git clone으로 받은 폴더가 아니어서 버튼으로 업데이트할 수 없습니다. 새 버전을 받아 ./install.sh를 다시 실행하세요.',
  remote: '이 서버는 다른 저장소에서 받은 코드로 돕니다. 그 저장소에서 하는 방법으로 업데이트하세요.',
  changed: '이 폴더에 고친 파일이 있어 버튼으로 업데이트하지 않습니다. 고친 것을 정리한 뒤 설치한 폴더에서 아래 명령을 실행하세요.',
  service: '서비스로 돌고 있지 않아 새 버전으로 다시 시작할 수 없습니다. 설치한 폴더에서 아래 명령을 실행하면 서비스로 등록되고, 다음부터는 버튼으로 업데이트합니다.',
  windows: 'Windows에서는 버튼으로 업데이트하지 않습니다. 설치한 폴더의 PowerShell에서 아래 명령을 실행하세요. 먼저 백업하고 새 버전으로 다시 켭니다.',
});
/** What to run in the folder it was installed in, by the shell of the computer. */
const COMMANDS = {
  docker: { sh: './install-docker.sh', powershell: 'powershell -ExecutionPolicy Bypass -File .\\install-docker.ps1' },
  manual: { sh: 'git pull && ./install.sh', powershell: 'git pull\npowershell -ExecutionPolicy Bypass -File .\\install.ps1' },
};

/** The notes of a release as CHANGELOG.md writes them: items of a list, wrapped by hand, headings, `code` and **bold**. */
function Notes({ text }: { text: string }) {
  const blocks: { kind: 'item' | 'heading' | 'text'; text: string }[] = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const item = /^\s*[-*] (.*)$/.exec(line), heading = /^#+ (.*)$/.exec(line);
    if (item) blocks.push({ kind: 'item', text: item[1] });
    else if (heading) blocks.push({ kind: 'heading', text: heading[1] });
    else if (!line.trim()) blocks.push({ kind: 'text', text: '' });
    else if (blocks.length && blocks[blocks.length - 1].text) blocks[blocks.length - 1].text += ' ' + line.trim();
    else blocks.push({ kind: 'text', text: line.trim() });
  }
  const words = (s: string) => s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => (
    part.length > 1 && part.startsWith('`') && part.endsWith('`') ? <code key={i}>{part.slice(1, -1)}</code>
      : part.length > 4 && part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part));
  const shown = blocks.filter((b) => b.text);
  const items = shown.every((b) => b.kind === 'item');
  return <div className="update-notes">
    {items ? <ul>{shown.map((b, i) => <li key={i}>{words(b.text)}</li>)}</ul>
      : shown.map((b, i) => (b.kind === 'heading' ? <h4 key={i}>{words(b.text)}</h4> : b.kind === 'item' ? <p key={i} className="note-item">{words(b.text)}</p> : <p key={i}>{words(b.text)}</p>))}
  </div>;
}

/** A release: when it came out, where it is on GitHub, and what it changed, in the language of the page if it can. */
function ReleaseOf({ latest, heading }: { latest: NonNullable<UpdateStatus['latest']>; heading: string }) {
  // In English where the release has them in no other language, as before docs/changelog.
  const notes = latest.notesIn?.[getLanguage()] || latest.notes;
  return <>
    <h3 className="feature-group">{heading}</h3>
    {latest.publishedAt && <p className="muted">{tr("{0}에 나왔습니다.", { 0: formatTime(latest.publishedAt) })}{latest.url && <> <a href={latest.url} target="_blank" rel="noopener noreferrer">{tr("GitHub에서 보기")}</a></>}</p>}
    {notes && <Notes text={notes} />}
  </>;
}

/** Three dots that come one after another, after the step under way. */
const Dots = () => <span className="dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span>;

/** Minutes and seconds, as 2분 05초. */
const clock = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? tr("{0}초", { 0: seconds }) : tr("{0}분 {1}초", { 0: Math.floor(seconds / 60), 1: String(seconds % 60).padStart(2, '0') });
};

/**
 * An update from the press of the button to the end of the watch, as one bar and its steps: through the restart, when
 * the server does not answer for a while, and the start of the new version, which knows nothing of the button.
 */
function UpdateProgress({ data, asked, unreachable }: { data: UpdateStatus; asked: string | null; unreachable: boolean }) {
  const { applying, verifying, lastUpdate } = data;
  const wentBack = !!asked && !!lastUpdate && !lastUpdate.ok && lastUpdate.version === asked;
  const phase: Phase = applying ? applying.step
    : unreachable ? 'restart'
      : verifying || wentBack ? 'verify'
        : 'done';
  const failed = !!applying?.error || wentBack;
  // When it began, kept here, as the new version does not know when the button was pressed; or, for who opens this
  // while the new version is watched, when it was put in place.
  const [began] = useState(() => Date.now());
  const started = useRef<number | null>(null);
  if (applying?.startedAt && started.current === null) started.current = Date.parse(applying.startedAt);
  const since = started.current ?? (verifying && !asked ? Date.parse(verifying.since) : began);
  const [now, setNow] = useState(Date.now());
  const moving = !failed && phase !== 'done';
  useEffect(() => {
    if (!moving) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [moving]);
  const at = ORDER.indexOf(phase);
  const watched = verifying?.answeredAt ? Math.min(1, (now - Date.parse(verifying.answeredAt)) / (verifying.seconds * 1000)) : 0;
  const filled = phase === 'done' ? 100 : ORDER.slice(0, at).reduce((sum, p) => sum + WEIGHTS[p], 0) + (phase === 'verify' ? WEIGHTS.verify * watched : 0);
  const left = verifying?.answeredAt ? Math.max(0, verifying.seconds * 1000 - (now - Date.parse(verifying.answeredAt))) : null;
  return <div className="update-progress" data-state={failed ? 'failed' : phase === 'done' ? 'done' : 'moving'}>
    <div className="update-bar" role="progressbar" aria-label={tr("업데이트 진행")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(filled)}>
      <span style={{ width: `${filled}%` }} />
    </div>
    <ol className="update-steps" aria-label={tr("업데이트 단계")}>
      {ORDER.map((p, i) => {
        const state = i < at || phase === 'done' ? 'done' : i > at ? 'waiting' : failed ? 'failed' : 'now';
        return <li key={p} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>{PHASES[p]}{state === 'now' && <Dots />}</li>;
      })}
    </ol>
    {moving && <p role="status">
      {phase === 'restart' ? tr("서버를 다시 시작하고 있습니다. 잠시 접속이 끊겼다가 돌아옵니다.")
        : phase === 'verify' ? (left === null
          ? tr("새 버전이 켜지고 있습니다. 응답하면 {0} 동안 제대로 동작하는지 지켜봅니다.", { 0: clock((verifying?.seconds ?? 60) * 1000) })
          : tr("새 버전이 제대로 동작하는지 지켜보고 있습니다. {0} 남았습니다. 응답하지 않거나 멈추면 이전 버전으로 스스로 되돌립니다.", { 0: clock(left) }))
          : tr("업데이트하고 있습니다. 몇 분 걸릴 수 있고, 그동안 서버는 지금 버전으로 계속 돕니다.")}
      {' '}<span className="muted">{tr("{0} 지났습니다.", { 0: clock(now - since) })}</span>
    </p>}
  </div>;
}

/**
 * The notes of the version running, from the page as it was built: there at once, where GitHub has no release of it yet
 * or is not asked. GitHub's are shown where the build has none, as a server run from code between versions.
 */
function NotesOfCurrent({ current, latest }: { current: string; latest: UpdateStatus['latest'] }) {
  const language = getLanguage();
  const [built, setBuilt] = useState<{ notes: string; date: string | null } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    notesOfVersion(current, language).then((found) => alive && setBuilt(found), () => alive && setBuilt(null));
    return () => { alive = false; };
  }, [current, language]);
  const same = latest?.version === current ? latest : null;
  if (built === undefined) return null;
  if (!built) return same ? <ReleaseOf latest={same} heading={tr("{0} 릴리스 내역", { 0: current })} /> : null;
  return <>
    <h3 className="feature-group">{tr("{0} 릴리스 내역", { 0: current })}</h3>
    {built.date && <p className="muted">{tr("{0}에 나왔습니다.", { 0: formatDay(built.date) })}{same?.url && <> <a href={same.url} target="_blank" rel="noopener noreferrer">{tr("GitHub에서 보기")}</a></>}</p>}
    <Notes text={built.notes} />
  </>;
}

/** For 슈퍼관리자s: whether a new release of Mira Task is out, and putting it in place. */
export function UpdatePanel() {
  const { data, error } = useUpdate();
  const refresh = (status: unknown) => queryClient.setQueryData(['update'], status as UpdateStatus);
  const check = useAction(refresh);
  const apply = useAction(refresh);
  const forget = useAction(refresh);
  /** The version the button was pressed for, to tell when the server comes back with it. */
  const [asked, setAsked] = useState<string | null>(null);
  const isDoneNow = !!asked && data?.current === asked && !data?.verifying;
  /** That the page has looked whether it is to be loaded again, which the bar above then asks for. */
  const [reloadAsked, setReloadAsked] = useState(false);
  const isNewPage = useNewVersion();
  // A server just started, such as by an update, asks GitHub a minute later: who opens this meanwhile is not kept waiting.
  const unchecked = !!data?.checks && !data.checkedAt && !(data.applying && !data.applying.error);
  useEffect(() => { if (unchecked) check.mutate({ method: 'POST', path: '/update/check' }); }, [unchecked]); // eslint-disable-line react-hooks/exhaustive-deps
  // The page asks to be loaded again when the new version holds, by the same rule as this screen, at the same time.
  useEffect(() => {
    if (!isDoneNow) return;
    let alive = true;
    void checkVersion().then(() => alive && setReloadAsked(true));
    return () => { alive = false; };
  }, [isDoneNow]);
  if (error && !asked) return <p className="form-error" role="alert">{error.message}</p>;
  if (!data) return <p className="muted">{tr("설정을 불러오는 중입니다.")}</p>;
  const { latest, applying } = data;
  // Done once the new version has held up for its first minutes too.
  const isDone = !!asked && data.current === asked && !data.verifying;
  const last = data.lastUpdate;
  const running = !!applying && !applying.error;
  // From the press of the button, or an update seen under way, to its end.
  const following = !!asked || !!applying || !!data.verifying;
  return <>
    <h3>{tr("지금 버전")}</h3>
    <p>Mira Task {data.current}</p>
    {data.checks ? <>
      <p className="muted">{tr("GitHub에 새 릴리스가 있는지 하루 두 번 확인합니다.")}{data.checkedAt && <> {tr("마지막 확인: {0}", { 0: formatTime(data.checkedAt) })}</>}</p>
      <button className="button small" disabled={check.isPending || running} onClick={() => check.mutate({ method: 'POST', path: '/update/check' })}>{check.isPending ? tr("확인 중…") : tr("지금 확인")}</button>
      {data.failed && <p className="form-error" role="alert">{tr("GitHub에 새 버전을 묻지 못했습니다. 서버의 인터넷 연결을 확인하고 다시 확인해 주세요.")}</p>}
    </> : <p className="muted">{tr("업데이트 확인이 꺼져 있습니다(UPDATE_CHECK=off).")}</p>}

    {following && <UpdateProgress data={data} asked={asked} unreachable={!!error} />}
    {last && !last.ok && <div className="update-back" role="alert">
      <p>{tr("{0}(으)로 업데이트했지만 새 버전이 제대로 동작하지 않아 {1}(으)로 되돌렸습니다. ({2})", { 0: last.version, 1: last.from, 2: formatTime(last.at) })}</p>
      <p>{last.restoredData
        ? tr("새 버전이 바꾼 데이터베이스도 업데이트 직전 백업으로 되돌렸습니다. 되돌리기 전의 데이터베이스는 관리 → 백업에 따로 남아 있습니다.")
        : tr("데이터는 그대로입니다.")}</p>
      {last.error && <pre className="update-notes update-log">{last.error}</pre>}
      <button className="button small" disabled={forget.isPending} onClick={() => forget.mutate({ method: 'DELETE', path: '/update/result' })}>{tr("확인")}</button>
    </div>}
    {last?.ok && !asked && <p className="muted">{tr("마지막 업데이트: {0} → {1}, {2}. 새 버전의 확인을 마쳤습니다.", { 0: last.from, 1: last.version, 2: formatTime(last.at) })}</p>}

    {/* One button to load the page again: the bar at the top, which shows at the same time as this. */}
    {isDone && reloadAsked && <p className="backup-note" role="status">{isNewPage
      ? tr("{0}(으)로 업데이트를 마쳤습니다. 화면 위쪽의 새로고침을 누르면 새 버전의 화면을 씁니다.", { 0: data.current })
      : tr("{0}(으)로 업데이트를 마쳤습니다. 화면은 바뀌지 않아 새로고침하지 않아도 됩니다.", { 0: data.current })}</p>}

    {!isDone && !data.isNewer && <>
      {latest && !data.verifying && <p role="status" className="update-latest">{tr("최신 버전입니다.")}</p>}
      <NotesOfCurrent current={data.current} latest={latest} />
    </>}
    {latest && !isDone && data.isNewer && <>
      <ReleaseOf latest={latest} heading={tr("새 버전 {0}", { 0: latest.version })} />
      {applying?.error && <>
        <p className="form-error" role="alert">{tr("업데이트하지 못했습니다. 서버는 지금 버전으로 그대로 돕니다. 아래 내용을 확인한 뒤 다시 시도하세요.")}</p>
        <pre className="update-notes update-log">{applying.error}</pre>
      </>}
      {data.how === 'button' && !running && <>
        <p className="muted">{tr("먼저 백업하고, 새 버전의 코드를 받아 설치하고 빌드한 뒤 서버를 다시 시작합니다. 몇 분 걸리며, 다시 시작하는 동안 잠깐 접속이 끊깁니다.")}</p>
        <ConfirmButton className="button primary" confirmText={tr("업데이트 시작")} disabled={apply.isPending}
          onConfirm={() => { setAsked(latest.version); return apply.mutateAsync({ method: 'POST', path: '/update' }); }}>
          {tr("{0}(으)로 업데이트", { 0: latest.version })}
        </ConfirmButton>
      </>}
      {data.how === 'docker' && <>
        <p>{tr("Docker로 설치한 서버는 설치한 폴더에서 아래 명령으로 업데이트합니다. 저장소 폴더에서 빌드했다면 먼저 git pull을 합니다.")}</p>
        <pre className="update-command">{COMMANDS.docker[data.shell ?? 'sh']}</pre>
      </>}
      {data.how === 'manual' && <>
        <p>{data.reason ? BY_HAND[data.reason] : ''}</p>
        {data.reason !== 'remote' && <pre className="update-command">{COMMANDS.manual[data.shell ?? 'sh']}</pre>}
      </>}
    </>}
    {data.settings && <UpdateChoices data={data} onChange={refresh} />}
  </>;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * What the 슈퍼관리자 chooses: the notes of each new version as a notice for everyone, and updating by itself at night,
 * which only a server updated by the button can.
 */
function UpdateChoices({ data, onChange }: { data: UpdateStatus; onChange: (status: unknown) => void }) {
  const action = useAction(onChange);
  const s = data.settings;
  const set = (body: Partial<UpdateStatus['settings']>) => action.mutate({ method: 'PATCH', path: '/update/settings', body });
  const byButton = data.how === 'button';
  const hourSelect = (label: string, value: number, key: 'from' | 'to') => (
    <select aria-label={label} value={value} disabled={action.isPending} onChange={(e) => set({ [key]: Number(e.target.value) })}>
      {HOURS.map((h) => <option key={h} value={h}>{tr("{0}시", { 0: h })}</option>)}
    </select>
  );
  return <div className="update-choices">
    <h3>{tr("업데이트 내용 공지")}</h3>
    <div className="segments" role="group" aria-label={tr("업데이트 내용 공지")}>
      <button aria-pressed={s.releaseNotice} disabled={action.isPending} onClick={() => set({ releaseNotice: true })}>{tr("켜기")}</button>
      <button aria-pressed={!s.releaseNotice} disabled={action.isPending} onClick={() => set({ releaseNotice: false })}>{tr("끄기")}</button>
    </div>
    <p className="muted">{tr("새 버전이 확인을 마치고 자리를 잡으면 바뀐 내용을 '안내' 공지로 3일 동안 모두에게 보여 줍니다. 사람이 올린 공지가 세 개면 올리지 않습니다.")}</p>

    <h3>{tr("자동 업데이트")}</h3>
    <div className="segments" role="group" aria-label={tr("자동 업데이트")}>
      <button aria-pressed={s.autoUpdate} disabled={action.isPending || !byButton} onClick={() => set({ autoUpdate: true })}>{tr("켜기")}</button>
      <button aria-pressed={!s.autoUpdate} disabled={action.isPending || !byButton} onClick={() => set({ autoUpdate: false })}>{tr("끄기")}</button>
    </div>
    {byButton ? <>
      <p className="update-hours">{tr("업데이트할 시간")} {hourSelect(tr("시작 시각"), s.from, 'from')} ~ {hourSelect(tr("끝 시각"), s.to, 'to')}</p>
      <p className="muted">{tr("새 버전이 있으면 정한 시간에 스스로 업데이트합니다. 시각은 서버의 시계를 따릅니다. 15분 동안 아무도 무엇을 바꾸지 않았을 때만 하고, 그 시간 안에 그런 때가 없으면 다음 날로 미룹니다. 다시 시작하는 몇 초 동안만 접속이 끊기고, 새 버전이 제대로 동작하지 않으면 이전 버전으로 스스로 되돌립니다. 되돌려진 버전은 다시 시도하지 않습니다.")}</p>
    </> : <p className="muted">{tr("업데이트 버튼으로 업데이트하는 서버에서만 쓸 수 있습니다.")}</p>}
  </div>;
}
