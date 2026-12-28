import { useAutomaticTranslation, useContentTranslation, TranslationStatus, ManualTranslationButton } from './ContentTranslation.tsx';
import { t as tr } from './i18n.ts';
import { Suspense, useEffect, useState } from 'react';
import type { RichNode } from '../../shared/richText.ts';
import type { Board } from '../../shared/types.ts';
import { useAiEnabled, useGuide } from './api.ts';
import { ProseView } from './lazyParts.tsx';

const OPEN = 'mira.guideOpen';

/** The guide, folded up, above a card that is being written. */
export function GuideHint({ board }: { board: Board }) {
  const aiEnabled = useAiEnabled('guides');
  const guide = useGuide(board.id).data;
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) === '1');
  if (!guide?.plain.trim() && (!aiEnabled || !guide?.ai)) return null;
  return (
    <details
      className="guide-hint"
      open={open}
      onToggle={(e) => {
        localStorage.setItem(OPEN, e.currentTarget.open ? '1' : '');
        setOpen(e.currentTarget.open);
      }}
    >
      <summary>{board.name}{tr(" 지침서")}</summary>
      {open && (
        <div>
          {guide.plain.trim() && <><h4>{tr("팀이 쓴 지침")}</h4><TranslatedProse kind="guide" id={board.id} doc={guide.text} /></>}
          {aiEnabled && guide.ai && <><h4>{tr("AI가 정리한 지침")}</h4><TranslatedProse kind="guide-ai" id={board.id} markdown={guide.ai.text} /></>}
        </div>
      )}
    </details>
  );
}

/** Text as it looks in the editor, but only to read. The editor that draws it comes when first needed. */
export function Prose(props: { doc?: RichNode | null; markdown?: string }) {
  return <Suspense fallback={<div className="prose" />}><ProseView {...props} /></Suspense>;
}

/** Translated read-only prose never shares an editor or save callback with the source. */
export function TranslatedProse({kind,id,doc,markdown}:{kind:'body'|'guide'|'guide-ai';id:number;doc?:RichNode|null;markdown?:string}) {
  const source=markdown===undefined?doc??null:markdown;
  const aiEnabled=useAiEnabled('translation');
  const automatic=useAutomaticTranslation();
  const [manualId,setManualId]=useState<number|null>(null);
  useEffect(()=>setManualId(null),[id]);
  const manual=manualId===id&&kind==='body';
  const state=useContentTranslation(kind,id,source,true,manual);
  const [original,setOriginal]=useState(false);
  const shown=original?source:state.content;
  return <>{aiEnabled&&kind==='body'&&!!source&&!automatic&&!manual&&<ManualTranslationButton onClick={()=>{setManualId(id);setOriginal(false);}}/>}<TranslationStatus state={state} original={original} onToggle={()=>setOriginal(v=>!v)} />{typeof shown==='string'?<Prose markdown={shown}/>:<Prose doc={shown}/>}</>;
}
