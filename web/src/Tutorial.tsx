import { missionTarget } from './tutorialLocale.ts';
import { t as tr, getLanguage } from './i18n.ts';
import { GraduationCap } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Mission, MISSIONS, type Tutorial } from '../../shared/tutorial.ts';
import { goToOwnBoard, useAction, useTutorial } from './api.ts';
import { cardPath, linkTo, navigate } from './router.ts';
import { Dialog, toast } from './ui.tsx';

/**
 * In the top bar while the tutorial is on: how far one is, the mission now, the way to its board, and putting it off.
 * What the mission is about blinks on the screen. When it is all done, what was open goes, as its board has, and
 * a popup says so over 내 작업. `onTidy` closes what the page has open.
 */
export function TutorialBar({ openBoardId, onTidy }: { openBoardId: number | null; onTidy: () => void }) {
  const t = useTutorial().data;
  const [isFinished, setFinished] = useState(false);
  const was = useRef(t?.state);
  useEffect(() => {
    if (t?.boardId) tutorialBoards.add(t.boardId);
  }, [t?.boardId]);
  useEffect(() => {
    if (was.current === 'on' && t?.state === 'done') {
      onTidy();
      goToOwnBoard();
      setFinished(true);
    }
    was.current = t?.state;
  }, [t?.state]);
  return (
    <>
      <Bar t={t} openBoardId={openBoardId} />
      {isFinished && <WhenFree><Finished onClose={() => setFinished(false)} /></WhenFree>}
    </>
  );
}

/** What waits for the dialogs that are open to be closed, as 팀원 is with the link just made. */
function WhenFree({ children }: { children: ReactNode }) {
  const [isFree, setFree] = useState(false);
  useEffect(() => {
    if (isFree) return;
    const look = () => !document.querySelector('dialog[open]') && setFree(true);
    look();
    const timer = setInterval(look, 300);
    return () => clearInterval(timer);
  }, [isFree]);
  return isFree ? children : null;
}

/** Said when the last mission is done, over 내 작업. */
function Finished({ onClose }: { onClose: () => void }) {
  return (
    <Dialog label={tr("튜토리얼을 마쳤습니다")} className="tutorial-done" onClose={onClose}>
      <GraduationCap size={32} className="tutorial-done-mark" />
      <h2>{tr("튜토리얼을 마쳤습니다")}</h2>
      <p>{tr("주요 기능을 모두 해 보았습니다. 연습에 쓴 시작하기 보드는 정리했습니다.")}</p>
      <p className="muted">{tr("이제 내 작업 보드에서 실제 일을 시작하세요. 띠의 미라를 누르면 언제든 다시 해 볼 수 있습니다.")}</p>
      <div className="dialog-foot">
        <button className="button primary" data-autofocus onClick={onClose}>{tr("내 작업 시작하기")}</button>
      </div>
    </Dialog>
  );
}

function Bar({ t, openBoardId }: { t: Tutorial | undefined; openBoardId: number | null }) {
  const action = useAction();
  const now = t?.state === 'on' ? t.missions.find((m) => !m.isDone) : undefined;
  const mission = now && MISSIONS.find((m) => m.key === now.key);
  // As the title of its card has it: 미션 3. …
  const number = now ? t!.missions.indexOf(now) + 1 : 0;
  // Which of the mission's targets blinks, for what the bar says.
  const [at, setAt] = useState(-1);
  useBlink(t, mission, number, openBoardId, setAt);
  usePresses(t);
  if (t?.state === 'offer') return <TutorialOffer />;
  if (!t?.boardId || !now || !mission) return null;
  // Away from its board first, which then goes; the bar goes before it is told, so the rest goes on the promise.
  const putOff = () => {
    if (openBoardId === t.boardId) goToOwnBoard();
    action.mutateAsync({ method: 'PUT', path: '/tutorial', body: { state: 'later' } }).then(() => toast(tr("시작하기 보드를 지웠습니다. 띠의 미라를 누르면 언제든 다시 시작할 수 있습니다.")), () => {});
  };
  return (
    <div className="tutorial-bar" role="status" aria-label={tr("튜토리얼")}>
      <GraduationCap size={16} />
      <b>{tr("미션 ")}{number}/{t.missions.length}</b>
      <a className="tutorial-hint" {...linkTo(now.cardNumber ? cardPath(t.boardId, now.cardNumber) : `/b/${t.boardId}`)} title={tr("미션 카드에서 자세히 보기")}>
        {tr(mission.hints?.[at] ?? mission.hint)}
      </a>
      {openBoardId !== t.boardId && <a className="tutorial-go" {...linkTo(`/b/${t.boardId}`)}>{tr("시작하기 보드로")}</a>}
      <button title={tr("시작하기 보드를 지웁니다. 띠의 미라를 누르면 처음부터 다시 할 수 있습니다.")} disabled={action.isPending} onClick={putOff}>{tr("나중에")}</button>
    </div>
  );
}

/** The 시작하기 boards this page has known, which go by themselves and say so. */
const tutorialBoards = new Set<number>();
export const wasTutorialBoard = (id: number) => tutorialBoards.has(id);

/** Whether the card of that number on that board is a mission of the tutorial, which is read and not changed. */
export function useIsMission(boardId: number, number: number) {
  const t = useTutorial().data;
  return t?.boardId === boardId && t.missions.some((m) => m.cardNumber === number);
}

/** Asked once of who was here before the tutorial: start it, or not, which leaves it with Mira on the strip. */
function TutorialOffer() {
  // Either answer takes this away before it is told, so what follows goes on the promise, not on callbacks of it.
  const action = useAction();
  const answer = (state: 'on' | 'later') =>
    action.mutateAsync({ method: 'PUT', path: '/tutorial', body: { state } }).then(
      (t) => (state === 'on' ? navigate(`/b/${(t as unknown as Tutorial).boardId}`) : toast(tr("띠의 미라를 누르면 언제든 튜토리얼을 시작할 수 있습니다."))),
      () => {},
    );
  const start = () => answer('on');
  const decline = () => answer('later');
  return (
    <div className="tutorial-bar" role="status" aria-label={tr("튜토리얼")}>
      <GraduationCap size={16} />
      <b>{tr("튜토리얼")}</b>
      <span className="tutorial-hint">{tr("미션을 따라 하며 주요 기능을 익혀 보세요.")}</span>
      <button className="tutorial-go" disabled={action.isPending} onClick={start}>{tr("시작")}</button>
      <button disabled={action.isPending} onClick={decline}>{tr("괜찮아요")}</button>
    </div>
  );
}

/**
 * Makes what the mission is about blink: the first of its targets that is on the screen. Those on a board only on the
 * 시작하기 board, and those in the open card only when it is the one made for practice; else the way back to it.
 */
/**
 * Also the number of the mission by it, in a layer over the page that follows it, so that nothing it is in cuts it
 * off and it covers nothing beside it.
 */
function useBlink(t: Tutorial | undefined, mission: Mission | undefined, number: number, openBoardId: number | null, onAt: (at: number) => void) {
  const language = getLanguage();
  const practice = t?.practiceCardId ?? null;
  const boardId = t?.boardId ?? null;
  useEffect(() => {
    if (!mission || boardId === null) return;
    const here = openBoardId === boardId;
    const find = (): [Element | null, number] => {
      for (const [at, target] of mission.targets.entries()) {
        if (target === '{card}') {
          const card = practice !== null && here && document.getElementById(`card-${practice}`);
          if (card) return [card, at];
          continue;
        }
        // In a card: the one made for practice, when it is open; a new card is told by its own panel.
        if (target.startsWith('.card-panel ') && !(practice !== null && document.querySelector(`#card-${practice}[data-open]`))) continue;
        const el = document.querySelector(missionTarget(target));
        if (el && (here || el.closest('.topbar'))) return [el, at];
      }
      return [document.querySelector('.tutorial-go'), -1];
    };
    let shown: Element | null = null;
    const tick = () => {
      const [el, at] = find();
      onAt(at);
      if (el === shown) return;
      shown?.removeAttribute('data-blink');
      el?.setAttribute('data-blink', '');
      shown = el;
    };
    const badge = document.createElement('span');
    badge.className = 'tutorial-step';
    badge.textContent = String(number);
    badge.setAttribute('aria-hidden', 'true');
    document.body.append(badge);
    let frame = 0;
    const place = () => {
      const r = shown?.isConnected ? shown.getBoundingClientRect() : null;
      badge.hidden = !r?.width;
      // Above its corner, off what it says, and on the screen: what is at its top edge has it lower down.
      if (r?.width) badge.style.translate = `${Math.round(Math.min(r.right - 5, innerWidth - badge.offsetWidth - 2))}px ${Math.round(Math.max(2, r.top - 14))}px`;
      frame = requestAnimationFrame(place);
    };
    tick();
    place();
    const timer = setInterval(tick, 400);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      badge.remove();
      shown?.removeAttribute('data-blink');
    };
  }, [mission, number, practice, boardId, openBoardId, language]);
}

/** Tells the server of a mission that is done by pressing, which leaves nothing behind for it to see. */
function usePresses(t: Tutorial | undefined) {
  const action = useAction();
  const mutate = useRef(action.mutate);
  mutate.current = action.mutate;
  const open = t?.state === 'on' ? MISSIONS.filter((m) => m.byClick && t.missions.some((x) => x.key === m.key && !x.isDone)) : [];
  const keys = open.map((m) => m.key).join();
  useEffect(() => {
    if (!keys) return;
    const missions = MISSIONS.filter((m) => keys.split(',').includes(m.key));
    const onClick = (e: MouseEvent) => {
      const el = e.target as Element | null;
      for (const m of missions) {
        if (m.targets.some((s) => s !== '{card}' && el?.closest?.(missionTarget(s)))) mutate.current({ method: 'POST', path: `/tutorial/missions/${m.key}` });
      }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [keys]);
}
