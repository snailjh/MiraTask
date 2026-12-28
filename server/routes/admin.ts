import { z } from 'zod';
import type { BackupPlace, BatchRun, BatchSchedule, Storage } from '../../shared/types.ts';
import { SPACE_FLOOR } from '../files.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { BatchRunRow } from '../rows.ts';

/** Backups and the AI that reads the boards at night. */
export function adminRoutes(app: App, x: Ctx) {
  const { backups, get, all, run, emit, batch, body, nameOf, isPrivate, requireAdmin, requireSuper, audit, files } = x;
  app.get('/api/backups', (c) => {
    requireSuper(c);
    return c.json<BackupPlace[]>(backups?.status() ?? []);
  });

  app.post('/api/backups', (c) => {
    requireSuper(c);
    backups?.runNow();
    return c.json({ ok: true });
  });

  // The folder on another disk that admins have chosen goes before BACKUP_DIR. Empty means none.
  const chosenDir = get<{ value: string }>("SELECT value FROM settings WHERE key = 'backupDir'")?.value;
  if (chosenDir !== undefined) backups?.setOtherDir(chosenDir || null);

  /** Chooses the folder on another disk, or none, and backs up there at once. */
  app.put('/api/backups/place', async (c) => {
    requireSuper(c);
    const { dir } = await body(c, z.object({ dir: z.string().trim().max(500).nullable() }));
    if (!backups) throw fail(400, '이 서버는 백업하지 않습니다.');
    const trouble = dir ? backups.troubleWith(dir) : null;
    if (trouble) throw fail(400, trouble);
    run("INSERT INTO settings VALUES ('backupDir', ?) ON CONFLICT DO UPDATE SET value = excluded.value", dir || '');
    audit(c.get('user').id, 'backup-place', null, dir || '');
    backups.setOtherDir(dir || null);
    backups.runDue();
    emit({ type: 'backups' });
    return c.json({ ok: true });
  });

  /** How much the attached files and pictures take, and how much room is left on their disk. */
  app.get('/api/storage', (c) => {
    requireSuper(c);
    const used = get<{ n: number; bytes: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM files')!;
    return c.json<Storage>({ files: used.n, bytes: used.bytes, ...files.room(), floor: SPACE_FLOOR });
  });

  app.get('/api/batch', (c) => {
    requireAdmin(c);
    return c.json<{ schedule: BatchSchedule; runs: BatchRun[] }>({
      schedule: batch.schedule,
      runs: all<BatchRunRow & { personal_of: number | null }>('SELECT r.*, b.personal_of FROM batch_runs r LEFT JOIN boards b ON b.id = r.board_id ORDER BY r.id DESC LIMIT 100').map((r) => ({
        // What is written about someone's own board is for them only.
        ...(isPrivate(r, c) && { isPrivate: true }),
        id: r.id, boardId: r.board_id, boardName: nameOf({ name: r.board_name, personal_of: r.personal_of }, c.get('user').id), userId: r.user_id, status: r.status as BatchRun['status'], cards: r.cards,
        model: r.model, result: isPrivate(r, c) ? null : r.result, error: r.error, startedAt: r.started_at, finishedAt: r.finished_at,
      })),
    });
  });

  app.patch('/api/batch', async (c) => {
    requireAdmin(c);
    const { schedule } = await body(c, z.object({ schedule: z.enum(['off', 'daily', 'weekly']) }));
    batch.schedule = schedule;
    emit({ type: 'guide' });
    return c.json({ ok: true });
  });

  /** Goes through one board now, or through all of them. */
  app.post('/api/batch/run', async (c) => {
    requireAdmin(c);
    const { boardId } = await body(c, z.object({ boardId: z.number().int().optional() }));
    const boards = all('SELECT id FROM boards WHERE id = COALESCE(?, id) AND tutorial_of IS NULL AND EXISTS (SELECT 1 FROM cards WHERE board_id = boards.id) ORDER BY name', boardId ?? null);
    if (!boards.length) throw fail(400, '읽을 카드가 없습니다.');
    for (const b of boards) batch.start(b.id, c.get('user').id);
    return c.json({ ok: true }, 202);
  });

}
