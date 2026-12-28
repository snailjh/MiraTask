// The model reads and writes Markdown; the editor keeps a tree.
import { MarkdownManager } from '@tiptap/markdown';
import type { Node, Schema } from '@tiptap/pm/model';
import type { RichNode } from '../../../shared/richText.ts';
import { isFormula, withSymbols } from '../../../shared/symbols.ts';
import { SUBTYPES, type Directive } from './commands.ts';
import { bodyExtensions } from './extensions.ts';
import { allowsChecklist } from './prompts.ts';

const manager = new MarkdownManager({ extensions: bodyExtensions });

export const toMarkdown = (doc: Node) =>
  manager.serialize(doc.toJSON()).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const DIAGRAM_START = new RegExp(`^(?:graph|${SUBTYPES.diagram.map((s) => s.type).join('|')})\\b`);
const codeBlock = (language: string, text: string): RichNode => ({
  type: 'codeBlock',
  attrs: { language },
  content: text ? [{ type: 'text', text }] : [],
});

/** Models often wrap or decorate what was asked for. This keeps the part that matters. */
function tidy(answer: string, directive: Directive): string | RichNode {
  const { kind } = directive;
  const isPlain = !allowsChecklist(directive);
  const text = answer
    .replace(/^\s*<think>[\s\S]*?(?:<\/think>|$)/, '')
    .replace(/\[\[(?:커서|선택 시작|선택 끝)\]\]/g, '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (kind === 'chart' || kind === 'diagram') {
    const fence = /```[ \t]*[\w-]*[ \t]*\n([\s\S]*?)(?:\n[ \t]*```|$)/.exec(text);
    const code = (fence ? fence[1] : text).trim();
    if (kind === 'chart' && code.startsWith('{')) return codeBlock('chart', code);
    if (kind === 'diagram' && (fence || DIAGRAM_START.test(code))) return codeBlock('mermaid', code);
    return text; // most likely an explanation of what is missing
  }

  const whole = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)(?:\n```)?$/.exec(text);
  const inner = whole && !whole[1].includes('\n```') ? whole[1] : text;
  let inCode = false;
  return inner
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) inCode = !inCode;
      if (inCode) return line;
      line = withSymbols(line);
      // Card bodies have three levels of headings, from ## down.
      if (/^#+ /.test(line)) return line.replace(/^#+/, (marks) => '#'.repeat(Math.min(4, Math.max(2, marks.length))));
      const check = /^(\s*)(?:(?:[-*+]|\d+[.)])\s+)?\[([ xX])\]\s*(.*)$/.exec(line);
      if (check && isPlain) return line.replace(/^(\s*)((?:[-*+]|\d+[.)])\s+)?\[[ xX]\]\s*/, (_, indent, marker) => indent + (marker ?? '- '));
      if (check) return `${check[1]}- [${check[2]}] ${check[3]}`;
      return kind === 'check' ? line.replace(/^(\s*)(?:[-*+]|\d+[.)])\s+/, '$1- [ ] ') : line;
    })
    .join('\n');
}

const marksOf = (n: RichNode) => JSON.stringify((n as { marks?: unknown }).marks ?? null);

/** Markdown reads anything between two dollar signs as a formula; what is no TeX, such as two prices, is text again. */
function withoutFalseFormulas(node: RichNode): RichNode {
  if (!Array.isArray(node.content)) return node;
  const content = node.content.map((n): RichNode => {
    const latex = (n.attrs as { latex?: string } | undefined)?.latex ?? '';
    return n.type === 'inlineMath' && !isFormula(latex, false) ? { type: 'text', text: `$${latex}$` } : withoutFalseFormulas(n);
  });
  // Text next to text that was a formula is one piece again, as the editor keeps it.
  const joined = content.reduce<RichNode[]>((all, n) => {
    const before = all.at(-1);
    if (before?.type === 'text' && n.type === 'text' && marksOf(before) === marksOf(n)) all[all.length - 1] = { ...before, text: before.text! + n.text! };
    else all.push(n);
    return all;
  }, []);
  return { ...node, content: joined };
}

/** Turns an answer, finished or not, into blocks the editor accepts. */
export function toBlocks(answer: string, directive: Directive, schema: Schema): Node[] {
  const tidied = tidy(answer, directive);
  if (typeof tidied !== 'string') return [schema.nodeFromJSON(tidied)];
  if (!tidied.trim()) return [];
  try {
    const doc = schema.nodeFromJSON(withoutFalseFormulas(manager.parse(tidied) as RichNode));
    doc.check();
    const blocks: Node[] = [];
    doc.forEach((block) => void blocks.push(block));
    if (doc.textContent.trim() || blocks.some((b) => b.isAtom)) return blocks;
  } catch {
    // Markdown the editor has no place for: keep the words.
  }
  return tidied
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => schema.node('paragraph', null, schema.text(line)));
}
