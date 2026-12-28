import type { RichNode } from '../../shared/richText.ts';

// Cells copied as plain text, one row a line and a tab between cells, made into a table when pasted. Excel and Hangul
// give a table as HTML too, which the editor reads as it is; some ways of copying, as from a remote desktop, give
// only this text.

/**
 * The rows of a text with a tab between cells, or null when it is no table: at least two rows of two cells, each row
 * with as many. A cell in quotes may have line breaks and tabs in it, and "" for a quote, as Excel writes it.
 */
export function rowsOfTabs(text: string): string[][] | null {
  if (!text.includes('\t')) return null;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  const source = text.replace(/\r\n?/g, '\n');
  while (i < source.length) {
    if (cell === '' && source[i] === '"') {
      // Quoted: up to the quote that is not doubled.
      let j = i + 1;
      let value = '';
      while (j < source.length) {
        if (source[j] === '"' && source[j + 1] === '"') { value += '"'; j += 2; continue; }
        if (source[j] === '"') break;
        value += source[j++];
      }
      const after = source[j + 1];
      if (j < source.length && (after === undefined || after === '\t' || after === '\n')) {
        cell = value;
        i = j + 1;
        continue;
      }
    }
    const ch = source[i++];
    if (ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  while (rows.length && rows.at(-1)!.every((c) => c === '')) rows.pop();
  const width = rows[0]?.length ?? 0;
  if (rows.length < 2 || width < 2 || rows.some((r) => r.length !== width)) return null;
  // Lines put in by tabs, as code is, and not cells.
  if (rows.every((r) => r[0] === '')) return null;
  return rows;
}

const escape = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** The rows as a table of HTML, a paragraph a line in each cell, as the editor reads a pasted table. */
export const htmlOfRows = (rows: string[][]) =>
  `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c.split('\n').map((line) => `<p>${escape(line)}</p>`).join('')}</td>`).join('')}</tr>`).join('')}</table>`;

/** A pasted table fits the page, as one made here does, and not the widths of its columns where it was copied from. */
export function withoutWidths(node: RichNode): RichNode {
  const isCell = node.type === 'tableCell' || node.type === 'tableHeader';
  return {
    ...node,
    ...(isCell && node.attrs && { attrs: { ...node.attrs, colwidth: null } }),
    ...(node.content && { content: node.content.map(withoutWidths) }),
  };
}
