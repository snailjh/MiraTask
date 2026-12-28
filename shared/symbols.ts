import type { RichNode } from './richText.ts';

const SYMBOLS: Record<string, string> = {
  rightarrow: '→', to: '→', longrightarrow: '→', leftarrow: '←', gets: '←', longleftarrow: '←', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓',
  Rightarrow: '⇒', implies: '⇒', Longrightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦',
  times: '×', div: '÷', pm: '±', cdot: '·', bullet: '•', ast: '*', circ: '°', degree: '°',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', sim: '~', equiv: '≡', ll: '≪', gg: '≫',
  infty: '∞', sum: '∑', sqrt: '√', checkmark: '✓', star: '★', triangle: '△', square: '□', in: '∈', cup: '∪', cap: '∩', land: '∧', lor: '∨', neg: '¬',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', Sigma: 'Σ', omega: 'ω', Omega: 'Ω',
  ldots: '…', dots: '…', cdots: '…', quad: ' ', qquad: ' ', '%': '%', '$': '$', '&': '&', '#': '#', _: '_', ',': ' ', ';': ' ', ' ': ' ',
};

/**
 * Language models like to write an arrow as `$\rightarrow$`, the way formulas are written in LaTeX.
 * Puts the character itself in its place. What is more than plain symbols, such as a fraction, stays as it is written.
 */
export function withSymbols(text: string): string {
  if (!text.includes('\\')) return text;
  return text.replace(/\$\$([^$\n]+)\$\$|\$((?:\\\$|[^$\n])+)\$|\\\(([^\n]+?)\\\)/g, (whole, a?: string, b?: string, c?: string) => {
    const formula = (a ?? b ?? c)!;
    if (!formula.includes('\\')) return whole; // two prices, for example
    const read = formula
      .replace(/\\(?:text|textbf|mathrm|mathbf)\{([^{}]*)\}/g, '$1')
      .replace(/\\([A-Za-z]+|[^A-Za-z])/g, (command, name: string) => (Object.hasOwn(SYMBOLS, name) ? SYMBOLS[name] : command));
    return !read.trim() || /[\\{}^]/.test(read) ? whole : read.trim();
  });
}

/**
 * Whether what stands between dollar signs is a formula, to be drawn as one. Between single ones it has to look like
 * TeX, so that two prices in a line stay text; between double ones anything but a number is.
 */
export const isFormula = (latex: string, isDouble: boolean) =>
  /[\\^_{}]/.test(latex) || (isDouble && /\S/.test(latex) && !/^\s*[\d.,]+\s*$/.test(latex));

const FORMULA = /\$\$([^$]+?)\$\$|\$((?:\\\$|[^$\n])+?)\$/g;
const isCode = (node: RichNode) => !!(node as { marks?: { type: string }[] }).marks?.some((m) => m.type === 'code');

/** A text with formulas in it, as text and math to be drawn. What it is marked with stays on the text around them. */
function withFormulas(node: RichNode): RichNode[] {
  const text = node.text!;
  if (!text.includes('$')) return [node];
  const parts: RichNode[] = [];
  let last = 0;
  for (const m of text.matchAll(FORMULA)) {
    const latex = (m[1] ?? m[2]).trim();
    if (!isFormula(latex, m[1] !== undefined)) continue;
    if (m.index > last) parts.push({ ...node, text: text.slice(last, m.index) });
    parts.push({ type: 'inlineMath', attrs: { latex } });
    last = m.index + m[0].length;
  }
  if (!parts.length) return [node];
  if (last < text.length) parts.push({ ...node, text: text.slice(last) });
  return parts;
}

/** A paragraph that is a formula alone, as `$$…$$`, drawn as a block of its own. */
function formulaBlockOf(node: RichNode): RichNode | null {
  const only = Array.isArray(node.content) && node.content.length === 1 ? node.content[0] : null;
  if (!only || only.type !== 'text' || isCode(only)) return null;
  const m = /^\s*\$\$([^$]+)\$\$\s*$/.exec(only.text ?? '');
  return m && isFormula(m[1].trim(), true) ? { type: 'blockMath', attrs: { latex: m[1].trim() } } : null;
}

/**
 * The same for a body, except in code; and the formulas in it, as LaTeX between dollar signs, as math that is drawn.
 * A paragraph that is a formula alone becomes a block of its own where the body may have one, at its top level.
 */
export function bodyWithSymbols(node: RichNode, isTop = true): RichNode {
  if (node.type === 'codeBlock') return node;
  if (node.text !== undefined) return isCode(node) ? node : { ...node, text: withSymbols(node.text) };
  if (!Array.isArray(node.content)) return node;
  const content = node.content.flatMap((child): RichNode[] => {
    const block = isTop && node.type === 'doc' && child.type === 'paragraph' ? formulaBlockOf(child) : null;
    if (block) return [block];
    const done = bodyWithSymbols(child, false);
    return done.text !== undefined && !isCode(done) ? withFormulas(done) : [done];
  });
  return { ...node, content };
}
