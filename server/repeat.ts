import { localDay } from '../shared/dates.ts';
import { dayAfter, type Every, lastRun, type Repeat, runName, nextRun } from '../shared/repeat.ts';
import type { Ctx } from './ctx.ts';
import type { ProcessRow } from './rows.ts';

/** How often it looks for processes whose day has come. */
const CHECK = 30 * 60 * 1000;

/**
 * Carries out the processes that run by themselves every week, month, quarter or year, for who made them, as if they
 * had pressed the button: into a board of their own, or into the board they are set to. A day missed while the server
 * was down is made up once, with the day it should have been.
 */
export function makeRepeats(x: Ctx) {
  function runDue(today = localDay()) {
    const due = x.all<ProcessRow>('SELECT * FROM processes WHERE repeat IS NOT NULL AND next_run <= ? ORDER BY id', today);
    for (const process of due) {
      const repeat: Repeat = { every: process.repeat as Every, on: process.repeat_on! };
      const on = lastRun(repeat, today);
      // Into a board closed since, nothing is made: its work is over. The day goes by all the same.
      const isClosed = process.board_id !== null && !!x.rowOf('boards', process.board_id)?.closed_at;
      if (!isClosed) try {
        const { boardId } = x.startProcess(process, { name: runName(process.name, repeat.every, on), startDate: on }, process.created_by);
        x.emit({ type: 'board', boardId });
      } catch (e) {
        // Such as a template without steps: it is tried again the next time, not every half hour.
        console.error(`반복 프로세스 ${process.id} 실행 실패:`, e);
      }
      x.run('UPDATE processes SET next_run = ? WHERE id = ?', nextRun(repeat, dayAfter(today)), process.id);
    }
    if (due.length) {
      x.emit({ type: 'boards' });
      x.emit({ type: 'processes' });
    }
    return due.length;
  }
  return {
    runDue,
    start() {
      setTimeout(() => runDue(), 10_000).unref();
      setInterval(() => runDue(), CHECK).unref();
    },
  };
}
