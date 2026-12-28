import { useAutomaticTranslation, useContentTranslation, TranslationStatus } from './ContentTranslation.tsx';
import { t as tr, messages } from './i18n.ts';
import { BookText, PenLine, RotateCw, Sparkles, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { type Board, isAdmin, type User } from '../../shared/types.ts';
import { useAction, useAiEnabled, useGuide } from './api.ts';
import { BodyEditor } from './lazyParts.tsx';
import { Prose, TranslatedProse } from './Prose.tsx';
import { formatTime } from './format.ts';
import { Rail, type RailItem } from './Rail.tsx';

const PARTS: RailItem[] = messages([
  { id: 'own', name: '팀이 쓴 지침', Icon: PenLine },
  { id: 'ai', name: 'AI가 정리한 지침', Icon: Sparkles },
]);
const NOBODY: User[] = [];

/** What to know when writing cards on this board. One part is written by the team, the other one by the AI. */
/** `canWrite`: the user runs the board, and writes what the team has agreed on. Others read it. */
export function GuideView({ board, canWrite, users, me, onClose }: { board: Board; canWrite: boolean; users: User[]; me: User; onClose: () => void }) {
  const aiEnabled = useAiEnabled('guides');
  const writes = useAiEnabled('writing');
  const boardId = board.id;
  const guide = useGuide(boardId).data;
  const action = useAction();
  const area = useRef<HTMLDivElement>(null);
  const automaticTranslation = useAutomaticTranslation();
  const [editingOriginal, setEditingOriginal] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const translated = useContentTranslation('guide', boardId, guide?.text ?? null, !editingOriginal);
  const author = users.find((u) => u.id === guide?.updatedBy);
  return (
    <>
      <Rail items={aiEnabled ? PARTS : PARTS.filter((p) => p.id !== 'ai')} area={area} />
      <section className="card-panel guide" aria-label={tr("{0} 지침서", { 0: board.name })}>
        <header className="panel-header">
          <h2><BookText size={18} />{board.name}{tr(" 지침서")}</h2>
          <button className="icon-button" aria-label={tr("닫기")} title={tr("닫기 (Esc)")} onClick={onClose}><X size={18} /></button>
        </header>
        <div className="panel-body" ref={area}>
          <p className="muted">{writes ? tr("새 카드를 쓸 때 펼쳐 볼 수 있고, 카드 본문에서 @@ 로 AI에게 요청할 때도 함께 전달됩니다.") : tr("새 카드를 쓸 때 펼쳐 볼 수 있습니다.")}</p>
          <section data-section="own">
            <h3><PenLine size={16} />{tr("팀이 쓴 지침")}</h3>
            {guide && (
              automaticTranslation && !editingOriginal ? <>
                <TranslationStatus state={translated} original={showOriginal} onToggle={() => setShowOriginal(v=>!v)}>
                  {canWrite && <button className="link" type="button" onClick={()=>setEditingOriginal(true)}>{tr('원문 편집')}</button>}
                </TranslationStatus>
                <Prose doc={showOriginal ? guide.text : translated.content} />
              </> : <>
                {automaticTranslation && editingOriginal && <div className="translation-status"><span>{tr('원문을 편집하고 있습니다.')}</span><button className="link" type="button" onClick={()=>setEditingOriginal(false)}>{tr('번역 화면으로')}</button></div>}
              <BodyEditor
                value={guide.text}
                title={tr("보드 지침서")}
                placeholder={writes ? tr("예: 제목은 동사로 끝낸다. 버그에는 재현 방법과 기기를 적는다. @@ 로 AI에게 초안을 부탁할 수 있습니다.") : tr("예: 제목은 동사로 끝낸다. 버그에는 재현 방법과 기기를 적는다.")}
                onSave={(text) => action.mutateAsync({ method: 'PATCH', path: `/boards/${boardId}/guide`, body: { text } })}
                users={NOBODY}
                me={me}
                isReadOnly={!canWrite}
              />
              </>
            )}
            {guide?.updatedAt && <p className="muted">{tr("{0}님이 {1} 수정", { 0: author?.name ?? tr("알 수 없음"), 1: formatTime(guide.updatedAt) })}</p>}
          </section>
          {aiEnabled && <section data-section="ai" className="guide-ai">
            <h3>
              <Sparkles size={16} />{tr("AI가 정리한 지침 ")}{isAdmin(me) && (
                <button className="link" disabled={guide?.isRunning} onClick={() => action.mutate({ method: 'POST', path: '/batch/run', body: { boardId } })}>
                  <RotateCw size={12} className={guide?.isRunning ? 'spin' : undefined} /> {guide?.isRunning ? tr("카드를 읽고 있습니다") : tr("지금 정리")}
                </button>
              )}
            </h3>
            {guide?.ai ? (
              <>
                <TranslatedProse kind="guide-ai" id={boardId} markdown={guide.ai.text} />
                <p className="muted">{tr("카드 ")}{guide.ai.cards}{tr("개를 읽고 ")}{formatTime(guide.ai.at)}{tr(" 정리했습니다. AI가 쓴 내용은 틀릴 수 있습니다.")}</p>
              </>
            ) : (
              <p className="muted">{guide?.isRunning ? tr("이 보드의 카드를 읽고 있습니다.") : tr("아직 없습니다. 이 보드의 모든 카드를 주기적으로 읽고 여기에 정리합니다.")}</p>
            )}
          </section>}
        </div>
      </section>
    </>
  );
}
