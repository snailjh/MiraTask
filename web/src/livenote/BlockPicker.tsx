import { t as tr } from '../i18n.ts';
import { useAiEnabled } from '../api.ts';
import { useEditorState, type Editor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from '../ui.tsx';
import type { Ai } from './ai.ts';

interface Place {
  top: number;
  height: number;
  /** The middle of the block's first line, from its top. */
  line: number;
}

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** Whether the editor's view is on the page yet: asking for it before that throws. */
const isOnPage = (editor: Editor) => {
  try {
    return editor.view.dom.isConnected;
  } catch {
    return false;
  }
};

/** A circle beside each block to pick it, and what can be done with the picked ones. */
export function BlockPicker({ editor, ai }: { editor: Editor; ai: Ai }) {
  const aiEnabled = useAiEnabled('writing');
  const { blocks, count, picking, hasCommand, isInCommand, isBusy, isWriting, hasText } = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      ...ai.picks(e.state),
      isWriting: e.isFocused && e.state.selection.empty,
      hasText: e.isFocused && !e.state.selection.empty && !e.isActive('image'),
    }),
  });
  const gutter = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null); // where a Shift-click starts from
  const [places, setPlaces] = useState<Place[]>([]);
  const [hovered, setHovered] = useState(-1);
  const layout = blocks.map((b) => b.from).join();

  useLayoutEffect(() => {
    const area = gutter.current!.closest<HTMLElement>('.body-area')!;
    const measure = () => {
      const { top } = area.getBoundingClientRect();
      const next = blocks.map((b): Place => {
        const el = editor.view.nodeDOM(b.from) as HTMLElement | null;
        if (!el?.getBoundingClientRect) return { top: 0, height: 0, line: 0 };
        const rect = el.getBoundingClientRect();
        const isText = /^(P|H\d|LI)$/.test(el.tagName);
        const line = isText ? parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).lineHeight) / 2 : 16;
        return { top: rect.top - top, height: rect.height, line };
      });
      setPlaces((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    // The editor is put on the page by its own component, which may come after this one the first time.
    let observer: ResizeObserver | undefined;
    let frame = 0;
    const start = () => {
      if (!isOnPage(editor)) {
        frame = requestAnimationFrame(start);
        return;
      }
      measure();
      // Pictures are drawn later, and change the height of their block only.
      observer = new ResizeObserver(measure);
      observer.observe(editor.view.dom);
      for (const child of editor.view.dom.children) observer.observe(child);
    };
    start();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [layout]);

  useEffect(() => {
    const area = gutter.current!.closest<HTMLElement>('.body-area')!;
    const move = (e: PointerEvent) => {
      const y = e.clientY - area.getBoundingClientRect().top;
      setHovered(e.buttons ? -1 : places.findIndex((p) => y >= p.top - 3 && y < p.top + p.height + 3));
    };
    const leave = () => setHovered(-1);
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerleave', leave);
    return () => {
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerleave', leave);
    };
  }, [places]);

  const clear = () => {
    last.current = null;
    ai.setPicking(editor.view, false);
  };
  const copy = () => {
    const done = ai.copyPicked(editor.view);
    toast(done ? tr("블록 {0}개를 복사했습니다.", { 0: count }) : tr("복사하지 못했습니다."));
    return done;
  };
  const remove = () => {
    last.current = null;
    ai.removePicked(editor.view);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const isCommand = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
    if (isCommand && e.code === 'KeyA') ai.pick(editor.view, blocks.length - 1, true, 0);
    else if (e.key === 'Escape') {
      clear();
      editor.commands.focus(undefined, { scrollIntoView: false });
    } else if (!count || isBusy) return;
    else if (isCommand && e.code === 'KeyC') copy();
    else if (isCommand && e.code === 'KeyX') copy() && remove();
    else if (aiEnabled && e.key === '@' && !e.metaKey && !e.ctrlKey) ai.request(editor.view, '@');
    else if (e.key === 'Backspace' || e.key === 'Delete') remove();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const showAll = picking || (hasCommand && isWriting);
  const isOpen = count > 0 || picking || hasText;
  return (
    <div onKeyDown={onKeyDown}>
      <div ref={gutter} className="block-gutter">
        {blocks.map((block, i) => {
          const place = places[i];
          if (!place) return null;
          return (
            <input
              key={i}
              ref={(el) => {
                if (el) el.indeterminate = block.mixed;
              }}
              type="checkbox"
              aria-label={tr("블록 선택: {0}", { 0: block.label || tr("그림·표") })}
              title={tr("블록 선택 · Shift로 여기까지")}
              style={{ top: place.top + place.line }}
              data-shown={showAll || i === hovered || undefined}
              checked={block.checked}
              disabled={isBusy}
              // While a request is being written, the cursor stays in it.
              onMouseDown={(e) => (hasCommand && editor.isFocused ? e.preventDefault() : undefined)}
              onChange={(e) => {
                const on = e.target.checked;
                const isRange = (e.nativeEvent as MouseEvent).shiftKey && last.current !== null;
                ai.pick(editor.view, i, on, isRange ? last.current! : i);
                last.current = i;
                if (!(hasCommand && editor.isFocused)) e.target.focus(); // Safari does not
              }}
            />
          );
        })}
      </div>
      {isOpen && !isBusy && (
        <div className="pick-bar">
          <div role="toolbar" aria-label={tr("선택한 블록")} onMouseDown={keepFocus}>
            <span>{count ? tr("{0}개 선택", { 0: count }) : hasText ? tr("선택한 글") : tr("블록을 고르세요")}</span>
            {aiEnabled && (hasCommand && count > 0 ? (
              !(isInCommand && isWriting) && <button type="button" className="is-main" onClick={() => ai.request(editor.view, '@@')}>{tr("명령 이어쓰기")}</button>
            ) : (
              (count > 0 || hasText) && (
                <>
                  <button type="button" className="is-main" title={tr("선택한 내용을 AI의 답으로 바꿉니다")} onClick={() => ai.request(editor.view, '@@.바꾸기.')}>{tr("AI로 바꾸기")}</button>
                  <button type="button" title={tr("선택한 내용을 참고해 아래에 씁니다")} onClick={() => ai.request(editor.view, '@@', true)}>{tr("참고해서 쓰기")}</button>
                </>
              )
            ))}
            {count > 0 && (
              <>
                <button type="button" onClick={copy}>{tr("복사")}</button>
                <button type="button" className="is-danger" onClick={remove}>{tr("삭제")}</button>
              </>
            )}
            {(count > 0 || picking) && <button type="button" onClick={clear}>{tr("선택 해제")}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
