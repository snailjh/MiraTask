import { t as tr } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { BookText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MAX_FILE_MB } from '../../shared/types.ts';
import { api, queryClient, useStorage } from './api.ts';
import { type ConfluencePlan, readConfluenceExport } from './confluenceConvert.ts';
import { confluenceExport } from './confluenceExport.ts';
import { formatSize } from './format.ts';
import { batches, ExportError } from './jiraConvert.ts';
import { Progress, type Step } from './JiraImport.tsx';
import { navigate } from './router.ts';
import { toast } from './ui.tsx';
import { readZip, ZipError } from './zipRead.ts';
import { copyText } from './clipboard.ts';

/** The text of a link that runs the export in the page of Confluence it is pressed on. */
const bookmarklet = () => `javascript:${encodeURIComponent(`(${confluenceExport.toString()})()`)}`;

/**
 * Taking in a space of Confluence as a board of documents. As with Jira, the Confluence of a company is often only on
 * its own network: a bookmarklet reads it from inside a page of Confluence, with the login there, into a file.
 */
export function ConfluenceImport({ onClose }: { onClose: () => void }) {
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
      <h3 className="import-source"><BookText size={16} aria-hidden="true" />{tr("Confluence에서 받기")}</h3>
      <p className="muted">{tr("Confluence 스페이스 하나를 페이지 트리, 댓글, 첨부까지 zip 파일 하나로 받아 문서 보드로 가져옵니다. Confluence 화면 안에서 돌아가는 북마클릿이라, 회사 안에만 있는 Confluence에서도 됩니다.")}</p>
      <ol className="import-steps">
        <li>{tr("아래 ")}<b>{tr("Confluence를 Mira로")}</b>{tr(" 단추를 브라우저의 즐겨찾기 막대로 끌어다 놓습니다.")}</li>
        <li>{tr("Confluence에 로그인하고, 가져올 스페이스의 페이지를 엽니다.")}</li>
        <li>{tr("즐겨찾기의 ")}<b>{tr("Confluence를 Mira로")}</b>{tr("를 누릅니다. 먼저 ")}<b>{tr("시험 (3쪽)")}</b>{tr("으로 받아 봅니다.")}</li>
      </ol>
      <p className="import-bookmarklet">
        <a
          ref={link}
          className="button primary"
          title={tr("즐겨찾기 막대로 끌어다 놓기")}
          onClick={(e) => {
            e.preventDefault();
            toast(tr("여기서 누르지 말고 즐겨찾기 막대로 끌어다 놓으세요. Confluence 화면에서 누르면 됩니다."));
          }}
        >{tr("Confluence를 Mira로")}</a>
        <button className="button" onClick={() => void copy()}>{tr("코드 복사")}</button>
      </p>
      <small className="muted">{tr("Confluence에는 읽기만 하고, 아이디와 비밀번호는 묻지 않습니다.")}</small>
      <h3>{tr("받은 Confluence 파일 올리기")}</h3>
      <Upload onClose={onClose} />
    </>
  );
}

function Upload({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<ConfluencePlan | null>(null);
  const [reading, setReading] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const take = async (file: File) => {
    setError('');
    setPlan(null);
    setReading({ what: tr("파일을 여는 중"), done: 0, total: 0 });
    try {
      setPlan(await readConfluenceExport(await readZip(file), (done, total) => setReading({ what: tr("페이지를 읽는 중"), done, total })));
    } catch (e) {
      setError(e instanceof ExportError || e instanceof ZipError ? e.message : tr("파일을 읽지 못했습니다. {0}", { 0: (e as Error).message }));
    } finally {
      setReading(null);
    }
  };
  if (plan) return <Preview plan={plan} onAgain={() => setPlan(null)} onClose={onClose} />;
  return (
    <>
      <p className="muted">{tr("북마클릿으로 받은 zip 파일을 고릅니다. 고르기만 해서는 아무것도 바뀌지 않고, 무엇을 가져올지 먼저 보여 줍니다.")}</p>
      <div className="import-pick">
        <button className="button" disabled={!!reading} onClick={() => input.current?.click()}>{tr("Confluence zip 파일 고르기")}</button>
        <input ref={input} type="file" accept=".zip,application/zip" hidden aria-label={tr("Confluence zip 파일")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void take(file);
          }}
        />
      </div>
      {reading && <Progress step={reading} />}
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

type Started = { id: number; boardId: number; isResumed: boolean; issues: string[]; files: string[] };

function Preview({ plan, onAgain, onClose }: { plan: ConfluencePlan; onAgain: () => void; onClose: () => void }) {
  const storage = useStorage().data;
  const before = useQuery({
    queryKey: ['import', plan.source, plan.space],
    queryFn: () => api<{ boardId: number; boardName: string; issues: number } | null>('GET', `/imports/jira?source=${encodeURIComponent(plan.source)}&project=${encodeURIComponent(plan.space)}`),
  });
  const [name, setName] = useState(plan.name);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ boardId: number; pages: number } | null>(null);
  const isLeft = useRef(false);
  useEffect(() => () => void (isLeft.current = true), []);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  const max = MAX_FILE_MB * 1024 * 1024;
  const files = plan.files.filter((f) => f.size <= max);
  const tooBig = plan.files.filter((f) => f.size > max);
  const fileBytes = files.reduce((n, f) => n + f.size, 0);
  const isFull = !!storage && fileBytes > storage.free - storage.floor;
  const comments = plan.pages.reduce((n, p) => n + p.comments.length, 0);
  const under = plan.pages.filter((p) => p.parent).length;

  const run = async () => {
    setError('');
    try {
      setStep({ what: tr("문서 보드를 만드는 중"), done: 0, total: 0 });
      const s = await api<Started>('POST', '/imports/jira', { source: plan.source, project: plan.space, name: name.trim() || plan.space, kind: 'docs' });
      const isIn = new Set(s.issues);
      // What is in already goes again only as where it is in the tree, for one that came in without its parent.
      const pages = plan.pages.flatMap((p) => (!isIn.has(p.key) ? [p] : p.parent ? [{ ...p, description: null, comments: [] }] : []));
      let done = plan.pages.filter((p) => isIn.has(p.key) && !p.parent).length;
      // In the order of the tree, so that the page each one is under is in before it.
      for (const part of batches(pages)) {
        if (isLeft.current) return;
        setStep({ what: tr("페이지를 넣는 중"), done, total: plan.pages.length });
        await api('POST', `/imports/${s.id}/pages`, { pages: part });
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
      setStep({ what: tr("그림과 페이지 링크를 잇는 중"), done: 0, total: 0 });
      const end = await api<{ issues: number }>('POST', `/imports/${s.id}/finish`);
      void queryClient.invalidateQueries({ queryKey: ['import', plan.source, plan.space] });
      setResult({ boardId: s.boardId, pages: end.issues });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStep(null);
    }
  };

  if (result)
    return (
      <div className="import-done" role="status">
        <p>{tr("페이지 {0}쪽을 가져왔습니다. 첨부 {1}개, 댓글 {2}개.", { 0: result.pages, 1: files.length, 2: comments })}</p>
        {plan.skipped.length > 0 && <p className="muted">{tr("Confluence에서 제대로 받지 못한 {0}건은 빼고 가져왔습니다.", { 0: plan.skipped.length })}</p>}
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
        <dt>{tr("스페이스")}</dt>
        <dd>{plan.name} ({plan.space}) · <span className="muted">{plan.source}</span></dd>
        <dt>{tr("페이지")}</dt>
        <dd>{tr("{0}쪽", { 0: plan.pages.length })}{plan.isTrial && tr(" (Confluence에는 {0}쪽)", { 0: plan.expected })}{under > 0 && tr(" · 하위 페이지 {0}", { 0: under })}</dd>
        <dt>{tr("댓글과 첨부")}</dt>
        <dd>{tr("댓글 ")}{comments}{tr("개 · 첨부 ")}{files.length}{tr("개 (")}{formatSize(fileBytes)})</dd>
      </dl>
      {plan.isTrial && <p className="muted">{tr("시험으로 받은 파일입니다. 나중에 전체를 받아 올리면 같은 보드에 빠진 것만 더해집니다.")}</p>}
      {plan.skipped.length > 0 && <Skipped lines={plan.skipped} />}
      {tooBig.length > 0 && <p className="form-error">{MAX_FILE_MB}{tr("MB가 넘는 첨부 ")}{tooBig.length}{tr("개는 올리지 않습니다: ")}{tooBig.slice(0, 3).map((f) => f.name).join(', ')}{tooBig.length > 3 && tr(" 등")}</p>}
      {isFull && <p className="form-error" role="alert">{tr("서버 디스크 공간이 모자랍니다. 남은 공간 ")}{formatSize(storage!.free)}{tr(", 첨부 ")}{formatSize(fileBytes)}.</p>}
      {old ? (
        <p className="import-again">{tr("이 스페이스는 {0} 보드로 {1}쪽 가져온 적이 있습니다. 그 보드에 빠진 것만 더합니다. 새로 가져오려면 그 보드를 먼저 지우세요.", { 0: old.boardName, 1: old.issues })}</p>
      ) : (
        <label className="import-name">{tr("만들 문서 보드 이름 ")}<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} disabled={!!step} /></label>
      )}
      <p className="muted">{tr("Confluence의 페이지 트리 그대로 문서 보드에 넣습니다. 작성자는 이메일이나 이름이 같은 팀원으로 하고, 없으면 가져오는 사람으로 합니다. 본문의 그림은 첨부한 파일로, 다른 페이지로 가는 링크는 가져온 페이지로 이어 줍니다. 댓글은 가져오는 사람 이름으로 달되 원래 쓴 사람과 시각을 첫 줄에 적습니다. 알림은 보내지 않습니다.")}</p>
      {step && <Progress step={step} />}
      {step && <p className="muted">{tr("끝날 때까지 이 창을 닫지 마세요. 끊겨도 같은 파일을 다시 올리면 이어서 합니다.")}</p>}
      {error && <p className="form-error" role="alert">{error}{tr(" 다시 누르면 이어서 합니다.")}</p>}
      <div className="form-actions">
        <button className="button" disabled={!!step} onClick={onAgain}>{tr("다시 고르기")}</button>
        <button className="button primary" disabled={!!step || isFull || before.isPending} onClick={() => void run()}>{old ? tr("이어서 가져오기") : tr("가져오기")}</button>
      </div>
    </div>
  );
}

/** What Confluence would not give as it should, which is left out so that the rest comes in. */
function Skipped({ lines }: { lines: string[] }) {
  return (
    <details className="import-skipped" role="note">
      <summary>{tr("Confluence에서 제대로 받지 못한 {0}건은 빼고 가져옵니다.", { 0: lines.length })}</summary>
      <ul>{lines.slice(0, 100).map((line, i) => <li key={i}>{line}</li>)}</ul>
      {lines.length > 100 && <p className="muted">{tr("그 밖에 {0}건 더", { 0: lines.length - 100 })}</p>}
      <p className="muted">{tr("Confluence 원래 페이지에서 깨진 파일일 수 있습니다. 빠진 페이지는 나중에 다시 받아 올리면 같은 보드에 더해집니다.")}</p>
    </details>
  );
}
