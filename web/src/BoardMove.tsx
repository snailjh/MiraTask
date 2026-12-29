import { serverText, t as tr } from './i18n.ts';
import { ArrowRightLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Board, BoardMovePlan, BoardMoveResult } from '../../shared/types.ts';
import { api, queryClient, useMe, useUsers } from './api.ts';
import { formatSize, formatTime } from './format.ts';
import { navigate } from './router.ts';
import { Dialog } from './ui.tsx';

type Made = { token: string; name: string; size: number; cards: number; files: number; linksLeft: number; missing: number };

/**
 * For an owner of a board who is an admin: the board in one file, locked with a passphrase, for another Mira Task to
 * take in. The board stays here as it is.
 */
export function BoardMoveDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const [made, setMade] = useState<Made | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isDocs = board.kind === 'docs';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const { passphrase, again } = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (passphrase !== again) return setError(tr("두 파일 암호가 서로 다릅니다."));
    setBusy(true);
    setError('');
    try {
      setMade(await api<Made>('POST', `/boards/${board.id}/move-out`, { passphrase }));
      form.reset();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog label={tr("{0} 다른 서버로 옮기기", { 0: board.name })} className="team-dialog board-move-dialog" onClose={onClose}>
      <h2><ArrowRightLeft size={18} aria-hidden="true" />{tr("{0} 다른 서버로 옮기기", { 0: board.name })}</h2>
      <p className="muted">
        {isDocs
          ? tr("이 보드의 페이지와 페이지 트리, 댓글, 버전 기록, 그림과 첨부파일, 보드 지침서를 파일 하나에 담아 암호로 잠급니다.")
          : tr("이 보드의 컬럼, 라벨, 카드와 하위 작업, 댓글, 버전 기록, 첨부파일, 보드 지침서, 주간업무를 파일 하나에 담아 암호로 잠급니다.")}
        {' '}{tr("다른 Mira Task의 관리 → 가져오기에서 이 파일을 올리면 새 보드가 되고, 전에 옮겨 간 보드가 있으면 그 보드의 내용을 바꿀 수 있습니다. 이 보드는 그대로 남습니다.")}
      </p>
      {made ? (
        <div className="move-made" role="status">
          <p>
            <strong>{tr("보드 파일을 만들었습니다.")}</strong>{' '}
            {isDocs ? tr("페이지 {0}개, 첨부파일과 그림 {1}개", { 0: made.cards, 1: made.files }) : tr("카드 {0}개, 첨부파일과 그림 {1}개", { 0: made.cards, 1: made.files })}
          </p>
          {made.linksLeft > 0 && <p className="muted">{tr("다른 보드의 카드와 이어진 선후 관계 {0}개는 옮기지 않습니다.", { 0: made.linksLeft })}</p>}
          {made.missing > 0 && <p className="muted">{tr("서버 디스크에서 찾을 수 없는 첨부파일 {0}개는 뺐습니다.", { 0: made.missing })}</p>}
          <div className="move-actions">
            <a className="button small primary" href={`/api/board-move/out/${made.token}`} download={made.name}>{tr("내려받기")} · {formatSize(made.size)}</a>
            <button className="button small" onClick={() => setMade(null)}>{tr("다시 만들기")}</button>
          </div>
          <p className="muted">{tr("1시간 동안 내려받을 수 있습니다.")}</p>
        </div>
      ) : (
        <form className="move-form" onSubmit={submit}>
          <label>{tr("파일 암호 ")}<input name="passphrase" type="password" required minLength={8} maxLength={200} autoComplete="new-password" data-autofocus />
            <small>{tr("8자 이상. 가져가는 서버에서 이 암호를 넣습니다. 잊으면 아무도 파일을 열 수 없습니다.")}</small>
          </label>
          <label>{tr("파일 암호 확인 ")}<input name="again" type="password" required minLength={8} maxLength={200} autoComplete="new-password" />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button small" disabled={busy}>{busy ? tr("만드는 중") : tr("보드 파일 만들기")}</button>
        </form>
      )}
    </Dialog>
  );
}

/** For admins, under 관리 → 가져오기: a board of another Mira Task, as a new board or in place of the one it became before. */
export function BoardMoveIn({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<BoardMovePlan | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState('');
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sent !== null) return;
    const form = new FormData(e.currentTarget);
    const file = form.get('file') as File | null;
    if (!file?.size) return setError(tr("보드 파일을 골라 주세요."));
    setError('');
    setSent(0);
    // Not fetch: only this tells how much of a large file has gone.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/board-move/in');
    xhr.setRequestHeader('x-mira', '1');
    xhr.setRequestHeader('x-mira-passphrase', encodeURIComponent(String(form.get('passphrase') ?? '')));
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
      if (xhr.status >= 200 && xhr.status < 300) setPlan(data as BoardMovePlan);
      else if (xhr.status === 413) setError(tr("파일이 커서 서버 앞의 프록시가 받지 않았습니다. 첨부파일이 적은 보드로 나누거나, 프록시의 업로드 한도를 늘려 주세요."));
      else setError(serverText(data, '요청을 처리하지 못했습니다.'));
    };
    xhr.onerror = () => {
      setSent(null);
      setError(tr("서버에 연결할 수 없습니다. 네트워크를 확인해 주세요."));
    };
    xhr.send(file);
  };
  if (plan) return <BoardMovePreview plan={plan} onAgain={() => setPlan(null)} onClose={onClose} />;
  return (
    <>
      <h3 className="import-source"><ArrowRightLeft size={16} aria-hidden="true" />{tr("다른 Mira Task의 보드")}</h3>
      <p className="muted">{tr("다른 Mira Task의 보드 메뉴 → 다른 서버로 옮기기에서 만든 보드 파일을 올립니다. 무엇이 들어 있는지와 사람을 누구로 맞출지 먼저 보여 주고, 가져오기를 누르기 전에는 아무것도 바뀌지 않습니다.")}</p>
      <form className="move-form" onSubmit={submit}>
        <label>{tr("보드 파일 ")}<input name="file" type="file" accept=".mira" required disabled={sent !== null} /></label>
        <label>{tr("파일 암호 ")}<input name="passphrase" type="password" required autoComplete="off" disabled={sent !== null} /></label>
        {sent !== null && (
          <>
            <progress className="move-progress" value={sent} max={1} aria-label={tr("올린 만큼")} />
            <small role="status">{sent < 1 ? tr("올리는 중… {0}%", { 0: Math.floor(sent * 100) }) : tr("파일을 풀어 하나씩 확인하는 중…")}</small>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button small" disabled={sent !== null}>{tr("파일 열어 보기")}</button>
      </form>
    </>
  );
}

function BoardMovePreview({ plan, onAgain, onClose }: { plan: BoardMovePlan; onAgain: () => void; onClose: () => void }) {
  const me = useMe().data?.user;
  const users = (useUsers().data ?? []).filter((u) => u.active);
  const [chosen, setChosen] = useState<Record<number, number>>({});
  const [isReplace, setReplace] = useState(!!plan.existing?.canReplace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<BoardMoveResult | null>(null);
  const isDocs = plan.kind === 'docs';
  const giveTo = (p: BoardMovePlan['people'][number]) => chosen[p.id] ?? p.match ?? me?.id ?? 0;
  const cancel = () => {
    void api('DELETE', `/board-move/in/${plan.token}`).catch(() => {});
    onAgain();
  };
  const put = async () => {
    setBusy(true);
    setError('');
    try {
      const people = Object.fromEntries(plan.people.map((p) => [p.id, giveTo(p)]));
      setResult(await api<BoardMoveResult>('POST', `/board-move/in/${plan.token}`, { people, replace: isReplace }));
      void queryClient.invalidateQueries({ queryKey: ['boards'] });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (result)
    return (
      <div className="import-done" role="status">
        <p>
          {result.isReplaced ? tr("{0} 보드의 내용을 바꿨습니다.", { 0: plan.name }) : tr("{0} 보드를 가져왔습니다.", { 0: plan.name })}{' '}
          {isDocs ? tr("페이지 {0}개", { 0: result.cards }) : tr("카드 {0}개", { 0: result.cards })}
        </p>
        <div className="form-actions">
          <button className="button" onClick={onAgain}>{tr("다른 파일 올리기")}</button>
          <button className="button primary" onClick={() => { onClose(); navigate(`/b/${result.boardId}`); }}>{tr("보드로 가기")}</button>
        </div>
      </div>
    );
  return (
    <div className="import-preview">
      <h3 className="import-source"><ArrowRightLeft size={16} aria-hidden="true" />{tr("다른 Mira Task의 보드")}</h3>
      <dl className="import-facts">
        <dt>{isDocs ? tr("문서 보드") : tr("보드")}</dt>
        <dd>{plan.name}</dd>
        <dt>{isDocs ? tr("페이지") : tr("카드")}</dt>
        <dd>
          {tr("{0}개", { 0: plan.cards })}
          {plan.comments > 0 && ` · ${tr("댓글 {0}개", { 0: plan.comments })}`}
          {plan.files > 0 && ` · ${tr("첨부파일과 그림 {0}개({1})", { 0: plan.files, 1: formatSize(plan.bytes) })}`}
        </dd>
        <dt>{tr("만든 때")}</dt>
        <dd>{formatTime(plan.at)} · Mira Task {plan.version}</dd>
      </dl>
      {plan.linksLeft > 0 && <p className="muted">{tr("다른 보드의 카드와 이어진 선후 관계 {0}개는 들어 있지 않습니다.", { 0: plan.linksLeft })}</p>}
      {plan.existing ? (
        plan.existing.canReplace ? (
          <fieldset className="board-move-choice">
            <label className="check"><input type="radio" name="replace" checked={isReplace} onChange={() => setReplace(true)} disabled={busy} />
              {tr("이 서버의 {0} 보드 내용을 이 파일의 것으로 바꾸기", { 0: plan.existing.name })}
            </label>
            <small className="muted">{tr("전에 이 보드를 옮겨 와 만든 보드입니다. 그 보드의 카드와 페이지가 파일의 것으로 바뀌고, 공개 여부와 멤버, 그룹은 그대로 둡니다.")}</small>
            <label className="check"><input type="radio" name="replace" checked={!isReplace} onChange={() => setReplace(false)} disabled={busy} />{tr("새 보드로 가져오기")}</label>
          </fieldset>
        ) : (
          <p className="muted">{tr("전에 이 보드를 옮겨 와 만든 {0} 보드가 있지만, 그 보드의 오너가 아니어서 새 보드로 가져옵니다.", { 0: plan.existing.name })}</p>
        )
      ) : null}
      {plan.people.length > 0 && (
        <>
          <h4>{tr("사람")}</h4>
          <p className="muted">{tr("작성자, 담당자, 댓글 쓴 사람을 이 서버의 같은 이메일 계정으로 맞췄습니다. 이 서버에 없는 사람은 나로 정해 두었으니, 다른 사람으로 하려면 고르세요.")}</p>
          <table className="import-people">
            <tbody>
              {plan.people.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}{p.email && <span className="muted"> · {p.email}</span>}</td>
                  <td className="muted">{p.match !== null ? tr("같은 사람") : tr("이 서버에 없음")}</td>
                  <td>
                    <select aria-label={tr("{0}을 이 서버의 누구로", { 0: p.name })} value={giveTo(p)} disabled={busy} onChange={(e) => setChosen({ ...chosen, [p.id]: Number(e.target.value) })}>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.isAgent ? u.name : `${u.name} · ${u.email}`}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="button" onClick={cancel} disabled={busy}>{tr("취소")}</button>
        <button className={isReplace ? 'button danger' : 'button primary'} onClick={() => void put()} disabled={busy}>
          {busy ? tr("가져오는 중") : isReplace ? tr("내용 바꾸기") : tr("가져오기")}
        </button>
      </div>
    </div>
  );
}
