import { t as tr, messages } from '../i18n.ts';
import { useEditorState, type Editor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Ai } from './ai.ts';
import { miraFace, PROPS, setMira, type FaceState } from './mira.ts';

const HEADINGS = messages({ action: '선택한 내용을', kind: '무엇을 만들까요?', chart: '어떤 차트로 만들까요?', diagram: '어떤 다이어그램으로 그릴까요?' });
const GAP = 6;

/** The list of commands that opens while typing @@. */
export function AiMenu({ editor, ai }: { editor: Editor; ai: Ai }) {
  const menu = useEditorState({ editor, selector: ({ editor: e }) => (e.isFocused ? ai.menu(e.state) : null) });
  const [chosen, setChosen] = useState({ for: '', index: 0 });
  const list = useRef<HTMLDivElement>(null);
  const id = menu ? `${menu.at} ${menu.mode} ${menu.items.map((i) => i.key)}` : '';
  const index = chosen.for === id ? chosen.index : 0;

  const choose = (i: number) => {
    if (menu) ai.choose(editor.view, menu, menu.items[i]);
  };

  useEffect(() => {
    ai.menuKey.current =
      menu &&
      ((e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (step) setChosen({ for: id, index: (index + step + menu.items.length) % menu.items.length });
        else if ((e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)) choose(index);
        else if (e.key === 'Escape') ai.dismiss(editor.view);
        else return false;
        e.preventDefault();
        return true;
      });
    return () => {
      ai.menuKey.current = null;
    };
  });

  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !menu) return;
    const area = el.parentElement!.getBoundingClientRect();
    const cursor = editor.view.coordsAtPos(menu.at);
    const below = innerHeight - cursor.bottom - GAP;
    const isAbove = below < el.scrollHeight && cursor.top > below;
    el.style.maxHeight = `${Math.max(120, (isAbove ? cursor.top : below) - GAP * 2)}px`;
    el.style.left = `${Math.max(0, Math.min(cursor.left - area.left, area.width - el.offsetWidth))}px`;
    el.style.top = `${isAbove ? cursor.top - area.top - el.offsetHeight - GAP : cursor.bottom - area.top + GAP}px`;
  }, [id]);

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [id, index]);

  if (!menu) return null;
  return (
    <div ref={list} className="ai-menu" data-mode={menu.mode} onMouseDown={(e) => e.preventDefault()}>
      <p className="ai-menu-heading">{HEADINGS[menu.mode]}</p>
      <div role="listbox" aria-label={tr("AI 명령")}>
        {menu.items.map((item, i) => (
          <div
            key={item.key}
            role="option"
            aria-selected={i === index}
            data-kind={item.key.split('-')[0]}
            onMouseMove={() => i !== index && setChosen({ for: id, index: i })}
            onClick={() => choose(i)}
          >
            <span className="ai-menu-icon" dangerouslySetInnerHTML={{ __html: PROPS[item.key] }} />
            <b>{tr(item.name)}</b>
            <small>{tr(item.desc)}</small>
          </div>
        ))}
      </div>
      <p className="ai-menu-foot">
        {menu.mode === 'kind' && tr("바로 요청을 적어도 됩니다 · ")}{tr("↑↓ 고르기 · Enter 선택 · Esc 닫기 ")}</p>
    </div>
  );
}

/** `watchFace`: what MIRA on it shows, which follows the AI. */
export function AiButton({ onClick, watchFace }: { onClick: () => void; watchFace: (watch: (face: FaceState) => void) => () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const face = miraFace({ expression: 'idle' });
    ref.current!.prepend(face);
    const stop = watchFace((look) => setMira(face, look));
    return () => {
      stop();
      face.remove();
    };
  }, [watchFace]);
  return (
    <button ref={ref} type="button" className="ai-button" aria-label={tr("AI에게 요청")} title={tr("AI에게 요청 (@@)")} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      AI
    </button>
  );
}
