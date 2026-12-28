import { serverText, t as tr } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { MoveNotice } from '../../shared/types.ts';
import { api, queryClient } from './api.ts';
import { formatSize, formatTime } from './format.ts';

/** What a file of the old server holds, as the server says it. */
export type Moved = Pick<MoveNotice, 'users' | 'boards' | 'cards' | 'files' | 'bytes'>;

export const movedText = (m: Moved) =>
  tr("계정 {0}개, 보드 {1}개, 카드 {2}개, 첨부파일과 사진 {3}개({4})", { 0: m.users, 1: m.boards, 2: m.cards, 3: m.files, 4: formatSize(m.bytes) });

/** What the file does not hold, as each server has its own: to be looked over on the new one. */
export function MoveChecklist() {
  return (
    <ul className="move-checklist">
      <li>{tr("서버의 .env에 있는 메일(SMTP), 회사 계정 로그인(OIDC), AI 서버 토큰은 파일에 들어 있지 않습니다. 기존 서버의 .env에서 옮겨 적은 뒤 서버를 다시 시작하세요.")}</li>
      <li>{tr("관리 → AI 설정에서 AI 서버 주소가 새 서버에서도 닿는지 확인하세요.")}</li>
      <li>{tr("관리 → 백업의 다른 디스크 폴더는 기존 서버의 경로입니다. 새 서버에서 다시 정하세요.")}</li>
      <li>{tr("주소(도메인)가 바뀌었다면 OIDC의 돌아올 주소, 캘린더 구독 주소, API를 쓰는 프로그램과 웹훅을 받는 곳도 새 주소로 바꾸세요.")}</li>
    </ul>
  );
}

type Made = Moved & { token: string; name: string; size: number; at: string };
/** As the server keeps the one being made, for who asked. */
type MoveOutState = { making: boolean; made: Made | null; failed: string | null };

/** For the 슈퍼관리자: all of this server in one file, locked with a passphrase, for a new one to take in. */
export function MoveOut() {
  const [made, setMade] = useState<Made | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Taken from what the server says: made in the background, as a large one takes longer than a proxy waits. */
  const take = (state: MoveOutState) => {
    setBusy(state.making);
    if (state.made) setMade(state.made);
    if (state.failed) setError(serverText({ error: state.failed }, ''));
  };
  // One being made when the window was closed, or made since, is picked up again.
  useEffect(() => {
    api<MoveOutState>('GET', '/move/out').then(take, () => {});
  }, []);
  useEffect(() => {
    if (!busy) return;
    let isOver = false;
    const look = () =>
      api<MoveOutState>('GET', '/move/out').then(
        (state) => !isOver && (state.making ? setTimeout(look, 1500) : take(state)),
        // Down for a moment, or the proxy did not wait: asked again.
        () => !isOver && setTimeout(look, 3000),
      );
    const first = setTimeout(look, 1000);
    return () => {
      isOver = true;
      clearTimeout(first);
    };
  }, [busy]);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const { password, passphrase, again } = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (passphrase !== again) return setError(tr("두 파일 암호가 서로 다릅니다."));
    setBusy(true);
    setError('');
    try {
      take(await api<MoveOutState>('POST', '/move/out', { password, passphrase }));
      form.reset();
    } catch (err) {
      setBusy(false);
      setError((err as Error).message);
    }
  };
  return (
    <>
      <p className="muted">{tr("보드, 카드, 문서, 첨부파일, 모든 기록과 계정을 파일 하나에 담아 암호로 잠급니다. 새 서버의 첫 화면에서 '기존 서버에서 가져오기'로 이 파일을 올리면 그대로 옮겨지고, 모두 지금 계정으로 로그인합니다. 만드는 동안에도 서버는 그대로 쓸 수 있습니다.")}</p>
      {made ? (
        <div className="move-made" role="status">
          <p>
            <strong>{tr("이사용 파일을 만들었습니다.")}</strong> {movedText(made)}
          </p>
          <div className="move-actions">
            <a className="button small primary" href={`/api/move/out/${made.token}`} download={made.name}>{tr("내려받기")} · {formatSize(made.size)}</a>
            <button className="button small" onClick={() => setMade(null)}>{tr("다시 만들기")}</button>
          </div>
          <p className="muted">{tr("1시간 동안 내려받을 수 있습니다. 파일에는 계정의 비밀번호 정보까지 들어 있으니, 옮긴 뒤에는 지워 주세요.")}</p>
        </div>
      ) : (
        <form className="move-form" onSubmit={submit}>
          <label>{tr("내 비밀번호 ")}<input name="password" type="password" required autoComplete="current-password" />
          </label>
          <label>{tr("파일 암호 ")}<input name="passphrase" type="password" required minLength={8} maxLength={200} autoComplete="new-password" />
            <small>{tr("8자 이상. 새 서버에서 가져올 때 이 암호를 넣습니다. 잊으면 아무도 파일을 열 수 없습니다.")}</small>
          </label>
          <label>{tr("파일 암호 확인 ")}<input name="again" type="password" required minLength={8} maxLength={200} autoComplete="new-password" />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {busy && <small role="status">{tr("만드는 중입니다. 자료가 많으면 몇 분 걸리고, 창을 닫았다 열어도 이어서 기다립니다.")}</small>}
          <button className="button small" disabled={busy}>{busy ? tr("만드는 중") : tr("이사용 파일 만들기")}</button>
        </form>
      )}
    </>
  );
}

/**
 * For the 슈퍼관리자 of a server in use: all of another one in place of this one's, which is backed up first. The server
 * checks the file, then starts again to put it in place; everyone then logs in with the accounts of the file.
 */
export function MoveIn() {
  const [error, setError] = useState('');
  const [sent, setSent] = useState<number | null>(null);
  const [moved, setMoved] = useState<(Moved & { restarts: boolean }) | null>(null);
  const [isSure, setSure] = useState(false);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sent !== null) return;
    const form = new FormData(e.currentTarget);
    const file = form.get('file') as File | null;
    if (!file?.size) return setError(tr("이사용 파일을 골라 주세요."));
    setError('');
    setSent(0);
    // Not fetch: only this tells how much of a large file has gone.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/move/in/replace');
    xhr.setRequestHeader('x-mira', '1');
    xhr.setRequestHeader('x-mira-passphrase', encodeURIComponent(String(form.get('passphrase') ?? '')));
    xhr.setRequestHeader('x-mira-password', encodeURIComponent(String(form.get('password') ?? '')));
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (p) => p.lengthComputable && setSent(p.loaded / p.total);
    xhr.onload = () => {
      const data = (() => {
        try {
          return JSON.parse(xhr.responseText);
        } catch {
          return {};
        }
      })();
      setSent(null);
      if (xhr.status >= 200 && xhr.status < 300) setMoved(data);
      // A proxy in front, such as Cloudflare, takes no such large a request.
      else if (xhr.status === 413) setError(tr("파일이 커서 서버 앞의 프록시가 받지 않았습니다. 서버 컴퓨터에서 npm run move-in 명령으로 가져와 주세요."));
      else setError(serverText(data, '요청을 처리하지 못했습니다.'));
    };
    xhr.onerror = () => {
      setSent(null);
      setError(tr("서버에 연결할 수 없습니다. 네트워크를 확인해 주세요."));
    };
    xhr.send(file);
  };
  if (moved) return <MovedInHere moved={moved} />;
  return (
    <form className="move-form" onSubmit={submit}>
      <p className="muted">{tr("다른 서버의 관리 → 이사에서 만든 이사용 파일로 이 서버의 자료를 모두 바꿉니다. 지금 자료는 먼저 백업해 두고, 서버가 다시 시작하면 모두 그 파일의 계정으로 로그인합니다.")}</p>
      <label>{tr("이사용 파일 ")}<input name="file" type="file" accept=".mira" required disabled={sent !== null} />
      </label>
      <label>{tr("파일 암호 ")}<input name="passphrase" type="password" required autoComplete="off" disabled={sent !== null} />
      </label>
      <label>{tr("내 비밀번호 ")}<input name="password" type="password" required autoComplete="current-password" disabled={sent !== null} />
      </label>
      <label className="check"><input type="checkbox" checked={isSure} onChange={(e) => setSure(e.target.checked)} disabled={sent !== null} />{tr("이 서버의 보드, 카드, 계정과 모든 기록이 파일의 것으로 바뀝니다")}</label>
      {sent !== null && (
        <>
          <progress className="move-progress" value={sent} max={1} aria-label={tr("올린 만큼")} />
          <small role="status">{sent < 1 ? tr("올리는 중… {0}%", { 0: Math.floor(sent * 100) }) : tr("파일을 풀어 하나씩 확인하는 중…")}</small>
        </>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button small danger" disabled={sent !== null || !isSure}>{tr("가져와서 바꾸기")}</button>
    </form>
  );
}

/** What came over, while the server starts again; then to the login of the accounts that came. */
function MovedInHere({ moved }: { moved: Moved & { restarts: boolean } }) {
  const isLate = useRestart(moved.restarts);
  return (
    <div className="move-made" role="status">
      <p><strong>{tr("이사용 파일을 확인했습니다.")}</strong> {movedText(moved)}</p>
      <p>{isLate ? tr("서버가 다시 켜지지 않으면 서버를 직접 다시 시작해 주세요. 켜지면 가져온 자료로 바뀝니다.") : tr("서버를 다시 시작해 자료를 바꾸는 중입니다. 끝나면 로그인 화면으로 갑니다.")}</p>
    </div>
  );
}

/** Waits for the server to start again, then loads the page anew. Whether it is late, or does not start by itself. */
export function useRestart(restarts: boolean) {
  const [isLate, setLate] = useState(!restarts);
  useEffect(() => {
    const started = Date.now();
    let isOver = false;
    const look = async () => {
      // Down while it starts again; then this login is not among those of the file.
      const me = await fetch('/api/me').then((r) => (r.ok ? r.json() : null), () => null);
      if (isOver) return;
      if (me && Date.now() - started > 2000) return location.reload();
      if (Date.now() - started > 60_000) setLate(true);
      setTimeout(look, 2000);
    };
    setTimeout(look, 2500);
    return () => {
      isOver = true;
    };
  }, []);
  return isLate;
}

/** That this server came from another, with what to look over, till the 슈퍼관리자 says they have. */
export function MovedIn() {
  const { data } = useQuery({ queryKey: ['move'], queryFn: () => api<{ movedIn: MoveNotice | null }>('GET', '/move') });
  const [busy, setBusy] = useState(false);
  const m = data?.movedIn;
  if (!m) return null;
  const dismiss = async () => {
    setBusy(true);
    await api('DELETE', '/move').finally(() => setBusy(false));
    await queryClient.invalidateQueries({ queryKey: ['move'] });
  };
  return (
    <div className="backup-note move-notice" role="status">
      <p>
        <strong>{tr("{0}에 다른 서버에서 옮겨 왔습니다.", { 0: formatTime(m.movedAt) })}</strong> {movedText(m)}
      </p>
      <p>{tr("새 서버에서 확인할 것:")}</p>
      <MoveChecklist />
      <button className="button small" disabled={busy} onClick={dismiss}>{tr("모두 확인했습니다")}</button>
    </div>
  );
}
