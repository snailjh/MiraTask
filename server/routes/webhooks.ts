import { randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { z } from 'zod';
import { type Webhook, WEBHOOK_EVENTS } from '../../shared/types.ts';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { BoardRow, WebhookRow } from '../rows.ts';
import { CLOSED_HOST, isClosedHost } from '../webhooks.ts';

/** At most so many to a board. */
const MAX_HOOKS = 10;
const url = z.string().trim().max(500).refine((s) => {
  try {
    return ['http:', 'https:'].includes(new URL(s).protocol);
  } catch {
    return false;
  }
}, 'http:// 또는 https://로 시작하는 주소를 넣어 주세요.');
const events = z.array(z.enum(WEBHOOK_EVENTS)).min(1, '알릴 일을 하나 이상 골라 주세요.').transform((e) => [...new Set(e)]);

/**
 * Webhooks: addresses told of what changes on a board. A 서브관리자 or 슈퍼관리자 who owns the board gives them, as they
 * send what is on it to wherever they point, inside the network too. Not with an API token.
 */
export function webhookRoutes(app: App, x: Ctx) {
  const { get, all, run, insert, now, body, audit, rowOf, openBoardRow, owns, requireAdmin, webhooks } = x;
  // Not with an API token, whatever the path looks like: one that got out would tell someone else of every change.
  const noToken = async (c: Context<Env>, next: () => Promise<void>) => {
    if (c.get('token')) throw fail(403, 'API 토큰으로는 할 수 없는 일입니다. 화면에서 해 주세요.');
    await next();
  };
  app.use('/api/boards/:id/webhooks', noToken);
  app.use('/api/boards/:id/webhooks/*', noToken);
  app.use('/api/webhooks/*', noToken);
  const toHook = (h: WebhookRow): Webhook => ({
    id: h.id, boardId: h.board_id, url: h.url, events: JSON.parse(h.events), createdBy: h.created_by, createdAt: h.created_at,
    sentAt: h.sent_at === null ? null : new Date(h.sent_at).toISOString(), status: h.status, error: h.error,
  });
  /** The board, when the user may give it webhooks. */
  const runs = (c: Context<Env>, board: BoardRow) => {
    requireAdmin(c);
    if (board.personal_of) throw fail(400, '개인 보드에는 웹훅을 걸 수 없습니다.');
    if (!owns(board, c.get('user').id)) throw fail(403, '웹훅은 보드 오너인 관리자만 관리할 수 있습니다.');
    return board;
  };
  const hookRow = (c: Context<Env>) => {
    const h = get<WebhookRow>('SELECT * FROM webhooks WHERE id = ?', Number(c.req.param('id')) || 0);
    if (!h) throw fail(404, '웹훅을 찾을 수 없습니다. 이미 지워졌을 수 있습니다.');
    runs(c, rowOf('boards', h.board_id)!);
    return h;
  };
  const hostOf = (s: string) => new URL(s).host;

  app.get('/api/boards/:id/webhooks', (c) => {
    const b = runs(c, openBoardRow(c));
    return c.json(all<WebhookRow>('SELECT * FROM webhooks WHERE board_id = ? ORDER BY id', b.id).map(toHook));
  });

  /** A new webhook, with its secret, shown this once. */
  app.post('/api/boards/:id/webhooks', async (c) => {
    const b = runs(c, openBoardRow(c));
    const p = await body(c, z.object({ url, events }));
    if (isClosedHost(p.url)) throw fail(400, CLOSED_HOST);
    if ((get('SELECT count(*) AS n FROM webhooks WHERE board_id = ?', b.id)!.n as number) >= MAX_HOOKS) throw fail(400, '웹훅은 보드마다 10개까지 걸 수 있습니다.');
    const secret = randomBytes(24).toString('base64url');
    const me = c.get('user').id;
    const id = insert('INSERT INTO webhooks (board_id, url, secret, events, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', b.id, p.url, secret, JSON.stringify(p.events), me, now());
    audit(me, 'webhook-add', null, `${b.name} · ${hostOf(p.url)}`);
    return c.json({ ...toHook(rowOf('webhooks', id)!), secret }, 201);
  });

  app.patch('/api/webhooks/:id', async (c) => {
    const h = hookRow(c);
    const p = await body(c, z.object({ url: url.optional(), events: events.optional() }));
    if (p.url && isClosedHost(p.url)) throw fail(400, CLOSED_HOST);
    run('UPDATE webhooks SET url = ?, events = ? WHERE id = ?', p.url ?? h.url, JSON.stringify(p.events ?? JSON.parse(h.events)), h.id);
    return c.json(toHook(rowOf('webhooks', h.id)!));
  });

  app.delete('/api/webhooks/:id', (c) => {
    const h = hookRow(c);
    run('DELETE FROM webhooks WHERE id = ?', h.id);
    audit(c.get('user').id, 'webhook-delete', null, `${rowOf('boards', h.board_id)!.name} · ${hostOf(h.url)}`);
    return c.json({ ok: true });
  });

  /** Sends it a ping at once, and says what came back. */
  app.post('/api/webhooks/:id/ping', async (c) => {
    const h = hookRow(c);
    const b = rowOf('boards', h.board_id)!;
    const me = c.get('user');
    const result = await webhooks.ping(h, { board: { id: b.id, name: b.name }, actor: { id: me.id, name: me.name } });
    return c.json({ ...toHook(rowOf('webhooks', h.id)!), ...result });
  });
}
