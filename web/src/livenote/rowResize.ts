import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { columnResizingPluginKey } from '@tiptap/pm/tables';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

/** The row whose lower line the pointer is on, as the position of its node, and its height while it is dragged. */
type RowState = { row: number; height: number | null };
const key = new PluginKey<RowState>('rowResizing');
const NONE: RowState = { row: -1, height: null };

/** The position of the row whose lower line is within `near` pixels of the pointer, or -1. */
function rowAt(view: EditorView, e: MouseEvent, near: number): number {
  const cell = (e.target as Element | null)?.closest?.('td, th');
  const table = cell?.closest('table');
  if (!cell || !table || !view.dom.contains(table)) return -1;
  for (const tr of Array.from(table.rows)) {
    if (Math.abs(tr.getBoundingClientRect().bottom - e.clientY) > near) continue;
    const first = tr.cells[0];
    if (!first) return -1;
    const $at = view.state.doc.resolve(view.posAtDOM(first, 0));
    for (let d = $at.depth; d > 0; d--) if ($at.node(d).type.name === 'tableRow') return $at.before(d);
    return -1;
  }
  return -1;
}

const rowOf = (state: EditorState, pos: number) => {
  const node = pos > -1 ? state.doc.nodeAt(pos) : null;
  return node?.type.name === 'tableRow' ? node : null;
};

/**
 * The line under a row of a table can be dragged to make the row taller or shorter, which is kept with the body as the
 * row's height; a row is never shorter than what it holds. A double click on the line gives the row its own height
 * back. Only where the editor can be changed, and not where the line between columns is taken.
 */
export function rowResizing({ near = 4, minHeight = 24 } = {}) {
  return new Plugin<RowState>({
    key,
    state: {
      init: () => NONE,
      apply(tr, prev) {
        const meta = tr.getMeta(key) as Partial<RowState> | undefined;
        if (meta) return { ...prev, ...meta };
        if (prev.row > -1 && tr.docChanged) return { ...prev, row: tr.mapping.map(prev.row, -1) };
        return prev;
      },
    },
    props: {
      attributes: (state): Record<string, string> => (key.getState(state)!.row > -1 ? { class: 'row-resize-cursor' } : {}),
      decorations(state) {
        const { row, height } = key.getState(state)!;
        const node = rowOf(state, row);
        if (!node) return null;
        return DecorationSet.create(state.doc, [Decoration.node(row, row + node.nodeSize, {
          class: 'row-resize-active',
          ...(height != null && { style: `height: ${height}px` }),
        })]);
      },
      handleDOMEvents: {
        mousemove(view, e) {
          const s = key.getState(view.state)!;
          if (s.height != null) return false;
          const byColumn = (columnResizingPluginKey.getState(view.state)?.activeHandle ?? -1) > -1;
          const row = view.editable && !byColumn ? rowAt(view, e, near) : -1;
          if (row !== s.row) view.dispatch(view.state.tr.setMeta(key, { row }));
          return false;
        },
        mouseleave(view) {
          const s = key.getState(view.state)!;
          if (s.row > -1 && s.height == null) view.dispatch(view.state.tr.setMeta(key, NONE));
          return false;
        },
        mousedown(view, e) {
          const { row } = key.getState(view.state)!;
          const tr = row > -1 && e.button === 0 ? (view.nodeDOM(row) as HTMLElement | null) : null;
          if (!tr || !view.editable) return false;
          e.preventDefault();
          const startY = e.clientY, start = tr.getBoundingClientRect().height;
          const heightAt = (y: number) => Math.max(minHeight, Math.round(start + y - startY));
          const move = (m: MouseEvent) => {
            if (!m.buttons) return up(m);
            view.dispatch(view.state.tr.setMeta(key, { height: heightAt(m.clientY) }));
          };
          const up = (m: MouseEvent) => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            const now = key.getState(view.state)!;
            const node = rowOf(view.state, now.row);
            // Still on the line, as for the second press of a double click.
            const t = view.state.tr.setMeta(key, { height: null });
            if (node && m.clientY !== startY) t.setNodeMarkup(now.row, undefined, { ...node.attrs, height: heightAt(m.clientY) });
            view.dispatch(t);
          };
          window.addEventListener('mousemove', move);
          window.addEventListener('mouseup', up);
          view.dispatch(view.state.tr.setMeta(key, { height: start }));
          return true;
        },
        dblclick(view, e) {
          const { row } = key.getState(view.state)!;
          const node = rowOf(view.state, row);
          if (!node || !view.editable || node.attrs.height == null) return false;
          e.preventDefault();
          view.dispatch(view.state.tr.setNodeMarkup(row, undefined, { ...node.attrs, height: null }));
          return true;
        },
      },
    },
  });
}
