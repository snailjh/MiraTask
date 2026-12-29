import { t as tr } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_FILE_MB, type User } from '../../shared/types.ts';
import { api, queryClient, useStorage, useUsers } from './api.ts';
import { formatSize } from './format.ts';
import { batches, ExportError, type JiraPerson, type Plan, readExport } from './jiraConvert.ts';
import { jiraExport } from './jiraExport.ts';
import { navigate } from './router.ts';
import { toast } from './ui.tsx';
import { readFolder, readZip, ZipError } from './zipRead.ts';
import { copyText } from './clipboard.ts';

/** The text of a link that runs the export in the page of Jira it is pressed on. */
const bookmarklet = () => `javascript:${encodeURIComponent(`(${jiraExport.toString()})()`)}`;

/**
 * Taking in a project of Jira. The Jira of a company is often only on its own network, where this server cannot
 * reach: so a bookmarklet reads it from inside a page of Jira, with the login there, and saves it as a file, which is
 * then put in here.
 */
export function JiraImport({ onClose }: { onClose: () => void }) {
  const link = useRef<HTMLAnchorElement>(null);
  const code = bookmarklet();
  // Set on the element, as React leaves out links that run script.
  useEffect(() => {
    link.current?.setAttribute('href', code);
  }, [code]);
  const copy = async () => {
    try {
      await copyText(code);
      toast(tr("북마클릿 코드를 복사했습니다. 새 즐겨찾기의 주소 칸에 붙여 넣으세요."));
    } catch {
      toast(tr("복사하지 못했습니다. 단추를 즐겨찾기 막대로 끌어다 놓아 주세요."));
    }
  };
  return (
    <>
      <h3 className="import-source"><Ticket size={16} aria-hidden="true" />{tr("Jira에서 받기")}</h3>
      <p className="muted">{tr("Jira 프로젝트 하나를 이슈, 댓글, 첨부까지 zip 파일 하나로 받습니다. Jira 화면 안에서 돌아가는 북마클릿이라, 회사 안에만 있는 Jira에서도 됩니다.")}</p>
      <ol className="import-steps">
        <li>{tr("아래 ")}<b>{tr("Mira로 내보내기")}</b>{tr(" 단추를 브라우저의 즐겨찾기 막대로 끌어다 놓습니다.")}</li>
        <li>{tr("Jira에 로그인하고, 가져올 프로젝트의 화면을 엽니다.")}</li>
        <li>{tr("즐겨찾기의 ")}<b>{tr("Mira로 내보내기")}</b>{tr("를 누릅니다. 먼저 ")}<b>{tr("시험 (3건)")}</b>{tr("으로 받아 봅니다.")}</li>
      </ol>
      <p className="import-bookmarklet">
        <a
          ref={link}
          className="button primary"
          title={tr("즐겨찾기 막대로 끌어다 놓기")}
          onClick={(e) => {
            e.preventDefault();
            toast(tr("여기서 누르지 말고 즐겨찾기 막대로 끌어다 놓으세요. Jira 화면에서 누르면 됩니다."));
          }}
        >{tr("Mira로 내보내기")}</a>
        <button className="button" onClick={() => void copy()}>{tr("코드 복사")}</button>
      </p>
      <small className="muted">{tr("끌어다 놓을 수 없으면 새 즐겨찾기를 만들고 주소 칸에 복사한 코드를 붙여 넣습니다. Jira에는 읽기만 하고, 아이디와 비밀번호는 묻지 않습니다.")}</small>
      <h3>{tr("받은 파일 올리기")}</h3>
      <Upload onClose={onClose} />
    </>
  );
}

export type Step = { what: string; done: number; total: number };

/** Who here an issue given to `p` in Jira goes to: the same email, or else the one person of the same name. */
function matchOf(p: JiraPerson, users: User[]) {
  const byEmail = p.email && users.find((u) => u.email.toLowerCase() === p.email);
  if (byEmail) return byEmail.id;
  const byName = users.filter((u) => u.name.trim() === p.name);
  return byName.length === 1 ? byName[0].id : null;
}

function Upload({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reading, setReading] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  // Chrome and Safari pick folders only with this attribute, which React does not know.
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
  }, []);

  const take = async (read: () => Promise<Parameters<typeof readExport>[0]>) => {
    setError('');
    setPlan(null);
    setReading({ what: tr("파일을 여는 중"), done: 0, total: 0 });
    try {
      setPlan(await readExport(await read(), (done, total) => setReading({ what: tr("이슈를 읽는 중"), done, total })));
    } catch (e) {
      setError(e instanceof ExportError || e instanceof ZipError ? e.message : tr("파일을 읽지 못했습니다. {0}", { 0: (e as Error).message }));
    } finally {
      setReading(null);
    }
  };
  const pick = (
    <div className="import-pick">
      <button className="button" disabled={!!reading} onClick={() => zipInput.current?.click()}>{tr("zip 파일 고르기")}</button>
      <button className="button" disabled={!!reading} onClick={() => folderInput.current?.click()}>{tr("폴더 고르기")}</button>
      <input ref={zipInput} type="file" accept=".zip,application/zip" hidden aria-label={tr("zip 파일")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void take(() => readZip(file));
        }}
      />
      <input ref={folderInput} type="file" hidden aria-label={tr("폴더")}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void take(async () => readFolder(files));
        }}
      />
    </div>
  );

  if (plan) return <Preview plan={plan} onAgain={() => setPlan(null)} onClose={onClose} />;
  return (
    <>
      <p className="muted">{tr("북마클릿으로 받은 zip 파일을 고릅니다. jira-to-dooray로 내보낸 폴더는 ")}<b>{tr("폴더 고르기")}</b>{tr("로 그 폴더를 고릅니다. 고르기만 해서는 아무것도 바뀌지 않고, 무엇을 가져올지 먼저 보여 줍니다.")}</p>
      {pick}
      {reading && <Progress step={reading} />}
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

export function Progress({ step }: { step: Step }) {
  return (
    <div className="import-progress" role="status">
      <span>{step.what}{step.total > 0 && ` ${step.done}/${step.total}`}</span>
      {step.total > 0 && <progress max={step.total} value={step.done} />}
    </div>
  );
}

type Started = { id: number; boardId: number; isResumed: boolean; issues: string[]; files: string[] };

function Preview({ plan, onAgain, onClose }: { plan: Plan; onAgain: () => void; onClose: () => void }) {
  const people = useUsers();
  const users = (people.data ?? []).filter((u) => u.active && !u.isAgent);
  const storage = useStorage().data;
  const before = useQuery({
    queryKey: ['import', plan.source, plan.project],
    queryFn: () => api<{ boardId: number; boardName: string; issues: number } | null>('GET', `/imports/jira?source=${encodeURIComponent(plan.source)}&project=${plan.project}`),
  });
  const [name, setName] = useState(plan.name);
  const [chosen, setChosen] = useState<Record<string, number | null>>({});
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ boardId: number; issues: number; failed: string[] } | null>(null);
  const isLeft = useRef(false);
  useEffect(() => () => void (isLeft.current = true), []);
  // What was read comes below the bookmarklet, out of sight in a short window.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  const giveTo = (p: JiraPerson) => (p.id in chosen ? chosen[p.id] : matchOf(p, users));
  const stages = useMemo(() => {
    const n = { todo: 0, doing: 0, done: 0 };
    for (const i of plan.issues) n[i.stage]++;
    return n;
  }, [plan]);
  const max = MAX_FILE_MB * 1024 * 1024;
  const files = plan.files.filter((f) => f.size <= max);
  const tooBig = plan.files.filter((f) => f.size > max);
  const fileBytes = files.reduce((n, f) => n + f.size, 0);
  const isFull = !!storage && fileBytes > storage.free - storage.floor;
  const comments = plan.issues.reduce((n, i) => n + i.comments.length, 0);

  const run = async () => {
    setError('');
    const emails = new Map(plan.people.map((p) => [p.id, users.find((u) => u.id === giveTo(p))?.email ?? null]));
    try {
      setStep({ what: tr("보드를 만드는 중"), done: 0, total: 0 });
      const s = await api<Started>('POST', '/imports/jira', { source: plan.source, project: plan.project, name: name.trim() || plan.project });
      const isIn = new Set(s.issues);
      const issues = plan.issues.filter((i) => !isIn.has(i.key)).map(({ person, ...i }) => ({ ...i, assignee: person ? emails.get(person) ?? null : null }));
      let done = plan.issues.length - issues.length;
      for (const part of batches(issues)) {
        if (isLeft.current) return;
        setStep({ what: tr("이슈를 넣는 중"), done, total: plan.issues.length });
        await api('POST', `/imports/${s.id}/issues`, { issues: part });
        done += part.length;
      }
      const has = new Set(s.files);
      const left = files.filter((f) => !has.has(f.id));
      let sent = fileBytes - left.reduce((n, f) => n + f.size, 0);
      for (const [n, f] of left.entries()) {
        if (isLeft.current) return;
        setStep({ what: tr("첨부를 올리는 중 ({0}/{1}) · {2} / {3}", { 0: files.length - left.length + n + 1, 1: files.length, 2: formatSize(sent), 3: formatSize(fileBytes) }), done: sent, total: fileBytes || 1 });
        const blob = await f.entry.blob();
        const query = new URLSearchParams({ key: f.key, attachment: f.id, sha256: f.sha256, name: f.name });
        await api('POST', `/imports/${s.id}/files?${query}`, blob.slice(0, blob.size, f.type));
        sent += f.size;
      }
      setStep({ what: tr("하위 작업을 잇는 중"), done: 0, total: 0 });
      const failed: string[] = [];
      for (let i = 0; i < plan.parents.length; i += 5_000) failed.push(...(await api<{ failed: string[] }>('POST', `/imports/${s.id}/parents`, { pairs: plan.parents.slice(i, i + 5_000) })).failed);
      const end = await api<{ issues: number }>('POST', `/imports/${s.id}/finish`);
      void queryClient.invalidateQueries({ queryKey: ['import', plan.source, plan.project] });
      setResult({ boardId: s.boardId, issues: end.issues, failed });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStep(null);
    }
  };

  if (result)
    return (
      <div className="import-done" role="status">
        <p><b>{result.issues}{tr("건")}</b>{tr("을 가져왔습니다. 첨부 ")}{files.length}{tr("개, 댓글 ")}{comments}{tr("개.")}</p>
        {result.failed.length > 0 && <p className="muted">{tr("하위 작업으로 잇지 못한 이슈 ")}{result.failed.length}{tr("건은 따로 있습니다: ")}{result.failed.slice(0, 10).join(', ')}{result.failed.length > 10 && tr(" 등")}</p>}
        {plan.isTrial && <p className="muted">{tr("시험으로 받은 파일이었습니다. 전체를 받아 올리면 같은 보드에 나머지만 더해집니다.")}</p>}
        <div className="form-actions">
          <button className="button" onClick={onAgain}>{tr("다른 파일 올리기")}</button>
          <button className="button primary" onClick={() => { onClose(); navigate(`/b/${result.boardId}`); }}>{tr("보드로 가기")}</button>
        </div>
      </div>
    );

  const old = before.data;
  return (
    <div className="import-preview" ref={box}>
      <dl className="import-facts">
        <dt>{tr("프로젝트")}</dt>
        <dd>{plan.name} ({plan.project}) · <span className="muted">{plan.source}</span></dd>
        <dt>{tr("이슈")}</dt>
        <dd>
          {plan.issues.length}{tr("건")}{plan.isTrial && tr(" (Jira에는 {0}건)", { 0: plan.expected })}{tr(" · 할 일 ")}{stages.todo}{tr(" · 진행 중 ")}{stages.doing}{tr(" · 완료 ")}{stages.done}
          {plan.parents.length > 0 && tr(" · 하위 작업 {0}", { 0: plan.parents.length })}
        </dd>
        <dt>{tr("댓글과 첨부")}</dt>
        <dd>{tr("댓글 ")}{comments}{tr("개 · 첨부 ")}{files.length}{tr("개 (")}{formatSize(fileBytes)})</dd>
      </dl>
      {plan.isTrial && <p className="muted">{tr("시험으로 받은 파일입니다. 나중에 전체를 받아 올리면 같은 보드에 빠진 것만 더해집니다.")}</p>}
      {tooBig.length > 0 && <p className="form-error">{MAX_FILE_MB}{tr("MB가 넘는 첨부 ")}{tooBig.length}{tr("개는 올리지 않습니다: ")}{tooBig.slice(0, 3).map((f) => `${f.key} ${f.name}`).join(', ')}{tooBig.length > 3 && tr(" 등")}</p>}
      {isFull && <p className="form-error" role="alert">{tr("서버 디스크 공간이 모자랍니다. 남은 공간 ")}{formatSize(storage!.free)}{tr(", 첨부 ")}{formatSize(fileBytes)}.</p>}
      {old ? (
        <p className="import-again">{tr("이 프로젝트는 ")}<b>{old.boardName}</b>{tr(" 보드로 ")}{old.issues}{tr("건 가져온 적이 있습니다. 그 보드에 빠진 것만 더합니다. 새 보드로 다시 가져오려면 그 보드를 먼저 지우세요.")}</p>
      ) : (
        <label className="import-name">{tr("만들 보드 이름 ")}<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} disabled={!!step} />
        </label>
      )}
      {plan.people.length > 0 && (
        <>
          <h4>{tr("담당자")}</h4>
          <p className="muted">{tr("Jira의 담당자를 Mira 팀원과 이메일이나 이름으로 맞췄습니다. 고를 수 있고, 없으면 담당자 없이 가져옵니다. 보드 멤버가 아닌 팀원에게는 맡기지 않습니다.")}</p>
          <table className="import-people">
            <tbody>
              {plan.people.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}{p.email && <span className="muted"> · {p.email}</span>}</td>
                  <td className="muted">{p.issues}{tr("건")}</td>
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
      <p className="muted">{tr("세 칸(할 일, 진행 중, 완료) 보드에 Jira의 상태 분류대로 넣습니다. 본문의 그림은 첨부한 파일로 보여 주고, 댓글은 가져오는 사람 이름으로 달되 원래 쓴 사람과 시각을 첫 줄에 적습니다. 알림은 보내지 않습니다.")}</p>
      {step && <Progress step={step} />}
      {step && <p className="muted">{tr("끝날 때까지 이 창을 닫지 마세요. 끊겨도 같은 파일을 다시 올리면 이어서 합니다.")}</p>}
      {error && <p className="form-error" role="alert">{error}{tr(" 다시 누르면 이어서 합니다.")}</p>}
      <div className="form-actions">
        <button className="button" disabled={!!step} onClick={onAgain}>{tr("다시 고르기")}</button>
        <button className="button primary" disabled={!!step || isFull || before.isPending || people.isPending} onClick={() => void run()}>{old ? tr("이어서 가져오기") : tr("가져오기")}</button>
      </div>
    </div>
  );
}
