// Picking whole blocks and replacing them, after LiveNote (reference-units.js, command-target.js).
// A block is anything at the top level of the body. In a list, each of its items is one.
import { Fragment, type Node } from '@tiptap/pm/model';
import { NodeSelection, type Selection, type Transaction } from '@tiptap/pm/state';

export interface Range {
  from: number;
  to: number;
}
export interface Block extends Range {
  node: Node;
}
/** What a request is about: some text within a block, or whole blocks. */
export interface Reference {
  isBlocks: boolean;
  ranges: Range[];
}

const LISTS = ['bulletList', 'orderedList', 'taskList'];
const isList = (node: Node) => LISTS.includes(node.type.name);
const overlaps = (a: Range, b: Range) => a.from < b.to && b.from < a.to;

/** Every block that can be picked: not the empty ones, and not a request itself. */
export function blocksOf(doc: Node, commands: Range[]): Block[] {
  const blocks: Block[] = [];
  const add = (node: Node, from: number) => {
    const block = { node, from, to: from + node.nodeSize };
    if (node.type.name === 'paragraph' && !node.content.size) return;
    const isRequest = commands.some(
      (c) => overlaps(block, c) && !doc.textBetween(from, c.from, ' ', ' ').trim() && !doc.textBetween(c.to, block.to, ' ', ' ').trim(),
    );
    if (!isRequest) blocks.push(block);
  };
  doc.forEach((node, offset) => {
    if (isList(node)) node.forEach((item, at) => add(item, offset + 1 + at));
    else add(node, offset);
  });
  return blocks;
}

/** A heading stands for everything up to the next heading of its level or above. */
export function sectionOf(blocks: Block[], index: number): Block[] {
  const { node } = blocks[index];
  if (node.type.name !== 'heading') return [blocks[index]];
  const next = blocks.findIndex((b, i) => i > index && b.node.type.name === 'heading' && b.node.attrs.level <= node.attrs.level);
  return blocks.slice(index, next < 0 ? undefined : next);
}

/** Text within one paragraph stays as it is. A selection across paragraphs means the blocks it touches. */
export function referTo(doc: Node, selection: Selection, commands: Range[]): Reference | null {
  const { $from, $to, from, to } = selection;
  if ($from.sameParent($to) && $from.parent.inlineContent) return { isBlocks: false, ranges: [{ from, to }] };
  const ranges = blocksOf(doc, commands)
    // Selecting a whole line often ends at the very start of the next one.
    .filter((b) => overlaps(b, selection) && (selection instanceof NodeSelection || b.node.isAtom || doc.textBetween(Math.max(b.from, from), Math.min(b.to, to), ' ', ' ').trim()))
    .map(({ from, to }) => ({ from, to }));
  return ranges.length ? { isBlocks: true, ranges } : null;
}

/** Keeps track of picked blocks while the text around and inside them changes. */
export function followBlocks(tr: Transaction, ranges: Range[], blocks: Block[]): Range[] {
  const followed = new Map<number, Range>();
  for (const range of ranges) {
    const now = { from: tr.mapping.map(range.from, 1), to: tr.mapping.map(range.to, -1) };
    const block = blocks.find((b) => overlaps(b, now));
    if (block) followed.set(block.from, { from: block.from, to: block.to });
  }
  return [...followed.values()].sort((a, b) => a.from - b.from);
}

/** The picked blocks on their own. Items of one list stay together in a list. */
export function pickedContent(doc: Node, ranges: Range[]): Fragment {
  const nodes: Node[] = [];
  let last: Node | null = null;
  for (const { from } of ranges) {
    const $from = doc.resolve(from);
    const node = $from.nodeAfter!;
    const list = $from.depth ? $from.parent : null;
    if (!list) nodes.push(node);
    else if (list !== last) nodes.push(list.copy(Fragment.from(node)));
    else {
      const open = nodes.pop()!;
      nodes.push(open.copy(open.content.addToEnd(node)));
    }
    last = list;
  }
  return Fragment.from(nodes);
}

/** When every item of a list is picked, that is the whole list. */
function wholeLists(doc: Node, ranges: Range[]): Range[] {
  const whole: Range[] = [];
  for (const range of ranges) {
    const $from = doc.resolve(range.from);
    if (!$from.depth) whole.push(range);
    else {
      const list = { from: $from.before(), to: $from.after() };
      const isWhole = ranges.filter((r) => overlaps(r, list)).length === $from.parent.childCount;
      if (!isWhole) whole.push(range);
      else if (whole.at(-1)?.from !== list.from) whole.push(list);
    }
  }
  return whole;
}

/** Where a line right below the reference goes. Below a list item means inside it, so the list stays in one piece. */
export function placeBelow(doc: Node, { isBlocks, ranges }: Reference): number {
  if (isBlocks) {
    const { to } = wholeLists(doc, ranges).at(-1)!;
    return doc.resolve(to).depth ? to - 1 : to;
  }
  const $to = doc.resolve(ranges[0].to);
  for (let depth = $to.depth - 1; depth > 0; depth--) {
    const name = $to.node(depth).type.name;
    if (name === 'listItem' || name === 'taskItem') return $to.after(depth + 1);
    if (name === 'table') break;
  }
  return $to.after(1);
}

export function removeBlocks(tr: Transaction, ranges: Range[]): Transaction {
  const targets = wholeLists(tr.doc, ranges);
  if (targets.filter((t) => !tr.doc.resolve(t.from).depth).length === tr.doc.childCount) {
    return tr.replaceWith(0, tr.doc.content.size, tr.doc.type.schema.node('paragraph'));
  }
  for (const { from, to } of targets.reverse()) tr.delete(from, to);
  return tr;
}

/** Puts `content` where the first picked block was and removes the others. Returns where it ends. */
export function replaceBlocks(tr: Transaction, ranges: Range[], content: Node[]): number {
  const [first, ...others] = wholeLists(tr.doc, ranges);
  for (const { from, to } of others.reverse()) tr.delete(from, to);

  const $from = tr.doc.resolve(first.from);
  const size = Fragment.from(content).size;
  if (!$from.depth) {
    tr.replaceWith(first.from, first.to, content);
    return first.from + size;
  }

  const list = $from.parent;
  const item = $from.nodeAfter!;
  const [only] = content;
  if (content.length === 1 && (only.type === list.type || only.type.name === 'paragraph')) {
    const items = only.type === list.type ? only.content : Fragment.from(item.copy(Fragment.from(only)));
    tr.replaceWith(first.from, first.to, items);
    return first.from + items.size;
  }

  // Something else than items: it goes between the two halves of the list.
  const index = $from.index();
  const items: Node[] = [];
  list.forEach((node) => void items.push(node));
  const head = index ? [list.copy(Fragment.from(items.slice(0, index)))] : [];
  const rest = items.slice(index + 1);
  // The items below keep their numbers.
  const attrs = list.type.name === 'orderedList' ? { ...list.attrs, start: (list.attrs.start ?? 1) + index + 1 } : list.attrs;
  const tail = rest.length ? [list.type.create(attrs, rest)] : [];
  const at = $from.before();
  tr.replaceWith(at, $from.after(), [...head, ...content, ...tail]);
  return at + (head[0]?.nodeSize ?? 0) + size;
}
