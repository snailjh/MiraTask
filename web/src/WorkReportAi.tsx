import { t as tr } from './i18n.ts';
import { useAiEnabled } from './api.ts';
import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { stageOf } from '../../shared/format.ts';
import type { Card, CardDetail, Column, User } from '../../shared/types.ts';
import type { ReportItem } from '../../shared/workReport.ts';
import { bodyText, reportAnswer, reportRequest, splitReport, withReport } from '../../shared/workReportAi.ts';
import { api, refreshAll } from './api.ts';
import { askAi } from './livenote/client.ts';
import { Dialog, toast } from './ui.tsx';

/** A card of the report, with what the AI needs to know of it. */
export interface DraftCard {
  card: Card;
  columns: Column[];
  subtasks: Card[];
}

const short = (at: string) => `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}`;

/**
 * The list under 보고 that the AI offers for a card, written as it comes; it goes into the body only when someone puts
 * it there, in place of the list that was.
 */
function EnabledReportDraft({ of, periods, users, onClose }: { of: DraftCard; periods: { done: string; planned: string }; users: User[]; onClose: () => void }) {
  const { card, columns, subtasks } = of;
  const [text, setText] = useState('');
  const [isWriting, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const running = useRef<AbortController | null>(null);
  const items = reportAnswer(text);

  const write = async () => {
    running.current?.abort();
    const stop = new AbortController();
    running.current = stop;
    setText('');
    setError(null);
    setWriting(true);
    try {
      const detail = await api<CardDetail>('GET', `/cards/${card.id}`);
      const { rest, report } = splitReport(detail.description);
      const nameOf = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
      const status = (c: Card) => columns.find((col) => col.id === c.columnId)?.name ?? stageOf(columns, c.columnId);
      const request = reportRequest(
        {
          title: card.title,
          status: status(card),
          assignee: nameOf(card.assigneeId),
          startDate: card.startDate,
          dueDate: card.dueDate,
          doneDate: card.doneDate,
          body: bodyText(rest),
          report: bodyText(report),
          comments: detail.comments.map((m) => ({ who: nameOf(m.userId) ?? tr("알 수 없음"), at: short(m.createdAt), text: m.body })),
          subtasks: subtasks.map((s) => ({ title: s.title, status: status(s), dueDate: s.dueDate, doneDate: s.doneDate })),
        },
        periods,
      );
      await askAi({ ...request, deep: false, feature: 'reportDrafts' }, { thought: () => {}, text: (part) => setText((t) => t + part), cut: () => {} }, stop.signal);
    } catch (e) {
      if (!stop.signal.aborted) setError(e instanceof Error ? e.message : tr("AI가 쓰지 못했습니다."));
    } finally {
      if (running.current === stop) {
        running.current = null;
        setWriting(false);
      }
    }
  };

  useEffect(() => {
    void write();
    return () => running.current?.abort();
  }, []);

  const put = async () => {
    setSaving(true);
    try {
      // The body as it is now, which may have changed while the AI wrote.
      const detail = await api<CardDetail>('GET', `/cards/${card.id}`);
      await api('PATCH', `/cards/${card.id}`, { description: withReport(detail.description, items) });
      toast(tr("#{0} 본문의 보고 목록을 바꿨습니다. 카드의 이전 판에서 되돌릴 수 있습니다.", { 0: card.number }));
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : tr("본문에 넣지 못했습니다."));
    } finally {
      setSaving(false);
      void refreshAll();
    }
  };

  return (
    <Dialog label={tr("AI 보고 정리")} className="report-draft" onClose={onClose}>
      <h2><Sparkles size={18} />{tr("AI 보고 정리")}</h2>
      <p className="card-line"><span className="card-key">#{card.number}</span> {card.title}</p>
      <div className="draft-lines" aria-live="polite" aria-busy={isWriting || undefined}>
        {items.length > 0 ? <ReportLines items={items} /> : !isWriting && !error && <p className="muted">{tr("쓸 만한 내용을 찾지 못했습니다. 본문이나 댓글에 한 일과 할 일을 적고 다시 써 보세요.")}</p>}
        {isWriting && <span className="caret" role="status" aria-label={tr("쓰는 중")} />}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="muted">{tr("카드 본문의 ‘보고’ 목록을 이 내용으로 바꿉니다. 체크한 줄은 실적, 체크하지 않은 줄은 계획으로 들어갑니다. 넣은 뒤에도 본문에서 고칠 수 있습니다.")}</p>
      <div className="form-actions">
        {isWriting ? <button className="button" onClick={() => running.current?.abort()}>{tr("멈추기")}</button> : <button className="button" onClick={() => void write()}>{tr("다시 쓰기")}</button>}
        <button className="button primary" data-autofocus disabled={isWriting || isSaving || !items.length} onClick={() => void put()}>{tr("본문에 넣기")}</button>
      </div>
    </Dialog>
  );
}

/** The list as it will be in the report: ticked is 실적, not ticked 계획. */
function ReportLines({ items }: { items: ReportItem[] }) {
  return (
    <ul className="draft-list">
      {items.map((it, i) => (
        <li key={i} data-depth={it.depth}>
          {it.depth === 0 ? <span className="draft-side" data-done={it.done ?? undefined}>{it.done === true ? tr("실적") : it.done === false ? tr("계획") : tr("공통")}</span> : <span className="draft-side" />}
          <span>{it.depth === 0 ? '- ' : 'ㆍ '}{it.text}</span>
          {it.date && <span className="draft-date">{it.date}</span>}
        </li>
      ))}
    </ul>
  );
}

export function ReportDraft(props: Parameters<typeof EnabledReportDraft>[0]) {
  const enabled = useAiEnabled('reportDrafts');
  return enabled ? <EnabledReportDraft {...props} /> : null;
}
