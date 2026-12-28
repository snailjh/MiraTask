import { languageInstruction, resolveLanguage, type Language } from '../shared/locales.ts';
import { hashOf, type Stream, type SummaryKind } from '../shared/summary.ts';
import { summaryFacts, TASKS, writeKind } from '../shared/summaryFacts.ts';
import type { Progress, SummaryRun } from '../shared/types.ts';
import type { Db } from './db.ts';
import { aiOn, ask, listModels, LlmError, type LlmConfig } from './llm.ts';
import type { SummaryRow } from './rows.ts';

const CHECK = 5 * 60_000;
const HOUR = 60 * 60_000;
/** For how long a board that someone no longer looks at is still summed up for them. */
const LOOKED = 7 * 24 * HOUR;
const TIMEOUT = 5 * 60_000; // per summary
export { TASKS };

/** Asks a route of this server as someone, and gives what it answers. Null when they may not see it, or it is gone. */
export type AsUser = <T>(userId: number, path: string) => Promise<T | null>;

/**
 * What the AI makes of a board for one person, and the same once more for everyone every few hours: for those who
 * looked at it lately, and only where something has changed since.
 */
export class SummaryBatch {
  private isBusy = false;
  /** While it runs. */
  progress: Progress | null = null;
  private db: Db;
  private llm: LlmConfig;
  private as: AsUser;
  private onChange: (userId: number) => void;

  constructor(db: Db, llm: LlmConfig, as: AsUser, onChange: (userId: number) => void) {
    this.db = db;
    this.llm = llm;
    this.as = as;
    this.onChange = onChange;
    setInterval(() => void this.startDue(), CHECK).unref();
  }

  /** Every how many hours. 0 is never, and -1 is whenever the page is opened, which the batch leaves to the browser. */
  get hours(): number {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'summaryHours'").get() as { value: string } | undefined;
    return row ? Number(row.value) : 3;
  }
  set hours(value: number) {
    this.db.prepare("INSERT INTO settings VALUES ('summaryHours', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(String(value));
  }

  get last(): SummaryRun | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'summaryRun'").get() as { value: string } | undefined;
    return row ? { ...JSON.parse(row.value), isRunning: this.isBusy } : null;
  }
  private set last(run: Omit<SummaryRun, 'isRunning'>) {
    this.db.prepare("INSERT INTO settings VALUES ('summaryRun', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(JSON.stringify(run));
  }

  /** Keeps it written for them in the batch, from now on. */
  viewed(userId: number, boardId: number, kind: SummaryKind, language: Language = 'ko'): SummaryRow {
    this.db.prepare(
      `INSERT INTO summaries (user_id, board_id, kind, viewed_at) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET viewed_at = excluded.viewed_at`,
    ).run(userId, boardId, kind, new Date().toISOString());
    this.db.prepare("UPDATE summaries SET language = ?, text = NULL, facts_hash = NULL, error = NULL, written_at = NULL WHERE user_id = ? AND board_id = ? AND kind = ? AND language != ?").run(language, userId, boardId, kind, language);
    return this.db.prepare('SELECT * FROM summaries WHERE user_id = ? AND board_id = ? AND kind = ?').get(userId, boardId, kind) as unknown as SummaryRow;
  }

  /** What someone had written themselves, in the browser. */
  keep(userId: number, boardId: number, kind: SummaryKind, facts: string, text: string, language: Language = 'ko') {
    const current = this.db.prepare('SELECT language FROM summaries WHERE user_id = ? AND board_id = ? AND kind = ?').get(userId, boardId, kind);
    if (current && current.language !== language) return;
    const at = new Date().toISOString();
    this.db.prepare(
      `INSERT INTO summaries (user_id, board_id, kind, facts_hash, text, error, written_at, checked_at, viewed_at, language) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET facts_hash = excluded.facts_hash, text = excluded.text, error = NULL, written_at = excluded.written_at, checked_at = excluded.checked_at, viewed_at = excluded.viewed_at`,
    ).run(userId, boardId, kind, hashOf(facts), text, at, at, at, language);
  }

  private async startDue() {
    if (!aiOn(this.llm, 'summaries')) return;
    const hours = this.hours;
    const last = this.last;
    // A little early rather than a round late, as it is checked only now and then.
    if (hours <= 0 || this.isBusy || (last && Date.now() - Date.parse(last.startedAt) < hours * HOUR - CHECK / 2)) return;
    await this.run();
  }

  /** Goes through all of them now. Does nothing while it is already doing that. */
  async run() {
    if (!aiOn(this.llm, 'summaries')) return;
    if (this.isBusy) return;
    this.isBusy = true;
    this.progress = { done: 0, total: 0 };
    const startedAt = new Date().toISOString();
    const counts = { written: 0, same: 0, failed: 0 };
    let error: string | null = null;
    try {
      const rows = this.db.prepare(
        // Not the 시작하기 boards of the tutorial, which are for practice.
        'SELECT s.* FROM summaries s JOIN users u ON u.id = s.user_id WHERE u.active = 1 AND s.viewed_at > ? AND s.board_id NOT IN (SELECT id FROM boards WHERE tutorial_of IS NOT NULL OR closed_at IS NOT NULL) ORDER BY s.viewed_at DESC',
      ).all(new Date(Date.now() - LOOKED).toISOString()) as unknown as SummaryRow[];
      // While LM Studio is off there is nothing to try.
      const model = rows.length ? (await listModels(this.llm).catch(() => null))?.auto : null;
      if (rows.length && !model) error = '쓸 수 있는 AI 모델이 없습니다.';
      const progress = { done: 0, total: model ? rows.length : 0 };
      this.progress = progress;
      for (const row of model ? rows : []) {
        const outcome = await this.write(row, model!);
        counts[outcome]++;
        progress.done++;
      }
    } catch (e) {
      console.error(e);
      error = 'AI 요약을 끝내지 못했습니다.';
    }
    this.last = { startedAt, finishedAt: new Date().toISOString(), ...counts, error };
    this.isBusy = false;
    this.progress = null;
  }

  private async write(row: SummaryRow, model: string): Promise<'written' | 'same' | 'failed'> {
    const { user_id: userId, board_id: boardId } = row;
    const kind = row.kind as SummaryKind;
    const set = (sql: string, ...args: (string | null)[]) =>
      this.db.prepare(`UPDATE summaries SET ${sql} WHERE user_id = ? AND board_id = ? AND kind = ? AND language = ?`).run(...args, userId, boardId, kind, row.language);
    const at = new Date().toISOString();
    try {
      const found = await this.factsOf(userId, boardId, kind);
      if (!found) {
        // They no longer see the board.
        this.db.prepare('DELETE FROM summaries WHERE user_id = ? AND board_id = ? AND kind = ?').run(userId, boardId, kind);
        return 'same';
      }
      const { facts, name } = found;
      if (!facts || (row.text && hashOf(facts) === row.facts_hash)) {
        set('checked_at = ?', at);
        return 'same';
      }
      const stream: Stream = async ({ system, prompt }, text, signal) => {
        for await (const part of await ask(this.llm, { model, system: system + languageInstruction(resolveLanguage(row.language)), prompt, deep: false }, signal)) if ('text' in part) text(part.text);
      };
      const text = await writeKind(kind, facts, name, stream, () => {}, AbortSignal.timeout(TIMEOUT));
      if (!aiOn(this.llm, 'summaries')) return 'same';
      set('facts_hash = ?, text = ?, error = NULL, written_at = ?, checked_at = ?', hashOf(facts), text, at, at);
      this.onChange(userId);
      return 'written';
    } catch (e) {
      if (!(e instanceof LlmError) && !(e instanceof Error && e.name === 'TimeoutError')) console.error(e);
      set('error = ?, checked_at = ?', e instanceof LlmError ? e.message : (e as Error).message || 'AI가 답을 끝내지 못했습니다.', at);
      return 'failed';
    }
  }

  /** What the AI is given for someone, the same as their page gives it. */
  factsOf(userId: number, boardId: number, kind: SummaryKind) {
    return summaryFacts((path) => this.as(userId, path), userId, boardId, kind);
  }
}
