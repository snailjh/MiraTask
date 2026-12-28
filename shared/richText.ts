/** A card body as the editor stores it: a tree of paragraphs, lists, checklist items and text. */
export interface RichNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichNode[];
  text?: string;
}

/** Counts the checklist items anywhere in a body. */
export function countChecks(doc: RichNode | null): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const queue = doc ? [doc] : [];
  for (let node = queue.pop(); node; node = queue.pop()) {
    if (node.type === 'taskItem') {
      total++;
      if (node.attrs?.checked === true) done++;
    }
    if (Array.isArray(node.content)) queue.push(...node.content.filter((n) => n && typeof n === 'object'));
  }
  return { done, total };
}

/** The files whose pictures are in a body. */
export const picturesIn = (node: RichNode): string[] => [
  ...(node.type === 'image' && typeof node.attrs?.file === 'string' ? [node.attrs.file] : []),
  ...(Array.isArray(node.content) ? node.content.flatMap(picturesIn) : []),
];

/** The body without the picture of one file. */
export function withoutFile(doc: RichNode, file: string): RichNode | null {
  const strip = (node: RichNode): RichNode => {
    if (!Array.isArray(node.content)) return node;
    const content = node.content.filter((n) => !(n.type === 'image' && n.attrs?.file === file)).map(strip);
    // What held only the picture still needs something inside.
    return { ...node, content: content.length || !node.content.length ? content : [{ type: 'paragraph' }] };
  };
  const next = strip(doc);
  return next.content?.length === 1 && next.content[0].type === 'paragraph' && !next.content[0].content ? null : next;
}

/** The words of a body, one block per line, for searching. */
export function plainText(doc: RichNode | null): string {
  const lines: string[] = [];
  // A formula is its LaTeX, between dollar signs as it was written.
  const latexOf = (n: RichNode) => (n.attrs as { latex?: unknown } | undefined)?.latex;
  const visit = (node: RichNode) => {
    const children = Array.isArray(node.content) ? node.content.filter((n) => n && typeof n === 'object') : [];
    if (children.some((n) => typeof n.text === 'string' || n.type === 'inlineMath')) {
      lines.push(children.map((n) => n.text ?? (n.type === 'inlineMath' ? `$${latexOf(n) ?? ''}$` : ' ')).join(''));
    } else children.forEach((n) => (n.type === 'blockMath' ? lines.push(`$$${latexOf(n) ?? ''}$$`) : visit(n)));
  };
  if (doc) visit(doc);
  return lines.join('\n');
}

const paragraph = (text: string): RichNode => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });

/** Builds a body from plain text and separate checklist items, the way cards were stored at first. */
export function toRichText(text: string, checks: { text: string; done: boolean }[]): RichNode | null {
  const content = text.trim() ? text.split('\n').map(paragraph) : [];
  if (checks.length) {
    content.push({
      type: 'taskList',
      content: checks.map((c) => ({ type: 'taskItem', attrs: { checked: c.done }, content: [paragraph(c.text)] })),
    });
  }
  return content.length ? { type: 'doc', content } : null;
}
