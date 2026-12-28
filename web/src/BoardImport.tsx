import { t as tr } from './i18n.ts';
import { FileSpreadsheet, SquareKanban } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { User } from '../../shared/types.ts';
import { api, queryClient, useUsers } from './api.ts';
import { type BoardPlan, decodeText, hashOf, ImportError, parseCsv, readCsv, readTrello } from './boardImport.ts';
import { batches, type JiraPerson, type Stage } from './jiraConvert.ts';
import { navigate } from './router.ts';

const STAGES = (): [Stage, string][] => [['todo', tr("할 일")], ['doing', tr("진행 중")], ['done', tr("완료")]];

/** Who here a card given to `p` there goes to: the same email, or else the one person of the same name. */
function matchOf(p: JiraPerson, users: User[]) {
  const byEmail = p.email && users.find((u) => u.email.toLowerCase() === p.email);
  if (byEmail) return byEmail.id;
  const byName = users.filter((u) => u.name.trim().toLowerCase() === p.name.trim().toLowerCase());
  return byName.length === 1 ? byName[0].id : null;
}

/**
 * Taking in a board of Trello, from the JSON it exports, or the rows of a CSV file, into a new board. Nothing changes
 * until the user has seen what is in it, and said which column each list or status goes to.
 */
export function BoardImport({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<BoardPlan | null>(null);
  const [error, setError] = useState('');
  const trello = useRef<HTMLInputElement>(null);
  const csv = useRef<HTMLInputElement>(null);
  const take = async (file: File, kind: 'trello' | 'csv') => {
    setError('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setPlan(kind === 'trello' ? readTrello(decodeText(bytes)) : readCsv(parseCsv(decodeText(bytes)), await hashOf(bytes), file.name));
    } catch (e) {
      setError(e instanceof ImportError ? e.message : tr("파일을 읽지 못했습니다. {0}", { 0: (e as Error).message }));
    }
  };
  const picker = (ref: React.RefObject<HTMLInputElement | null>, kind: 'trello' | 'csv', accept: string, label: string) => (
    <input ref={ref} type="file" accept={accept} hidden aria-label={label}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void take(file, kind);
      }}
    />
  );
  if (plan) return <Preview plan={plan} onAgain={() => setPlan(null)} onClose={onClose} />;
  return (
    <>
      <h3 className="import-source"><SquareKanban size={16} aria-hidden="true" />{tr("Trello에서 받기")}</h3>
      <p className="muted">{tr("Trello 보드 메뉴의 인쇄, 내보내기 및 공유 → JSON으로 내보내기로 받은 파일을 고릅니다. 목록, 카드, 설명, 체크리스트, 라벨, 마감일, 댓글을 가져오고, 첨부는 링크로 남깁니다.")}</p>
      <div className="import-pick">
        <button className="button" onClick={() => trello.current?.click()}>{tr("Trello JSON 고르기")}</button>
        {picker(trello, 'trello', '.json,application/json', tr("Trello JSON 파일"))}
      </div>
      <h3 className="import-source"><FileSpreadsheet size={16} aria-hidden="true" />{tr("CSV에서 받기")}</h3>
      <p className="muted">{tr("첫 줄에 칸 이름이 있는 CSV 파일을 고릅니다. 제목, 설명, 상태, 우선순위, 담당자, 시작일, 마감일, 라벨, 번호, 상위 번호 칸을 한국어나 영어 이름으로 알아봅니다. Excel이 저장한 한글 CSV도 읽고, 이 서버에서 내보낸 CSV도 그대로 다시 가져옵니다.")}</p>
      <div className="import-pick">
        <button className="button" onClick={() => csv.current?.click()}>{tr("CSV 파일 고르기")}</button>
        {picker(csv, 'csv', '.csv,.tsv,.txt,text/csv', tr("CSV 파일"))}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

type Started = { id: number; boardId: number; isResumed: boolean; issues: string[] };

function Preview({ plan, onAgain, onClose }: { plan: BoardPlan; onAgain: () => void; onClose: () => void }) {
  const people = useUsers();
  const users = (people.data ?? []).filter((u) => u.active && !u.isAgent);
  const before = useQuery({
    queryKey: ['import', plan.source, plan.project],
    queryFn: () => api<{ boardId: number; boardName: string; issues: number } | null>('GET', `/imports/jira?source=${plan.source}&project=${encodeURIComponent(plan.project)}`),
  });
  const [name, setName] = useState(plan.name);
  const [stages, setStages] = useState<Record<string, Stage>>(Object.fromEntries(plan.groups.map((g) => [g.key, g.stage])));
  const [chosen, setChosen] = useState<Record<string, number | null>>({});
  const [step, setStep] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ boardId: number; cards: number } | null>(null);
  const giveTo = (p: JiraPerson) => (p.id in chosen ? chosen[p.id] : matchOf(p, users));
  const comments = plan.cards.reduce((n, c) => n + c.comments.length, 0);
  const from = plan.source === 'trello' ? 'Trello' : 'CSV';

  const run = async () => {
    setError('');
    const emails = new Map(plan.people.map((p) => [p.id, users.find((u) => u.id === giveTo(p))?.email ?? null]));
    try {
      setStep({ done: 0, total: plan.cards.length });
      const s = await api<Started>('POST', '/imports/jira', { source: plan.source, project: plan.project, name: name.trim() || from });
      const isIn = new Set(s.issues);
      const left = plan.cards.filter((c) => !isIn.has(c.key)).map(({ person, group, ...c }) => ({ ...c, stage: stages[group] ?? 'todo', assignee: person ? emails.get(person) ?? null : null }));
      let done = plan.cards.length - left.length;
      for (const part of batches(left)) {
        setStep({ done, total: plan.cards.length });
        await api('POST', `/imports/${s.id}/issues`, { issues: part });
        done += part.length;
      }
      for (let i = 0; i < plan.parents.length; i += 5_000) await api('POST', `/imports/${s.id}/parents`, { pairs: plan.parents.slice(i, i + 5_000) });
      const end = await api<{ issues: number }>('POST', `/imports/${s.id}/finish`);
      void queryClient.invalidateQueries({ queryKey: ['import', plan.source, plan.project] });
      setResult({ boardId: s.boardId, cards: end.issues });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStep(null);
    }
  };

  if (result)
    return (
      <div className="import-done" role="status">
        <p>{tr("{0}에서 카드 {1}개를 가져왔습니다.", { 0: from, 1: result.cards })}</p>
        <div className="form-actions">
          <button className="button" onClick={onAgain}>{tr("다른 파일 올리기")}</button>
          <button className="button primary" onClick={() => { onClose(); navigate(`/b/${result.boardId}`); }}>{tr("보드로 가기")}</button>
        </div>
      </div>
    );

  const old = before.data;
  return (
    <div className="import-preview">
      <h3 className="import-source">{plan.source === 'trello' ? <SquareKanban size={16} aria-hidden="true" /> : <FileSpreadsheet size={16} aria-hidden="true" />}{plan.source === 'trello' ? tr("Trello에서 받기") : tr("CSV에서 받기")}</h3>
      <dl className="import-facts">
        <dt>{from}</dt>
        <dd>{plan.name}</dd>
        <dt>{tr("카드")}</dt>
        <dd>
          {tr("{0}개", { 0: plan.cards.length })}
          {plan.parents.length > 0 && ` · ${tr("하위 작업 {0}개", { 0: plan.parents.length })}`}
          {comments > 0 && ` · ${tr("댓글 {0}개", { 0: comments })}`}
          {plan.skipped > 0 && ` · ${plan.source === 'trello' ? tr("보관된 카드 {0}개는 빼고", { 0: plan.skipped }) : tr("제목 없는 줄 {0}개는 빼고", { 0: plan.skipped })}`}
        </dd>
      </dl>
      {old ? (
        <p className="import-again">{tr("이 파일은 {0} 보드로 {1}개 가져온 적이 있습니다. 그 보드에 빠진 것만 더합니다. 새 보드로 다시 가져오려면 그 보드를 먼저 지우세요.", { 0: old.boardName, 1: old.issues })}</p>
      ) : (
        <label className="import-name">{tr("만들 보드 이름 ")}<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} disabled={!!step} /></label>
      )}
      <h4>{plan.source === 'trello' ? tr("목록을 넣을 컬럼") : tr("상태를 넣을 컬럼")}</h4>
      <table className="import-people">
        <tbody>
          {plan.groups.map((g) => (
            <tr key={g.key}>
              <td>{g.name || tr("(상태 없음)")}</td>
              <td className="muted">{tr("{0}개", { 0: g.count })}</td>
              <td>
                <select aria-label={tr("{0}을 넣을 컬럼", { 0: g.name || tr("(상태 없음)") })} value={stages[g.key]} disabled={!!step} onChange={(e) => setStages({ ...stages, [g.key]: e.target.value as Stage })}>
                  {STAGES().map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {plan.people.length > 0 && (
        <>
          <h4>{tr("담당자")}</h4>
          <p className="muted">{tr("담당자를 Mira 팀원과 이메일이나 이름으로 맞췄습니다. 고를 수 있고, 없으면 담당자 없이 가져옵니다. 보드 멤버가 아닌 팀원에게는 맡기지 않습니다.")}</p>
          <table className="import-people">
            <tbody>
              {plan.people.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}{p.email && p.email !== p.name && <span className="muted"> · {p.email}</span>}</td>
                  <td className="muted">{tr("{0}개", { 0: p.issues })}</td>
                  <td>
                    <select aria-label={tr("{0}의 Mira 팀원", { 0: p.name })} value={giveTo(p) ?? ''} disabled={!!step} onChange={(e) => setChosen({ ...chosen, [p.id]: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">{tr("담당자 없음")}</option>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="muted">
        {plan.source === 'trello'
          ? tr("댓글은 가져오는 사람 이름으로 달되 원래 쓴 사람과 시각을 첫 줄에 적습니다. Trello 내보내기에는 최근 활동만 들어 있어 오래된 댓글은 빠질 수 있습니다. 알림은 보내지 않습니다.")
          : tr("같은 파일을 다시 가져오면 같은 보드에 빠진 줄만 더합니다. 알림은 보내지 않습니다.")}
      </p>
      {step && (
        <div className="import-progress" role="status">
          <span>{tr("카드를 넣는 중")} {step.done}/{step.total}</span>
          <progress max={step.total || 1} value={step.done} />
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}{tr(" 다시 누르면 이어서 합니다.")}</p>}
      <div className="form-actions">
        <button className="button" disabled={!!step} onClick={onAgain}>{tr("다시 고르기")}</button>
        <button className="button primary" disabled={!!step || before.isPending || people.isPending || !plan.cards.length} onClick={() => void run()}>{old ? tr("이어서 가져오기") : tr("가져오기")}</button>
      </div>
    </div>
  );
}
