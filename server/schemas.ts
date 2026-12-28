import { z } from 'zod';
import { MAX_DAYS, MAX_STEPS } from '../shared/process.ts';
import type { RichNode } from '../shared/richText.ts';
import { PRIORITIES } from '../shared/types.ts';

/** What requests may hold. */
export const text = (max: number) => z.string().trim().min(1).max(max);
export const email = z.string().trim().toLowerCase().pipe(z.email());
export const password = z.string().min(8).max(200);
export const neighbor = z.number().int().nullish();

export const account = z.object({ name: text(40), email, password });
export const richText = z.custom<RichNode>((v) => (v as RichNode | null)?.type === 'doc');
export const cardPatch = z.object({
  title: text(300).optional(),
  description: richText.nullish(),
  priority: z.enum(PRIORITIES).optional(),
  dueDate: z.iso.date().nullish(),
  startDate: z.iso.date().nullish(),
  /** When a step of a process is to begin. */
  dueFrom: z.iso.date().optional(),
  assigneeId: z.number().int().nullish(),
  labelIds: z.array(z.number().int()).max(50).optional(),
  parentId: z.number().int().nullish(),
  /**
   * The body is what a page written by many at once has come to, in the shared state of this session, which it
   * keeps. One from a session that is over is turned away, so that it does not write over what came since.
   */
  collab: z.string().min(1).max(64).optional(),
});

export const step = z.object({
  id: z.number().int().positive(),
  title: text(200),
  note: z.string().max(5000),
  assigneeId: z.number().int().nullable(),
  days: z.number().int().min(1).max(MAX_DAYS),
  after: z.array(z.number().int()).max(MAX_STEPS),
  together: z.array(z.number().int()).max(MAX_STEPS).optional(),
  /** Working days it begins after what it waits for, as its bar was dragged on the time line of the template. */
  lag: z.number().int().min(0).max(MAX_DAYS).optional(),
});
export const steps = z.array(step).max(MAX_STEPS);
export const processChange = z.object({
  steps: z.array(step.partial().extend({
    id: z.number().int(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    start: z.iso.date().optional(),
  })).max(MAX_STEPS),
  remove: z.array(z.number().int()).max(MAX_STEPS).default([]),
});

export const aiRequest = z.object({
  system: z.string().max(10_000),
  prompt: z.string().min(1).max(60_000),
  deep: z.boolean().default(false),
  /** The part of the AI that asks, which is refused while the 슈퍼관리자 has it off: always said, so none goes unchecked. */
  feature: z.enum(['summaries', 'writing', 'process', 'reportDrafts']),
});
