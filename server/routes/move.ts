import { createReadStream, existsSync } from 'node:fs';
import type { ReadableStream } from 'node:stream/web';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { MoveNotice } from '../../shared/types.ts';
import type { Context } from 'hono';
import { ENDED, Throttle, verifyPassword } from '../auth.ts';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { MoveError, MoveOuts, movingIn, receive } from '../move.ts';
import { RestoreError, restoringIn, stageRestore } from '../restore.ts';

/** Called once all that came in has been checked, for the server to start again and put it in place. */
export type OnMoveIn = () => void;

const WAITING = '다른 서버에서 가져온 자료를 넣는 중입니다. 잠시 뒤에 다시 시도해 주세요.';

/**
 * A new server, before anyone has set it up, takes in all of another one. Before the login: there is nobody yet to
 * log in. It is the same as setting the server up, which anyone who comes first may do.
 */
export function moveInRoute(app: App, x: Ctx, dataDir: string, version: string, onMoveIn?: OnMoveIn) {
  let isBusy = false;
  const isWaiting = () => isBusy || existsSync(movingIn(dataDir)) || existsSync(restoringIn(dataDir));
  app.use('/api/setup', async (_c, next) => {
    if (isWaiting()) throw fail(409, WAITING);
    await next();
  });
  /** Takes in the file of the request, checks all of it, and has the server start again to put it in place. */
  const takeIn = async (c: Context<Env>) => {
    if (isWaiting()) throw fail(409, WAITING);
    const passphrase = said(c, 'x-mira-passphrase');
    if (!passphrase) throw fail(400, '파일 암호를 입력해 주세요.');
    isBusy = true;
    try {
      const body = c.req.raw.body ? Readable.fromWeb(c.req.raw.body as ReadableStream) : Readable.from([]);
      const manifest = await receive(dataDir, body, passphrase);
      // After the answer has gone out.
      if (onMoveIn) setTimeout(onMoveIn, 300).unref?.();
      const { kind: _, format: __, ...shown } = manifest;
      return { ...shown, restarts: !!onMoveIn, now: version };
    } catch (e) {
      if (e instanceof MoveError) throw fail(400, e.message);
      throw e;
    } finally {
      isBusy = false;
    }
  };
  app.post('/api/move/in', async (c) => {
    if (x.get('SELECT 1 FROM users LIMIT 1')) throw fail(409, '이미 쓰고 있는 서버에는 관리 → 이사의 다른 서버에서 가져오기로 가져와 주세요.');
    return c.json(await takeIn(c));
  });
  return takeIn;
}

/** A header the page sends encoded, as a passphrase may not be plain ASCII. */
function said(c: Context<Env>, header: string) {
  try {
    return decodeURIComponent(c.req.header(header) ?? '');
  } catch {
    return '';
  }
}

/** The 슈퍼관리자 makes the file that the new server takes in, and sees what came over when this one was moved in. */
export function moveOutRoutes(app: App, x: Ctx, dataDir: string, version: string, takeIn: ReturnType<typeof moveInRoute>, onRestart?: OnMoveIn) {
  const { requireSuper, body, audit, get, run, backups } = x;
  const outs = new MoveOuts(dataDir);
  const throttle = new Throttle(5, 15 * 60_000);
  /** That it is the 슈퍼관리자 who asks, by their password: what they do here takes all of the server. */
  const isMe = async (c: Context<Env>, password: string) => {
    const me = c.get('user');
    const key = `move ${me.id}`;
    if (throttle.blocked(key)) throw fail(429, '비밀번호를 너무 많이 틀렸습니다. 15분 뒤에 다시 시도해 주세요.');
    const { password_hash } = get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', me.id)!;
    if (!(await verifyPassword(password, password_hash))) {
      throttle.fail(key);
      throw fail(400, '내 비밀번호가 맞지 않습니다.');
    }
    // Not by a password that went while it was worked out.
    if (get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ? AND active = 1', me.id)?.password_hash !== password_hash) throw fail(401, ENDED);
    throttle.clear(key);
  };

  /**
   * All of another server in place of this one's, which is backed up first, as the next start puts it in place. Who
   * is logged in here then logs in with the accounts of the file.
   */
  app.post('/api/move/in/replace', async (c) => {
    requireSuper(c);
    await isMe(c, said(c, 'x-mira-password'));
    const me = c.get('user').id;
    const moved = await takeIn(c);
    audit(me, 'move-in', null, `${moved.boards} ${moved.cards} ${moved.files}`);
    return c.json(moved);
  });

  /**
   * A backup, of this server's folder or of the one on another disk, in place of all there is now, which is backed up
   * first, as the next start puts it in place. Who is logged in then logs in as they could when it was made.
   */
  app.post('/api/backups/restore', async (c) => {
    requireSuper(c);
    const p = await body(c, z.object({ dir: z.string().max(500), name: z.string().max(100), password: z.string().max(200) }));
    if (!backups) throw fail(400, '이 서버는 백업하지 않습니다.');
    // Only from where the server backs up: not from any folder that the page names.
    if (!backups.status().some((place) => place.dir === p.dir)) throw fail(400, '그 백업 폴더가 없습니다. 목록을 다시 불러와 주세요.');
    await isMe(c, p.password);
    const me = get<{ email: string }>('SELECT email FROM users WHERE id = ?', c.get('user').id)!;
    try {
      const backup = stageRestore(dataDir, p.dir, p.name, me.email);
      if (onRestart) setTimeout(onRestart, 300).unref?.(); // after the answer has gone out
      return c.json({ at: backup.at, restarts: !!onRestart });
    } catch (e) {
      if (e instanceof RestoreError) throw fail(409, e.message);
      throw e;
    }
  });

  app.post('/api/move/out', async (c) => {
    requireSuper(c);
    const me = c.get('user');
    const p = await body(c, z.object({ password: z.string().max(200), passphrase: z.string().min(8).max(200) }));
    await isMe(c, p.password);
    try {
      outs.start(dataDir, me.id, p.passphrase, version, (m) => audit(me.id, 'move-out', null, `${m.boards} ${m.cards} ${m.files}`));
    } catch (e) {
      if (e instanceof MoveError) throw fail(409, e.message);
      throw e;
    }
    return c.json(outs.state(me.id), 202);
  });

  app.get('/api/move/out', (c) => {
    requireSuper(c);
    return c.json(outs.state(c.get('user').id));
  });

  /** A plain link, so that the browser downloads it as it does any file, however large. */
  app.get('/api/move/out/:token', (c) => {
    requireSuper(c);
    const made = outs.get(c.req.param('token'), c.get('user').id);
    if (!made) throw fail(404, '내려받을 수 있는 시간이 지났습니다. 이사용 파일을 다시 만들어 주세요.');
    return new Response(Readable.toWeb(createReadStream(made.path)) as unknown as BodyInit, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(made.size),
        'content-disposition': `attachment; filename="${made.name}"`,
        'cache-control': 'no-store',
      },
    });
  });

  app.get('/api/move', (c) => {
    requireSuper(c);
    const value = get<{ value: string }>("SELECT value FROM settings WHERE key = 'movedIn'")?.value;
    return c.json<{ movedIn: MoveNotice | null }>({ movedIn: value ? (JSON.parse(value) as MoveNotice) : null });
  });

  app.delete('/api/move', (c) => {
    requireSuper(c);
    run("DELETE FROM settings WHERE key = 'movedIn'");
    return c.json({ ok: true });
  });
}
