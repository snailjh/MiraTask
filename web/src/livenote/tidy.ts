// What 본문 정리 does besides asking the model: it keeps the pictures, which the model cannot see, makes charts from
// the numbers in tables itself, which a small model gets wrong, and says which parts are worth a diagram.
import { Fragment, type Node, type Schema } from '@tiptap/pm/model';
import { numbersIn } from './chart.ts';

const MAX_CHARTS = 2;
const MAX_DIAGRAMS = 2;
const MIN_ROWS = 3;
const MAX_ROWS = 24;
const MAX_SERIES = 6;

const PICTURE = /\[그림 (\d+)(?::[^\]]*)?\]/g;

/** The body for the model, where each picture is a line of its own that it is told to leave alone. */
export function withoutPictures(doc: Node): { doc: Node; pictures: Node[] } {
  const pictures: Node[] = [];
  const { schema } = doc.type;
  const swap = (node: Node): Node => {
    if (node.type.name === 'image') {
      pictures.push(node);
      return schema.node('paragraph', null, schema.text(`[그림 ${pictures.length}]`));
    }
    if (node.isLeaf || node.isTextblock) return node;
    const children: Node[] = [];
    node.forEach((child) => void children.push(swap(child)));
    return node.copy(Fragment.from(children));
  };
  return { doc: swap(doc), pictures };
}

/** Puts the pictures back where the answer mentions them. Those it left out go at the end, so that none is lost. */
export function withPictures(blocks: Node[], pictures: Node[], schema: Schema): Node[] {
  if (!pictures.length) return blocks;
  const placed = new Set<number>();
  const out: Node[] = [];
  for (const block of blocks) {
    const text = block.textContent;
    const found = [...text.matchAll(PICTURE)].map((m) => Number(m[1]) - 1).filter((i) => pictures[i] && !placed.has(i));
    if (!found.length || !block.isTextblock) {
      out.push(block);
      continue;
    }
    const rest = text.replace(PICTURE, '').trim();
    if (rest) out.push(withoutText(block, PICTURE));
    for (const i of found) {
      placed.add(i);
      out.push(pictures[i]);
    }
  }
  const left = pictures.filter((_, i) => !placed.has(i));
  return [...out, ...left].length ? [...out, ...left] : [schema.node('paragraph')];
}

/** A text block with the parts that match taken out of its text, its marks kept. */
function withoutText(block: Node, pattern: RegExp): Node {
  const parts: Node[] = [];
  block.forEach((child) => {
    if (!child.isText) return void parts.push(child);
    const text = child.text!.replace(pattern, '');
    if (text) parts.push(child.type.schema.text(text, child.marks));
  });
  return block.copy(Fragment.from(parts));
}

/** Headings begin at ## and go down to ####, however many hashes the model used. */
export function levelHeadings(markdown: string): string {
  let inCode = false;
  const levels: number[] = [];
  const lines = markdown.split('\n');
  for (const line of lines) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    const marks = !inCode && /^(#+) /.exec(line);
    if (marks) levels.push(marks[1].length);
  }
  if (!levels.length) return markdown;
  const shift = 2 - Math.min(...levels);
  inCode = false;
  return lines
    .map((line) => {
      if (/^\s*```/.test(line)) inCode = !inCode;
      if (inCode) return line;
      return line.replace(/^(#+) /, (_, marks: string) => `${'#'.repeat(Math.min(4, Math.max(2, marks.length + shift)))} `);
    })
    .join('\n');
}

const words = (text: string) => new Set(text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean));

/** A first heading that only says the card's title again is left out. What it adds to the title stays as a line. */
export function withoutTitle(markdown: string, title: string): string {
  const m = /^\s*#+ +(.+)\n?/.exec(markdown);
  if (!m || !title.trim()) return markdown;
  const heading = m[1].trim();
  const own = words(title);
  const said = [...words(heading)];
  if (said.filter((w) => own.has(w)).length < Math.max(1, own.size * 0.6)) return markdown;
  const rest = markdown.slice(m[0].length).replace(/^\s*\n/, '');
  if (said.every((w) => own.has(w))) return rest;
  // "제목 (회의 메모 9/30)": the part in brackets, or else what is left over.
  const bracket = /[(（]([^)）]+)[)）]\s*$/.exec(heading)?.[1]?.trim();
  const escaped = title.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = bracket ?? heading.replace(new RegExp(escaped, 'g'), '').replace(/^[\s\-–—:·]+|[\s\-–—:·]+$/g, '');
  return line ? `${line}\n\n${rest}` : rest;
}

/** The numbers the body had that the tidied one lost. */
export function lostNumbers(before: string, after: string): number[] {
  const kept = new Set(numbersIn(after));
  return [...new Set(numbersIn(before).filter((n) => !kept.has(n)))];
}

// ---- Charts, made from tables ----

const cellsOf = (row: Node) => {
  const cells: string[] = [];
  row.forEach((cell) => void cells.push(cell.textContent.trim()));
  return cells;
};

/** "320만원" → 320 and 만원, "1,200원" → 1200 and 원, "3.2%" → 3.2 and %. Null for a cell with more than a number in it. */
function numberOf(cell: string): { value: number; unit: string } | null {
  const m = /^([-+]?\d+(?:\.\d+)?)\s*([^\d\s]{0,4})$/.exec(cell.replace(/(\d),(?=\d{3})/g, '$1'));
  return m ? { value: Number(m[1]), unit: m[2] } : null;
}

const TIME = /^(?:\d{1,4}\s*(?:년|월|분기|주|주차|일|차)|(?:19|20)\d\d(?:[-./]\d{1,2})?|Q[1-4]|\d{1,2}\s*[/.]\s*\d{1,2}|[1-4]분기|(?:상|하)반기|월|화|수|목|금|토|일)(?:요일)?$/i;

interface Series {
  label: string;
  data: number[];
  unit: string;
}

/** The series of a table read one way: names down its first column, numbers in the columns beside. */
function seriesOf(header: string[], rows: string[][]): { labels: string[]; series: Series[] } {
  const labels = rows.map((r) => r[0]);
  const series: Series[] = [];
  for (let c = 1; c < header.length; c++) {
    const cells = rows.map((r) => numberOf(r[c] ?? ''));
    if (cells.every((x) => x) && new Set(cells.map((x) => x!.unit)).size === 1) {
      series.push({ label: header[c] || `${c}열`, data: cells.map((x) => x!.value), unit: cells[0]!.unit });
    }
  }
  return { labels, series };
}

/** A chart of the numbers in a table, as the JSON of a ```chart block. Null when it has too few of them to chart. */
export function chartOf(table: Node, heading: string): string | null {
  const grid: string[][] = [];
  table.forEach((row) => void grid.push(cellsOf(row)));
  const [header, ...rows] = grid;
  if (!header || rows.length < 1) return null;
  // Either names go down the side and the numbers of each kind down a column, or the other way round.
  const down = seriesOf(header, rows);
  const across = seriesOf(
    [header[0], ...rows.map((r) => r[0])],
    header.slice(1).map((name, c) => [name, ...rows.map((r) => r[c + 1] ?? '')]),
  );
  const timeLike = (labels: string[]) => labels.filter((l) => TIME.test(l)).length;
  const pick = [down, across]
    .filter((s) => s.series.length && s.labels.length >= MIN_ROWS && s.labels.length <= MAX_ROWS && s.labels.every((l) => l))
    .sort((a, b) => timeLike(b.labels) - timeLike(a.labels) || b.series.length - a.series.length)[0];
  if (!pick) return null;
  // Series of one unit only: 만원 and 건 on one axis would say nothing.
  const units = new Map<string, Series[]>();
  for (const s of pick.series) units.set(s.unit, [...(units.get(s.unit) ?? []), s]);
  const chosen = [...units.values()].sort((a, b) => b.length - a.length)[0].slice(0, MAX_SERIES);
  const unit = chosen[0].unit;
  const isTime = timeLike(pick.labels) === pick.labels.length;
  const total = chosen[0].data.reduce((n, v) => n + v, 0);
  const isShare = unit === '%' && chosen.length === 1 && Math.abs(total - 100) <= 1 && chosen[0].data.every((v) => v >= 0);
  const type = isTime ? 'line' : isShare ? 'pie' : 'bar';
  const title = (heading || (chosen.length === 1 ? chosen[0].label : header[0])).slice(0, 200);
  return JSON.stringify({ type, title, unit: unit.slice(0, 30), labels: pick.labels.map((l) => l.slice(0, 80)), datasets: chosen.map((s) => ({ label: s.label.slice(0, 80), data: s.data })) });
}

// ---- Diagrams, for procedures that branch ----

/** Words that say what happens when, which a list of steps alone does not. */
const BRANCH = /반려|아니면|않으면|안 되면|실패하면|성공하면|승인되면|승인 시|통과하면|분기|다시 .{0,10}(?:으로|로)|되돌아/;

/** Whether a block describes steps that go one way or another, which a flowchart shows better than words. */
export function isProcedure(block: Node): boolean {
  const text = block.textContent;
  if (!BRANCH.test(text)) return false;
  const name = block.type.name;
  if (name === 'orderedList' || name === 'bulletList') return block.childCount >= 3 || (text.match(/→/g)?.length ?? 0) >= 2;
  return name === 'paragraph' && (text.match(/→/g)?.length ?? 0) >= 3;
}

export interface Extra {
  kind: 'chart' | 'diagram';
  /** Where in the list of blocks it goes after. */
  after: number;
  /** For a chart, its JSON; for a diagram, the part to draw. */
  source: Node[];
  chart?: string;
}

/** The charts and diagrams that the tidied body calls for. */
export function extrasOf(blocks: Node[]): Extra[] {
  const extras: Extra[] = [];
  let heading = '';
  let headingAt = -1;
  let charts = 0;
  let diagrams = 0;
  blocks.forEach((block, i) => {
    const name = block.type.name;
    if (name === 'heading') [heading, headingAt] = [block.textContent.trim(), i];
    const next = blocks[i + 1];
    const isDrawn = next?.type.name === 'codeBlock' && ['chart', 'mermaid'].includes(next.attrs.language);
    if (isDrawn) return;
    if (name === 'table' && charts < MAX_CHARTS) {
      const chart = chartOf(block, heading);
      if (chart) {
        charts++;
        extras.push({ kind: 'chart', after: i, source: [block], chart });
      }
    } else if (diagrams < MAX_DIAGRAMS && isProcedure(block)) {
      diagrams++;
      // With its heading, which often names what the steps are for.
      const titled = headingAt >= 0 && headingAt === i - 1 ? [blocks[headingAt], block] : [block];
      extras.push({ kind: 'diagram', after: i, source: titled });
    }
  });
  return extras;
}

/** Small models write arrows and signs as TeX, which the body would show as it is. */
const TEX: Record<string, string> = { rightarrow: '→', to: '→', leftarrow: '←', Rightarrow: '⇒', times: '×', cdot: '·', sim: '~', approx: '≈', le: '≤', ge: '≥', leq: '≤', geq: '≥', pm: '±' };
export const plainSymbols = (text: string) => text.replace(/\$\s*\\([a-zA-Z]+)\s*\$/g, (all, name: string) => TEX[name] ?? all);
