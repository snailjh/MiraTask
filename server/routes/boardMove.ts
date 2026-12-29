import { copyFileSync, createReadStream, existsSync, renameSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import type { BoardMovePlan, BoardMoveResult } from '../../shared/types.ts';
import { BoardMoves, boardOut, isMovable, putBoard, receiveBoard } from '../boardMove.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { MoveError } from '../move.ts';

/** Where the moves of a board happen: on the server it leaves, by its owner, and on the one it comes to, by an admin. */
export function boardMoveRoutes(app: App, x: Ctx, dataDir: string, version: string) {
  const { db, get, body, audit, emit, files, sweepFiles, requireAdmin, ownBoardRow, owns, webhooks } = x;
  const moves = new BoardMoves(dataDir);

  /** Makes the file of a board, for one of its owners who is an admin, to download once. */
  app.post('/api/boards/:id/move-out', async (c) => {
    const b = ownBoardRow(c);
    requireAdmin(c);
    if (!isMovable(b)) throw fail(400, '개인 보드와 시작하기 보드는 옮길 수 없습니다.');
    const { passphrase } = await body(c, z.object({ passphrase: z.string().min(8).max(200) }));
    const me = c.get('user').id;
    const origins = [...new Set([webhooks.originOf(c), process.env.PUBLIC_URL?.trim() ?? '', get<{ value: string }>("SELECT value FROM settings WHERE key = 'origin'")?.value ?? ''].filter(Boolean))];
    try {
      const { token, name, size, manifest } = await moves.make(me, (to) => boardOut(db, b.id, (id) => files.path(id), to, passphrase, version, origins));
      audit(me, 'board-move-out', null, `${manifest.name} · ${manifest.cards}`);
      return c.json({ token, name, size, cards: manifest.cards, files: manifest.files, linksLeft: manifest.linksLeft, missing: manifest.missing });
    } catch (e) {
      if (e instanceof MoveError) throw fail(409, e.message, e.values);
      throw e;
    }
  });

  /** A plain link, so that the browser downloads it as it does any file. */
  app.get('/api/board-move/out/:token', (c) => {
    const made = moves.made(c.req.param('token'), c.get('user').id);
    if (!made) throw fail(404, '내려받을 수 있는 시간이 지났습니다. 보드 파일을 다시 만들어 주세요.');
    return new Response(Readable.toWeb(createReadStream(made.path)) as unknown as BodyInit, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(made.size),
        'content-disposition': `attachment; filename="board.mira"; filename*=UTF-8''${encodeURIComponent(made.name)}`,
        'cache-control': 'no-store',
      },
    });
  });

  /** Who here someone of the file is: the account of the same address, or the AI of the same name. */
  const matchOf = (p: Pick<BoardMovePlan['people'][number], 'name' | 'email' | 'isAgent'>) => {
    const found = p.isAgent
      ? get<{ id: number }>('SELECT id FROM users WHERE is_agent = 1 AND active = 1 AND name = ?', p.name)
      : p.email ? get<{ id: number }>('SELECT id FROM users WHERE is_agent = 0 AND active = 1 AND lower(email) = lower(?)', p.email) : undefined;
    return found?.id ?? null;
  };

  /** Takes in a board file and says what is in it, who it names and what they are here, before anything changes. */
  app.post('/api/board-move/in', async (c) => {
    requireAdmin(c);
    const me = c.get('user');
    let passphrase = '';
    try {
      passphrase = decodeURIComponent(c.req.header('x-mira-passphrase') ?? '');
    } catch {}
    if (!passphrase) throw fail(400, '파일 암호를 입력해 주세요.');
    const sealed = c.req.raw.body ? Readable.fromWeb(c.req.raw.body as ReadableStream) : Readable.from([]);
    try {
      const { token, staged } = await moves.stage(me.id, (dir) => receiveBoard(sealed, passphrase, dir));
      const { manifest: m, data } = staged;
      const known = get<{ id: number; name: string; personal_of: number | null; tutorial_of: number | null }>('SELECT id, name, personal_of, tutorial_of FROM boards WHERE move_id = ?', m.moveId);
      const plan: BoardMovePlan = {
        token, name: m.name, kind: m.boardKind === 'docs' ? 'docs' : 'tasks', at: m.at, version: m.version,
        cards: m.cards, comments: m.comments, files: m.files, bytes: m.bytes, linksLeft: m.linksLeft, missing: m.missing,
        people: data.people.map((p) => ({ id: p.id, name: p.name, email: p.email, isAgent: p.isAgent, match: null })),
        existing: known ? { id: known.id, name: known.name, canReplace: isMovable(known) && owns(known, me.id) } : null,
      };
      for (const p of plan.people) p.match = matchOf(p);
      return c.json(plan);
    } catch (e) {
      if (e instanceof MoveError) throw fail(400, e.message, e.values);
      throw e;
    }
  });

  /** Puts in what was taken in: a new board of the one who puts it in, or in place of the board it was moved to before. */
  app.post('/api/board-move/in/:token', async (c) => {
    requireAdmin(c);
    const me = c.get('user');
    const token = c.req.param('token');
    const staged = moves.staged(token, me.id);
    if (!staged) throw fail(404, '가져온 파일을 넣을 수 있는 시간이 지났습니다. 파일을 다시 올려 주세요.');
    const p = await body(c, z.object({ people: z.record(z.string(), z.number().int()), replace: z.boolean() }));
    // Those of the same address are theirs unless the page says otherwise; anyone else is the one who puts it in.
    const people = new Map<number, number>();
    for (const person of staged.data.people) {
      const match = matchOf(person);
      if (match !== null) people.set(person.id, match);
    }
    for (const [from, to] of Object.entries(p.people)) {
      if (!get('SELECT 1 FROM users WHERE id = ? AND active = 1', to)) throw fail(400, '고른 사람을 찾을 수 없습니다. 목록을 다시 불러와 주세요.');
      people.set(Number(from), to);
    }
    let replace: number | null = null;
    if (p.replace) {
      const known = get<{ id: number; personal_of: number | null; tutorial_of: number | null }>('SELECT id, personal_of, tutorial_of FROM boards WHERE move_id = ?', staged.manifest.moveId);
      if (!known) throw fail(409, '바꿀 보드가 이 서버에 없습니다. 새 보드로 가져와 주세요.');
      if (!isMovable(known) || !owns(known, me.id)) throw fail(403, '그 보드의 오너만 내용을 바꿀 수 있습니다.');
      replace = known.id;
    }
    const store = {
      has: (id: string) => existsSync(files.path(id)),
      put: (id: string, from: string) => {
        try {
          renameSync(from, files.path(id));
        } catch {
          copyFileSync(from, files.path(id)); // the files on another disk
          rmSync(from, { force: true });
        }
      },
    };
    let result: BoardMoveResult;
    try {
      result = putBoard(db, staged, me.id, people, replace, store);
    } catch (e) {
      sweepFiles();
      if (e instanceof MoveError) throw fail(400, e.message, e.values);
      throw e;
    } finally {
      moves.drop(token);
    }
    sweepFiles();
    audit(me.id, 'board-move-in', null, `${staged.manifest.name} · ${result.cards}${replace ? ' · 있던 보드를 바꿈' : ''}`);
    emit({ type: 'boards' });
    emit({ type: 'board', boardId: result.boardId });
    return c.json(result);
  });

  app.delete('/api/board-move/in/:token', (c) => {
    if (moves.staged(c.req.param('token'), c.get('user').id)) moves.drop(c.req.param('token'));
    return c.json({ ok: true });
  });
}
