import { today } from '../shared/format.ts';
import type { RichNode } from '../shared/richText.ts';
import { hashOf } from '../shared/summary.ts';
import { addDays, mondayOf } from '../shared/weekly.ts';
import { type ReportItem, reportItems, slashed } from '../shared/workReport.ts';
import { withoutToday } from '../shared/aiText.ts';
import { bodyText, reportAnswer, reportRequest, splitReport } from '../shared/workReportAi.ts';
import type { Db } from './db.ts';
import { aiOn, ask, listModels, LlmError, type LlmConfig } from './llm.ts';
import type { CardRow, ReportDraftRow } from './rows.ts';

const CHECK = 5 * 60_000;
/** For how long a card nobody looks at in the 주간업무 still has its draft kept up to date. */
const LOOKED = 7 * 24 * 60 * 60_000;
const TIMEOUT = 3 * 60_000; // per draft
/** After this a draft that failed is tried again, though nothing changed. */
const RETRY = 30 * 60_000;

/**
 * The list under 보고 that the AI writes for the cards of a 주간업무 whose bodies have none, so that nobody has to ask
 * for it card by card. Kept apart from the body: it goes there only when someone changes it. Written one at a time,
 * when a card is looked at and is new or has changed, and again every few minutes for those looked at lately.
 */
export class ReportDrafts {
  private queue = new Set<number>();
  private isBusy = false;
  private db: Db;
  private llm: LlmConfig;
  private onChange: (boardId: number) => void;

  constructor(db: Db, llm: LlmConfig, onChange: (boardId: number) => void) {
    this.db = db;
    this.llm = llm;
    this.onChange = onChange;
    setInterval(() => this.upkeep(), CHECK).unref();
  }

  /** Those of `ids` that are being written or wait to be, in the order they are written in. */
  writing(ids: number[]): number[] {
    return [...this.queue].filter((id) => ids.includes(id));
  }

  /** The one being written now. */
  now(): number | null {
    return this.isBusy ? (this.queue.values().next().value ?? null) : null;
  }

  /** The drafts of cards that someone sees, and those that are missing or out of date are written after. */
  want(ids: number[]): Record<number, ReportItem[]> {
    if (!aiOn(this.llm, 'reportDrafts')) return {};
    const at = new Date().toISOString();
    const found: Record<number, ReportItem[]> = {};
    for (const id of ids) {
      const facts = this.factsOf(id);
      if (!facts) {
        // It has a list of its own now, or is gone.
        this.db.prepare('DELETE FROM report_drafts WHERE card_id = ?').run(id);
        continue;
      }
      this.db.prepare('INSERT INTO report_drafts (card_id, viewed_at) VALUES (?, ?) ON CONFLICT DO UPDATE SET viewed_at = excluded.viewed_at').run(id, at);
      const row = this.db.prepare('SELECT * FROM report_drafts WHERE card_id = ?').get(id) as unknown as ReportDraftRow;
      if (row.items) found[id] = JSON.parse(row.items);
      if (this.isDue(row, facts.hash)) this.queue.add(id);
    }
    void this.work();
    return found;
  }

  private isDue(row: ReportDraftRow, hash: string) {
    if (row.facts_hash !== hash) return true;
    return !!row.error && Date.now() - Date.parse(row.written_at ?? '') > RETRY;
  }

  /** Those looked at lately, again: it is another week, or the card has changed. */
  private upkeep() {
    if (!aiOn(this.llm, 'reportDrafts')) return;
    const since = new Date(Date.now() - LOOKED).toISOString();
    const rows = this.db.prepare('SELECT card_id FROM report_drafts WHERE viewed_at > ?').all(since) as { card_id: number }[];
    this.db.prepare('DELETE FROM report_drafts WHERE viewed_at <= ?').run(since);
    for (const { card_id: id } of rows) {
      const facts = this.factsOf(id);
      const row = this.db.prepare('SELECT * FROM report_drafts WHERE card_id = ?').get(id) as unknown as ReportDraftRow | undefined;
      if (!facts) this.db.prepare('DELETE FROM report_drafts WHERE card_id = ?').run(id);
      else if (row && this.isDue(row, facts.hash)) this.queue.add(id);
    }
    void this.work();
  }

  private async work() {
    if (!aiOn(this.llm, 'reportDrafts')) return;
    if (this.isBusy || !this.queue.size) return;
    this.isBusy = true;
    try {
      const model = (await listModels(this.llm).catch(() => null))?.auto;
      while (this.queue.size && aiOn(this.llm, 'reportDrafts')) {
        const id = this.queue.values().next().value!;
        const boardId = await this.write(id, model ?? null);
        // Not before it is out of the queue, or who asks at once would see it still being written.
        this.queue.delete(id);
        if (boardId !== null) this.onChange(boardId);
      }
    } finally {
      this.isBusy = false;
    }
  }

  /** Writes the draft of a card and gives its board, or null when there is none to write. */
  private async write(id: number, model: string | null): Promise<number | null> {
    const facts = this.factsOf(id);
    if (!facts) return null;
    const at = new Date().toISOString();
    const set = (items: ReportItem[] | null, error: string | null) =>
      aiOn(this.llm, 'reportDrafts') && this.db.prepare('UPDATE report_drafts SET facts_hash = ?, items = COALESCE(?, items), error = ?, written_at = ? WHERE card_id = ?')
        .run(facts.hash, items && JSON.stringify(items), error, at, id);
    try {
      if (!model) throw new LlmError('쓸 수 있는 AI 모델이 없습니다.');
      let text = '';
      for await (const part of await ask(this.llm, { model, ...facts.request, deep: false }, AbortSignal.timeout(TIMEOUT))) if ('text' in part) text += part.text;
      set(reportAnswer(text), null);
    } catch (e) {
      if (!(e instanceof LlmError) && !(e instanceof Error && e.name === 'TimeoutError')) console.error(e);
      set(null, e instanceof Error ? e.message || 'AI가 답을 끝내지 못했습니다.' : 'AI가 답을 끝내지 못했습니다.');
    }
    return facts.boardId;
  }

  /**
   * What the AI is told of a card, with this week as the period of 실적 and the next as that of 계획. Null when it is
   * gone, is a subtask, or its body has a list under 보고 already, which is then what the report says.
   */
  factsOf(id: number) {
    const card = this.db.prepare('SELECT * FROM cards WHERE id = ?').get(id) as unknown as CardRow | undefined;
    if (!card || card.parent_id !== null) return null;
    let doc: RichNode | null = null;
    try {
      doc = card.description ? (JSON.parse(card.description) as RichNode) : null;
    } catch {
      doc = null;
    }
    if (reportItems(doc).length) return null;
    const nameOf = (userId: number | null) =>
      userId === null ? null : ((this.db.prepare('SELECT name FROM users WHERE id = ?').get(userId) as { name: string } | undefined)?.name ?? null);
    const status = (columnId: number) => (this.db.prepare('SELECT name FROM columns WHERE id = ?').get(columnId) as { name: string } | undefined)?.name ?? '';
    const subtasks = this.db.prepare('SELECT * FROM cards WHERE parent_id = ? ORDER BY position').all(id) as unknown as CardRow[];
    const comments = this.db.prepare('SELECT user_id, body, created_at FROM comments WHERE card_id = ? ORDER BY id').all(id) as { user_id: number; body: string; created_at: string }[];
    const monday = mondayOf(today());
    const span = (from: string) => `${slashed(from)}~${slashed(addDays(from, 4))}`;
    const request = reportRequest(
      {
        title: card.title,
        status: status(card.column_id),
        assignee: nameOf(card.assignee_id),
        startDate: card.start_date,
        dueDate: card.due_date,
        doneDate: card.done_date,
        body: bodyText(splitReport(doc).rest),
        report: '',
        comments: comments.map((m) => ({ who: nameOf(m.user_id) ?? '알 수 없음', at: slashed(m.created_at.slice(0, 10)), text: m.body })),
        subtasks: subtasks.map((s) => ({ title: s.title, status: status(s.column_id), dueDate: s.due_date, doneDate: s.done_date })),
      },
      { done: span(monday), planned: span(addDays(monday, 7)) },
    );
    // Without the time it is asked at, or every draft would be out of date a minute later: the periods say the week.
    return { request, hash: hashOf(withoutToday(request.system + request.prompt)), boardId: card.board_id };
  }
}
