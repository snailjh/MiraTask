import { t as tr } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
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
      <li>{tr("관리 → 백업과 이사의 다른 디스크 폴더는 기존 서버의 경로입니다. 새 서버에서 다시 정하세요.")}</li>
      <li>{tr("주소(도메인)가 바뀌었다면 OIDC의 돌아올 주소, 캘린더 구독 주소, API를 쓰는 프로그램과 웹훅을 받는 곳도 새 주소로 바꾸세요.")}</li>
    </ul>
  );
}

type Made = Moved & { token: string; name: string; size: number; at: string };

/** For the 슈퍼관리자: all of this server in one file, locked with a passphrase, for a new one to take in. */
export function MoveOut() {
  const [made, setMade] = useState<Made | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const { password, passphrase, again } = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (passphrase !== again) return setError(tr("두 파일 암호가 서로 다릅니다."));
    setBusy(true);
    setError('');
    try {
      setMade(await api<Made>('POST', '/move/out', { password, passphrase }));
      form.reset();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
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
          <button className="button small" disabled={busy}>{busy ? tr("만드는 중") : tr("이사용 파일 만들기")}</button>
        </form>
      )}
    </>
  );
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
