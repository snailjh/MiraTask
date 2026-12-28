import { createReadStream, existsSync } from 'node:fs';
import type { ReadableStream } from 'node:stream/web';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { MoveNotice } from '../../shared/types.ts';
import { Throttle, verifyPassword } from '../auth.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { MoveError, MoveOuts, movingIn, receive } from '../move.ts';

/** Called once all that came in has been checked, for the server to start again and put it in place. */
export type OnMoveIn = () => void;

const WAITING = '다른 서버에서 가져온 자료를 넣는 중입니다. 잠시 뒤에 다시 시도해 주세요.';

/**
 * A new server, before anyone has set it up, takes in all of another one. Before the login: there is nobody yet to
 * log in. It is the same as setting the server up, which anyone who comes first may do.
 */
export function moveInRoute(app: App, x: Ctx, dataDir: string, version: string, onMoveIn?: OnMoveIn) {
  let isBusy = false;
  const isWaiting = () => isBusy || existsSync(movingIn(dataDir));
  app.use('/api/setup', async (_c, next) => {
    if (isWaiting()) throw fail(409, WAITING);
    await next();
  });
  app.post('/api/move/in', async (c) => {
    if (x.get('SELECT 1 FROM users LIMIT 1')) throw fail(409, '이미 쓰고 있는 서버에는 웹에서 가져올 수 없습니다. 서버를 멈추고 npm run move-in 명령을 쓰세요.');
    if (isWaiting()) throw fail(409, WAITING);
    let passphrase: string;
    try {
      passphrase = decodeURIComponent(c.req.header('x-mira-passphrase') ?? '');
    } catch {
      passphrase = '';
    }
    if (!passphrase) throw fail(400, '파일 암호를 입력해 주세요.');
    isBusy = true;
    try {
      const body = c.req.raw.body ? Readable.fromWeb(c.req.raw.body as ReadableStream) : Readable.from([]);
      const manifest = await receive(dataDir, body, passphrase);
      // After the answer has gone out.
      if (onMoveIn) setTimeout(onMoveIn, 300).unref?.();
      const { kind: _, format: __, ...said } = manifest;
      return c.json({ ...said, restarts: !!onMoveIn, now: version });
    } catch (e) {
      if (e instanceof MoveError) throw fail(400, e.message);
      throw e;
    } finally {
      isBusy = false;
    }
  });
}

/** The 슈퍼관리자 makes the file that the new server takes in, and sees what came over when this one was moved in. */
export function moveOutRoutes(app: App, x: Ctx, dataDir: string, version: string) {
  const { requireSuper, body, audit, get, run } = x;
  const outs = new MoveOuts(dataDir);
  const throttle = new Throttle(5, 15 * 60_000);

  app.post('/api/move/out', async (c) => {
    requireSuper(c);
    const me = c.get('user');
    const p = await body(c, z.object({ password: z.string().max(200), passphrase: z.string().min(8).max(200) }));
    const key = `move ${me.id}`;
    if (throttle.blocked(key)) throw fail(429, '비밀번호를 너무 많이 틀렸습니다. 15분 뒤에 다시 시도해 주세요.');
    const { password_hash } = get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', me.id)!;
    if (!(await verifyPassword(p.password, password_hash))) {
      throttle.fail(key);
      throw fail(400, '내 비밀번호가 맞지 않습니다.');
    }
    throttle.clear(key);
    try {
      const made = await outs.make(dataDir, me.id, p.passphrase, version);
      audit(me.id, 'move-out', null, `${made.manifest.boards} ${made.manifest.cards} ${made.manifest.files}`);
      const { kind: _, format: __, ...said } = made.manifest;
      return c.json({ token: made.token, name: made.name, size: made.size, ...said });
    } catch (e) {
      if (e instanceof MoveError) throw fail(409, e.message);
      throw e;
    }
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
