import { z } from 'zod';
import { MISSIONS } from '../../shared/tutorial.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { makeTutorial } from '../tutorial.ts';

/** The tutorial of who is new: where they are with it, starting it again or putting it off, and what is done by pressing. */
export function tutorialRoutes(app: App, x: Ctx) {
  const { emit, body } = x;
  const tutorial = makeTutorial(x);

  app.get('/api/tutorial', (c) => {
    tutorial.ensure(c.get('user').id);
    return c.json(tutorial.check(c.get('user').id));
  });

  app.put('/api/tutorial', async (c) => {
    const me = c.get('user').id;
    const { state } = await body(c, z.object({ state: z.enum(['on', 'later']) }));
    if (state === 'on') tutorial.start(me);
    else tutorial.putOff(me);
    emit({ type: 'boards' });
    return c.json(tutorial.check(me));
  });

  /** A mission that leaves nothing behind: the page says it was done. */
  app.post('/api/tutorial/missions/:key', (c) => {
    const me = c.get('user').id;
    const m = MISSIONS.find((m) => m.key === c.req.param('key'));
    if (!m?.byClick) throw fail(400, '그런 미션은 없습니다.');
    const boardId = tutorial.boardOf(me);
    const done = tutorial.finish(me, m.key);
    if (done === 'all') tutorial.ended(boardId);
    else if (done && boardId !== null) emit({ type: 'board', boardId });
    return c.json(tutorial.check(me));
  });
}
