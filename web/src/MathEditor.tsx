import { t as tr } from './i18n.ts';
import type { Editor } from '@tiptap/core';
import { type FormEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { KATEX } from './livenote/extensions.ts';
import { isEnter } from './ui.tsx';
import { useKatex } from './katexLater.ts';

/** A formula in the body that was pressed, to be changed. */
export interface MathTarget {
  pos: number;
  latex: string;
  isBlock: boolean;
}

const WIDTH = 380;

/**
 * Where a formula pressed in the body is changed: its LaTeX, and below it the formula as it will be drawn. Enter keeps
 * it, Shift+Enter starts a new line in it, Esc leaves it as it was, and keeping it empty takes the formula out.
 */
export function MathEditor({ editor, target, onClose }: { editor: Editor; target: MathTarget; onClose: () => void }) {
  const [latex, setLatex] = useState(target.latex);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    const drawn = editor.view.nodeDOM(target.pos) as HTMLElement | null;
    const r = drawn?.getBoundingClientRect();
    if (!r) return onClose();
    const below = r.bottom + 6;
    setAt({ left: Math.max(8, Math.min(r.left, innerWidth - WIDTH - 8)), top: below + 230 > innerHeight ? Math.max(8, r.top - 236) : below });
  }, []);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [onClose]);

  const change = (next: string) => {
    const kind = target.isBlock ? 'blockMath' : 'inlineMath';
    const node = editor.state.doc.nodeAt(target.pos);
    if (node?.type.name === kind) {
      const { tr } = editor.state;
      if (next) tr.setNodeMarkup(target.pos, undefined, { ...node.attrs, latex: next });
      else tr.delete(target.pos, target.pos + node.nodeSize);
      editor.view.dispatch(tr);
    }
    editor.commands.focus();
    onClose();
  };
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    change(latex.trim());
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault(); // the card stays open
      editor.commands.focus();
      onClose();
    } else if (isEnter(e) && !e.shiftKey) {
      e.preventDefault();
      save();
    }
  };

  const katex = useKatex();
  const preview = latex.trim() && katex ? katex.renderToString(latex, { ...KATEX, displayMode: target.isBlock }) : '';
  if (!at) return null;
  return createPortal(
    <form ref={box} className="math-editor" style={{ left: at.left, top: at.top, width: WIDTH }} onSubmit={save}>
      <label>{tr("수식 (LaTeX) ")}<textarea autoFocus rows={2} spellCheck={false} value={latex} onChange={(e) => setLatex(e.target.value)} onKeyDown={onKey} />
      </label>
      {/* KaTeX writes the drawing itself, and runs nothing from what is written (trust is off). */}
      <div className="math-preview" aria-live="polite" dangerouslySetInnerHTML={{ __html: preview }} />
      <div className="math-actions">
        <button type="button" className="button small danger" onClick={() => change('')}>{tr("삭제")}</button>
        <span />
        <button
          type="button"
          className="button small"
          onClick={() => {
            editor.commands.focus();
            onClose();
          }}
        >{tr("취소")}</button>
        <button className="button small primary" disabled={latex.trim() === target.latex}>{tr("저장")}</button>
      </div>
    </form>,
    document.body,
  );
}
