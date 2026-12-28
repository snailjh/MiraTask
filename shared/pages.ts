import type { RichNode } from './richText.ts';
import type { Card } from './types.ts';

type Page = Pick<Card, 'id' | 'pageParentId' | 'pagePosition' | 'title'>;

/** The pages under each one, in their order; the top ones under null. A page whose parent is gone is at the top. */
export function pagesUnder<T extends Page>(pages: T[]): Map<number | null, T[]> {
  const ids = new Set(pages.map((p) => p.id));
  const under = new Map<number | null, T[]>();
  for (const p of pages) {
    const parent = p.pageParentId != null && ids.has(p.pageParentId) ? p.pageParentId : null;
    under.set(parent, [...(under.get(parent) ?? []), p]);
  }
  for (const list of under.values()) list.sort((a, b) => (a.pagePosition ?? 0) - (b.pagePosition ?? 0) || a.id - b.id);
  return under;
}

/** The pages above one, from the top down, without it. */
export function pagesAbove<T extends Page>(pages: T[], id: number): T[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const above: T[] = [];
  for (let at = byId.get(id); at?.pageParentId != null && byId.has(at.pageParentId) && above.length < pages.length; ) {
    at = byId.get(at.pageParentId)!;
    above.unshift(at);
  }
  return above;
}

/** Whether `id` is `of` or one of the pages under it, where `of` may not be put. */
export function isWithin(pages: Page[], id: number, of: number): boolean {
  return id === of || pagesAbove(pages, id).some((p) => p.id === of);
}

/** The pages in the order of the tree, each with how deep it is, leaving out what is under the folded ones. */
export function treeOrder<T extends Page>(pages: T[], folded: Set<number> = new Set()): { page: T; depth: number }[] {
  const under = pagesUnder(pages);
  const out: { page: T; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const page of under.get(parent) ?? []) {
      out.push({ page, depth });
      if (!folded.has(page.id)) walk(page.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** The headings of a body, in order, for its table of contents. */
export function headingsOf(doc: RichNode | null | undefined): { level: number; text: string }[] {
  const found: { level: number; text: string }[] = [];
  const textOf = (n: RichNode): string => n.text ?? (n.content ?? []).map(textOf).join('');
  const walk = (n: RichNode) => {
    if (n.type === 'heading') {
      const text = textOf(n).trim();
      if (text) found.push({ level: Number(n.attrs?.level ?? 1), text });
      return;
    }
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return found;
}

/** A body of headings with an empty line under each, to be filled in. */
export function outline(headings: string[]): RichNode {
  return {
    type: 'doc',
    content: headings.flatMap((text) => [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] },
      { type: 'paragraph' },
    ]),
  };
}
