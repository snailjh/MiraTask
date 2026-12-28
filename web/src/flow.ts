import type { Step } from '../../shared/process.ts';

export const NODE = { width: 178, height: 66 };
export const GAP = { x: 18, y: 46 };
const EDGE = 16; // room a passing line takes between the boxes

interface Item {
  /** A step, or null for the place where a line passes a row. */
  id: number | null;
  x: number;
  /** Items of the row above that it hangs on, and of the row below. */
  up: Item[];
  down: Item[];
}

export interface Flow {
  width: number;
  height: number;
  at: Map<number, { x: number; y: number }>;
  /** The steps of each row, from left to right. */
  rows: number[][];
  lines: { from: number; to: number; path: string }[];
}

const average = (items: Item[]) => items.reduce((sum, i) => sum + i.x, 0) / items.length;
const widthOf = (item: Item) => (item.id === null ? EDGE : NODE.width);

/** Places steps, given in order, from top to bottom: each below all that it waits for. Lines keep clear of the boxes. */
export function arrange(steps: Pick<Step, 'id' | 'after'>[]): Flow {
  const rowOf = new Map<number, number>();
  const items = new Map<number, Item>();
  const rows: Item[][] = [];
  const add = (row: number, id: number | null): Item => {
    const item: Item = { id, x: 0, up: [], down: [] };
    (rows[row] ??= []).push(item);
    return item;
  };
  const link = (above: Item, below: Item) => {
    above.down.push(below);
    below.up.push(above);
  };
  for (const s of steps) {
    const row = Math.max(-1, ...s.after.map((id) => rowOf.get(id)!)) + 1;
    rowOf.set(s.id, row);
    items.set(s.id, add(row, s.id));
  }
  const chains = steps.flatMap((s) =>
    s.after.map((from) => {
      const chain = [items.get(from)!];
      for (let row = rowOf.get(from)! + 1; row < rowOf.get(s.id)!; row++) chain.push(add(row, null));
      chain.push(items.get(s.id)!);
      chain.slice(1).forEach((below, i) => link(chain[i], below));
      return { from, to: s.id, chain };
    }),
  );

  /** Puts the items of a row side by side, each as close as possible to where it wants to be. */
  const spread = (row: Item[], wish: (item: Item) => number) => {
    const wishes = row.map(wish);
    let edge = -Infinity;
    row.forEach((item, i) => {
      item.x = Math.max(wishes[i], edge + widthOf(item) / 2);
      edge = item.x + widthOf(item) / 2 + GAP.x;
    });
    const shift = row.reduce((sum, item, i) => sum + wishes[i] - item.x, 0) / row.length;
    for (const item of row) item.x += shift;
  };
  for (const row of rows) spread(row, () => 0);
  for (let round = 0; round < 6; round++) {
    const isDown = round % 2 === 0;
    for (const row of isDown ? rows : rows.toReversed()) {
      const wish = (item: Item) => {
        const next = isDown ? item.up : item.down;
        return next.length ? average(next) : item.x;
      };
      // Sorting by where they want to be takes out most crossings.
      const order = new Map(row.map((item) => [item, wish(item)]));
      row.sort((a, b) => order.get(a)! - order.get(b)!);
      spread(row, wish);
    }
  }

  const all = rows.flat();
  const left = Math.min(0, ...all.map((i) => i.x - widthOf(i) / 2));
  for (const item of all) item.x -= left;
  const top = (row: number) => row * (NODE.height + GAP.y);
  const at = new Map(steps.map((s) => [s.id, { x: items.get(s.id)!.x - NODE.width / 2, y: top(rowOf.get(s.id)!) }]));
  const lines = chains.map(({ from, to, chain }) => {
    const first = rowOf.get(from)!;
    let path = `M ${chain[0].x} ${top(first) + NODE.height}`;
    chain.slice(1).forEach((item, i) => {
      const start = top(first + i) + NODE.height;
      const end = top(first + i + 1);
      const bend = GAP.y / 2;
      path += ` C ${chain[i].x} ${start + bend}, ${item.x} ${end - bend}, ${item.x} ${end}`;
      if (item.id === null) path += ` V ${end + NODE.height}`;
    });
    return { from, to, path };
  });
  return {
    width: Math.max(0, ...all.map((i) => i.x + widthOf(i) / 2)),
    height: rows.length ? top(rows.length - 1) + NODE.height : 0,
    at,
    rows: rows.map((row) => row.flatMap((item) => item.id ?? [])),
    lines,
  };
}
