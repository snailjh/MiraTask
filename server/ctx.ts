import type { Backups } from './backup.ts';
import type { Db } from './db.ts';
import type { LlmConfig } from './llm.ts';
import { makeAccess, type AccessTools } from './access.ts';
import { makeCore, type Core } from './core.ts';
import { makeReads, type Reads } from './reads.ts';
import { makeWork, type Work } from './work.ts';
import { Webhooks } from './webhooks.ts';

/** Everything the routes share. */
export type Ctx = Core & AccessTools & Reads & Work & { webhooks: Webhooks };

export function makeCtx(db: Db, filesDir: string, llm: LlmConfig, backups?: Backups): Ctx {
  const core = makeCore(db, filesDir, llm, backups);
  const known = { ...core, ...makeAccess(core), ...makeReads(core) };
  return { ...known, ...makeWork(known), webhooks: new Webhooks(core) };
}
