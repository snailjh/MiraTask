import { getLanguage, t as tr, messages } from './i18n.ts';
import { useEffect, useState } from 'react';
import type { UpdateStatus, UpdateStep } from '../../shared/types.ts';
import { queryClient, useAction, useUpdate } from './api.ts';
import { formatTime } from './format.ts';
import { ConfirmButton } from './ui.tsx';

const STEPS = messages({ backup: '백업', download: '새 버전 받기', build: '설치와 빌드', restart: '다시 시작' }) as Record<UpdateStep, string>;
const ORDER: UpdateStep[] = ['backup', 'download', 'build', 'restart'];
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

/** For 슈퍼관리자s: whether a new release of Mira Task is out, and putting it in place. */
export function UpdatePanel() {
  const { data, error } = useUpdate();
  const refresh = (status: unknown) => queryClient.setQueryData(['update'], status as UpdateStatus);
  const check = useAction(refresh);
  const apply = useAction(refresh);
  const forget = useAction(refresh);
  /** The version the button was pressed for, to tell when the server comes back with it. */
  const [asked, setAsked] = useState<string | null>(null);
  // A server just started, such as by an update, asks GitHub a minute later: who opens this meanwhile is not kept waiting.
  const unchecked = !!data?.checks && !data.checkedAt && !(data.applying && !data.applying.error);
  useEffect(() => { if (unchecked) check.mutate({ method: 'POST', path: '/update/check' }); }, [unchecked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !asked) return <p className="form-error" role="alert">{error.message}</p>;
  if (!data) return <p className="muted">{tr("설정을 불러오는 중입니다.")}</p>;
  const { latest, applying } = data;
  // Done once the new version has held up for its first minutes too.
  const isDone = !!asked && data.current === asked && !data.verifying;
  const last = data.lastUpdate;
  const running = !!applying && !applying.error;
  return <>
    <h3>{tr("지금 버전")}</h3>
    <p>Mira Task {data.current}</p>
    {data.checks ? <>
      <p className="muted">{tr("GitHub에 새 릴리스가 있는지 하루 두 번 확인합니다.")}{data.checkedAt && <> {tr("마지막 확인: {0}", { 0: formatTime(data.checkedAt) })}</>}</p>
      <button className="button small" disabled={check.isPending || running} onClick={() => check.mutate({ method: 'POST', path: '/update/check' })}>{check.isPending ? tr("확인 중…") : tr("지금 확인")}</button>
      {data.failed && <p className="form-error" role="alert">{tr("GitHub에 새 버전을 묻지 못했습니다. 서버의 인터넷 연결을 확인하고 다시 확인해 주세요.")}</p>}
    </> : <p className="muted">{tr("업데이트 확인이 꺼져 있습니다(UPDATE_CHECK=off).")}</p>}

    {data.verifying && <p className="backup-note" role="status">{tr("새 버전이 제대로 동작하는지 확인하고 있습니다. 1분쯤 지켜보고, 응답하지 않거나 멈추면 이전 버전으로 스스로 되돌립니다.")}</p>}
    {last && !last.ok && <div className="update-back" role="alert">
      <p>{tr("{0}(으)로 업데이트했지만 새 버전이 제대로 동작하지 않아 {1}(으)로 되돌렸습니다. ({2})", { 0: last.version, 1: last.from, 2: formatTime(last.at) })}</p>
      <p>{last.restoredData
        ? tr("새 버전이 바꾼 데이터베이스도 업데이트 직전 백업으로 되돌렸습니다. 되돌리기 전의 데이터베이스는 관리 → 백업에 따로 남아 있습니다.")
        : tr("데이터는 그대로입니다.")}</p>
      {last.error && <pre className="update-notes update-log">{last.error}</pre>}
      <button className="button small" disabled={forget.isPending} onClick={() => forget.mutate({ method: 'DELETE', path: '/update/result' })}>{tr("확인")}</button>
    </div>}
    {last?.ok && !asked && <p className="muted">{tr("마지막 업데이트: {0} → {1}, {2}. 새 버전의 확인을 마쳤습니다.", { 0: last.from, 1: last.version, 2: formatTime(last.at) })}</p>}

    {isDone && <div className="backup-note" role="status">
      <p>{tr("{0}(으)로 업데이트했습니다. 새로고침하면 새 버전의 화면을 씁니다.", { 0: data.current })}</p>
      <button className="button small primary" onClick={() => location.reload()}>{tr("새로고침")}</button>
    </div>}

    {latest && !isDone && (data.isNewer ? <>
      <ReleaseOf latest={latest} heading={tr("새 버전 {0}", { 0: latest.version })} />
      {applying && <ol className="update-steps" aria-label={tr("업데이트 단계")}>
        {ORDER.map((s) => {
          const at = ORDER.indexOf(applying.step), i = ORDER.indexOf(s);
          const state = i < at ? 'done' : i > at ? 'waiting' : applying.error ? 'failed' : 'now';
          return <li key={s} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>{STEPS[s]}</li>;
        })}
      </ol>}
      {running && <p role="status">{applying.step === 'restart'
        ? tr("서버를 다시 시작하고 있습니다. 잠시 접속이 끊겼다가 돌아옵니다.")
        : tr("업데이트하고 있습니다. 몇 분 걸릴 수 있고, 그동안 서버는 지금 버전으로 계속 돕니다.")}</p>}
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
    </> : <>
      <p role="status" className="update-latest">{tr("최신 버전입니다.")}</p>
      <ReleaseOf latest={latest} heading={tr("{0} 릴리스 내역", { 0: latest.version })} />
    </>)}
  </>;
}
