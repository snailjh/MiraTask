import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { Node as BlockNode, Extension, Mark } from '@tiptap/core';
import { CodeBlock } from '@tiptap/extension-code-block';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableKit, TableRow } from '@tiptap/extension-table';
import { columnResizing } from '@tiptap/pm/tables';
import { LABEL_COLORS } from '../../../shared/types.ts';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import { rowResizing } from './rowResize.ts';
import { swatchStyle } from './swatch.ts';
import { StarterKit } from '@tiptap/starter-kit';
import { renderChart } from './chart.ts';
import { onThemeChange } from '../theme.ts';
import { drawDiagram, openViewer } from './diagram.ts';

const REDRAW_DELAY = 300;
/** How far a diagram is made smaller to fit, at most. Its letters stay readable. */
const SMALLEST = 0.85;

const button = (label: string, run: () => void) => {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', run);
  return el;
};

/** Code blocks named `chart` or `mermaid` show a picture. Their source appears while the cursor is inside. */
const DrawnCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const language = node.attrs.language as string | null;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      if (language !== 'chart' && language !== 'mermaid') {
        return { dom: pre, contentDOM: code, update: (next) => next.type === node.type && next.attrs.language === language };
      }

      const dom = document.createElement('div');
      const picture = document.createElement('div');
      const problem = document.createElement('p');
      const tools = document.createElement('div');
      dom.className = 'drawing';
      picture.className = 'drawing-picture';
      problem.className = 'drawing-problem muted';
      tools.className = 'drawing-tools';
      for (const el of [picture, problem, tools]) el.contentEditable = 'false';
      dom.append(tools, picture, problem, pre);

      const isInside = () => {
        const pos = getPos();
        const { selection } = editor.state;
        return (
          pos !== undefined &&
          selection instanceof TextSelection &&
          selection.from > pos &&
          selection.to < pos + editor.state.doc.nodeAt(pos)!.nodeSize
        );
      };
      const edit = button('원본', () => {
        const pos = getPos();
        if (pos === undefined) return;
        const { doc, tr } = editor.state;
        const target = isInside() ? NodeSelection.create(doc, pos) : TextSelection.create(doc, pos + 1);
        editor.view.dispatch(tr.setSelection(target));
        editor.view.focus();
      });
      tools.append(edit);
      if (language === 'mermaid') {
        tools.prepend(button('크게 보기', () => {
          const svg = picture.querySelector('svg');
          if (svg) openViewer(svg);
        }));
      }

      const showSource = () => {
        const open = isInside();
        dom.classList.toggle('is-open', open);
        edit.setAttribute('aria-pressed', String(open));
      };

      let source = '';
      let alive = true;
      let timer: ReturnType<typeof setTimeout>;
      const fail = (message: string) => {
        problem.textContent = message;
        dom.classList.add('is-broken');
      };
      const show = (content: Node) => {
        picture.replaceChildren(content);
        dom.classList.remove('is-broken');
        problem.textContent = '';
      };
      const draw = () => {
        if (language === 'chart') {
          const chart = renderChart(source);
          if (chart) show(chart);
          else fail('차트로 그릴 수 없는 내용입니다. 아래 원본을 확인해 주세요.');
          return;
        }
        const current = source;
        drawDiagram(current).then(
          (svg) => {
            if (!alive || current !== source) return;
            const holder = document.createElement('div');
            holder.innerHTML = svg; // Mermaid has already sanitized it (securityLevel: strict)
            // Fitted to the width of the card, but not so small that it cannot be read: wider ones scroll sideways.
            const drawing = holder.querySelector('svg');
            const width = drawing?.viewBox.baseVal?.width;
            if (drawing && width) drawing.style.minWidth = `${Math.round(width * SMALLEST)}px`;
            show(holder);
          },
          () => alive && current === source && fail('다이어그램을 그릴 수 없습니다. 아래 원본을 확인해 주세요.'),
        );
      };
      const update = (text: string, delay: number) => {
        if (text === source) return;
        source = text;
        clearTimeout(timer);
        if (delay) timer = setTimeout(draw, delay);
        else draw();
      };

      const stopTheme = language === 'mermaid' ? onThemeChange(draw) : undefined;
      editor.on('transaction', showSource);
      showSource();
      update(node.textContent, 0);

      return {
        dom,
        contentDOM: code,
        update: (next) => {
          if (next.type !== node.type || next.attrs.language !== language) return false;
          update(next.textContent, REDRAW_DELAY);
          return true;
        },
        selectNode: () => dom.classList.add('ProseMirror-selectednode'),
        deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
        stopEvent: (e) => !!(e.target as Element).closest?.('.drawing-tools, summary'),
        ignoreMutation: (m) => m.type !== 'selection' && !code.contains(m.target),
        destroy: () => {
          alive = false;
          clearTimeout(timer);
          stopTheme?.();
          editor.off('transaction', showSource);
        },
      };
    };
  },
});

/** A picture among the card's files. Pictures from elsewhere are not accepted, as they could vanish or track readers. */
const Picture = BlockNode.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    file: { default: null, parseHTML: (el) => /^\/api\/files\/(\w+)$/.exec(el.getAttribute('src') ?? '')?.[1] },
    name: { default: '', parseHTML: (el) => el.getAttribute('alt') },
  }),
  parseHTML: () => [{ tag: 'img[src^="/api/files/"]' }],
  renderHTML: ({ node }) => ['img', { src: `/api/files/${node.attrs.file}`, alt: node.attrs.name }],
  renderMarkdown: (node) => `[그림: ${node.attrs?.name}]`, // for the AI, which cannot see it
});

const isColor = (value: string | null): value is string => !!value && (LABEL_COLORS as readonly string[]).includes(value);

/**
 * A color by the name of a label color, so it follows the light or dark theme.
 * The class carries the hue, as on labels; `data-*` says what is colored.
 */
const colorAttribute = (data: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => {
    const value = el.getAttribute(data);
    return isColor(value) ? value : null;
  },
  renderHTML: (attrs: Record<string, unknown>) => (isColor(attrs.color as string) ? { [data]: attrs.color, class: attrs.color } : {}),
});

const colorMark = (name: string, data: string) =>
  Mark.create({
    name,
    addAttributes: () => ({ color: colorAttribute(data) }),
    parseHTML: () => [{ tag: `span[${data}]`, getAttrs: (el) => (isColor(el.getAttribute(data)) ? null : false) }],
    renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
  });

/** The color of letters. */
export const TextColor = colorMark('textColor', 'data-color');
/** A color behind letters, as with a highlighter. */
export const Highlight = colorMark('highlight', 'data-highlight');

/** A table cell may be filled with a color. */
const fill = {
  fill: {
    ...colorAttribute('data-fill'),
    renderHTML: (attrs: Record<string, unknown>) => (isColor(attrs.fill as string) ? { 'data-fill': attrs.fill, class: attrs.fill } : {}),
  },
};
const FilledCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...fill }; } });
const FilledHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...fill }; } });

/**
 * A line between columns can be dragged to make a column wider or narrower; the width is kept with the body. Also in an
 * editor that becomes editable only later, as a page written by many does once it has its document, which the table of
 * tiptap leaves without: the dragging itself is only where the editor can be changed.
 */
const SizedTable = Table.extend({
  addProseMirrorPlugins() {
    const own = [...(this.parent?.() ?? []), rowResizing()];
    if (this.editor.isEditable) return own;
    const { handleWidth, cellMinWidth, lastColumnResizable } = this.options;
    return [columnResizing({ handleWidth, cellMinWidth, defaultCellMinWidth: cellMinWidth, View: null, lastColumnResizable }), ...own];
  },
}).configure({ renderWrapper: true, resizable: true, cellMinWidth: 60 });

/** A row may be given a height by dragging the line under it, as tall as it is at the least; kept with the body. */
const SizedRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (el: HTMLElement) => { const h = parseInt(el.getAttribute('data-height') ?? '', 10); return h > 0 ? h : null; },
        renderHTML: (attrs: Record<string, unknown>) => (typeof attrs.height === 'number' && attrs.height > 0 ? { 'data-height': attrs.height, style: `height: ${attrs.height}px` } : {}),
      },
    };
  },
});

/** Cells that hold only a color code are painted with that color. */
function swatches(doc: PmNode): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'table') {
      node.descendants((cell, at) => {
        if (cell.type.name !== 'tableCell' && cell.type.name !== 'tableHeader') return true;
        const style = swatchStyle(cell.textContent);
        if (style) found.push(Decoration.node(pos + 1 + at, pos + 1 + at + cell.nodeSize, { style, 'data-swatch': '' }));
        return false;
      });
    }
    return node.isBlock && node.type.name !== 'table' && !node.isTextblock;
  });
  return DecorationSet.create(doc, found);
}

const Swatches = Extension.create({
  name: 'swatches',
  addProseMirrorPlugins: () => [
    new Plugin({
      state: {
        init: (_, { doc }) => swatches(doc),
        apply: (tr, set) => (tr.docChanged ? swatches(tr.doc) : set),
      },
      props: { decorations(state) { return this.getState(state); } },
    }),
  ],
});

export type Alignment = 'left' | 'center' | 'right';
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textAlign: {
      /** Puts the paragraphs and headings of the selection to the left, in the middle or to the right. */
      setTextAlign: (align: Alignment) => ReturnType;
    };
  }
}
const ALIGNED = ['paragraph', 'heading'];
/**
 * Paragraphs and headings stand to the left, as they do unless told, in the middle or to the right: in the cells of a
 * table as anywhere, all the cells chosen at once. What is pasted keeps it, as from Hangul.
 */
const TextAlign = Extension.create({
  name: 'textAlign',
  addGlobalAttributes: () => [
    {
      types: ALIGNED,
      attributes: {
        textAlign: {
          default: null,
          parseHTML: (element: HTMLElement) => (['center', 'right'].includes(element.style.textAlign) ? element.style.textAlign : null),
          renderHTML: (attrs: Record<string, unknown>) => (attrs.textAlign ? { style: `text-align: ${attrs.textAlign}` } : {}),
        },
      },
    },
  ],
  addCommands: () => ({
    setTextAlign: (align) => ({ commands }) =>
      ALIGNED.map((type) => commands.updateAttributes(type, { textAlign: align === 'left' ? null : align })).some(Boolean),
  }),
});

/** Everything a card body may contain. */
/** How formulas are drawn: a mistake in one shows it as written, instead of stopping the body. */
export const KATEX = { throwOnError: false, strict: false } as const;

const kit = { heading: { levels: [2, 3, 4] as (2 | 3 | 4)[] }, link: { openOnClick: true }, codeBlock: false } as const;
export const bodyExtensions = [
  StarterKit.configure(kit),
  DrawnCodeBlock,
  Picture,
  TaskList,
  TaskItem.configure({ nested: true }),
  TextAlign,
  SizedTable,
  TableKit.configure({ table: false, tableCell: false, tableHeader: false, tableRow: false }),
  SizedRow,
  FilledCell,
  FilledHeader,
  TextColor,
  Highlight,
  Swatches,
  // Formulas, as LaTeX between dollar signs. One that is wrong shows as it is written.
  BlockMath.configure({ katexOptions: { ...KATEX, displayMode: true } }),
  InlineMath.configure({ katexOptions: KATEX }),
];

/** For a page written by many at once, whose undo is that of Yjs: it takes back one's own changes, not the others'. */
export const sharedBodyExtensions = [StarterKit.configure({ ...kit, undoRedo: false }), ...bodyExtensions.slice(1)];
