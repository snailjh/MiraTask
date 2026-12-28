import { t as tr } from './i18n.ts';
import { UserPlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { isTogether, moveStep, withoutDetours, type Spot } from '../../shared/process.ts';
import type { User } from '../../shared/types.ts';
import { arrange, GAP, NODE, type Flow } from './flow.ts';
import { isOverTrash } from './trash.ts';
import { Avatar, PeopleOptions } from './ui.tsx';

export interface FlowNode {
  id: number;
  after: number[];
  /** Those of `after` that it begins together with, drawn dashed. */
  together?: number[];
  title: string;
  assignee: User | undefined;
  meta: ReactNode;
  isCritical: boolean;
  /** By how many working days it can be late. */
  slack: number;
  /** How far the card of the step is. */
  state?: 'done' | 'doing' | 'next' | 'waiting';
}

const MIN_ZOOM = 0.65; // smaller than that, names are hard to read

const PITCH = NODE.height + GAP.y;
const EDGE = 48; // px from the edge of the view in which dragging scrolls it

/** A spot for a dragged step, and how to show it. */
interface Target {
  spot: Spot;
  /** The row it joins, or the one it goes above. */
  row: number;
  hint: string;
}

/** Where a step ends up when the middle of its box is let go at x, y. Null when that changes nothing. */
function targetAt(nodes: FlowNode[], { rows, at }: Flow, id: number, x: number, y: number): Target | null {
  const row = Math.max(0, Math.min(rows.length - 1, Math.round((y - NODE.height / 2) / PITCH)));
  const distance = y - (row * PITCH + NODE.height / 2);
  let target: Target;
  if (Math.abs(distance) <= NODE.height / 2 + 4) {
    if (rows[row].includes(id)) return null;
    const middle = (other: number) => at.get(other)!.x + NODE.width / 2;
    const beside = rows[row].reduce((a, b) => (Math.abs(middle(b) - x) < Math.abs(middle(a) - x) ? b : a));
    target = { spot: { beside, isLeft: x < middle(beside) }, row, hint: tr("동시에 진행: {0}", { 0: nodes.find((n) => n.id === beside)!.title }) };
  } else {
    const below = distance < 0 ? row : row + 1;
    const others = (i: number) => (rows[i] ?? []).filter((other) => other !== id);
    const spot = { above: others(below - 1), below: others(below) };
    // Right above or below its own row, where it is alone.
    if ((below > 0 && !spot.above.length) || (below < rows.length && !spot.below.length)) return null;
    target = { spot, row: below, hint: !below ? tr("맨 처음에 넣기") : below === rows.length ? tr("맨 마지막에 넣기") : tr("이 사이에 넣기") };
  }
  const key = (list: { id: number; after: number[] }[]) => JSON.stringify(list.map((n) => [n.id, n.after.toSorted()]).sort());
  return key(moveStep(nodes, id, target.spot)) === key(withoutDetours(nodes)) ? null : target;
}

/** The links on the critical path, as `1-2`. A delay is passed on only along those that no other way leads around. */
export function criticalLinks(nodes: { id: number; after: number[]; together?: number[]; isCritical: boolean }[]): Set<string> {
  const ids = new Set(nodes.filter((n) => n.isCritical).map((n) => n.id));
  return new Set(withoutDetours(nodes).flatMap((n) => (ids.has(n.id) ? n.after.filter((id) => ids.has(id) && !isTogether(n, id)).map((id) => `${id}-${n.id}`) : [])));
}

/** Steps as boxes, from top to bottom, with lines from what comes first. `nodes` are in order. */
export function FlowChart(props: {
  nodes: FlowNode[];
  selected?: number | null;
  onPick: (id: number) => void;
  /** A step pressed twice: a look at its card, where it has one. */
  onOpen?: (id: number) => void;
  onLeave?: () => void;
  /** Lets boxes be dragged to another place. */
  onMove?: (id: number, spot: Spot) => void;
  /** Lets a box be dragged out to the trash, an element of class 'trash' anywhere on the page, to delete it. */
  onTrash?: (id: number) => void;
  /** While a box is dragged: whether it is over the trash. Null when it is let go. */
  onOverTrash?: (isOver: boolean | null) => void;
  /** Lets the assignee be chosen right on a box. */
  assign?: { users: User[]; me: User; members?: number[] | null; isDisabled: boolean; onChange: (id: number, assigneeId: number | null) => void };
}) {
  const { nodes, selected, assign } = props;
  const links = JSON.stringify(nodes.map(({ id, after }) => ({ id, after })));
  const flow = useMemo(() => arrange(JSON.parse(links)), [links]);
  const critical = useMemo(() => criticalLinks(nodes), [nodes]);
  const [room, setRoom] = useState(Infinity);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    watch.observe(area.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    area.current!.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected, links]);

  const sheet = useRef<HTMLDivElement>(null);
  /** `out`: where the pointer is, when it has left the chart, as the box itself cannot be seen there. */
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; target: Target | null; out: { x: number; y: number } | null } | null>(null);
  const wasDragged = useRef(false); // until the next press: a drag ends with a click, which should not open the step
  const stop = useRef<() => void>(undefined);
  // The steps may change while one is dragged, for instance by someone else.
  const latest = useRef({ nodes, flow, onMove: props.onMove, onTrash: props.onTrash, onOverTrash: props.onOverTrash });
  useEffect(() => {
    latest.current = { nodes, flow, onMove: props.onMove, onTrash: props.onTrash, onOverTrash: props.onOverTrash };
  });
  useEffect(() => () => stop.current?.(), []);

  function startDrag(e: ReactPointerEvent<HTMLButtonElement>, id: number) {
    wasDragged.current = false;
    if (!props.onMove || e.button || e.pointerType === 'touch') return;
    const view = area.current!;
    const button = e.currentTarget;
    const { pointerId } = e;
    const from = { x: e.clientX, y: e.clientY };
    let { clientX, clientY } = e;
    let frame = 0;
    let target: Target | null = null;
    let inTrash = false;

    /** Where the pointer is on the sheet, which may be zoomed and scrolled. */
    const pointer = () => {
      const { left, top, width } = sheet.current!.getBoundingClientRect();
      const scale = width / latest.current.flow.width;
      return { x: (clientX - left) / scale, y: (clientY - top) / scale };
    };
    const home = flow.at.get(id)!;
    const start = pointer();
    const grip = { x: start.x - home.x, y: start.y - home.y };
    const follow = () => {
      const { nodes, flow } = latest.current;
      if (!flow.at.has(id)) return end(); // it was deleted
      const at = pointer();
      const x = at.x - grip.x;
      // Not further than it takes to go first or last, or the view would scroll on forever.
      const y = Math.max(-NODE.height / 2 - 12, Math.min(flow.height - NODE.height / 2 + 12, at.y - grip.y));
      const { top, bottom, left, right } = view.getBoundingClientRect();
      const isOut = clientX < left || clientX > right || clientY < top || clientY > bottom;
      const wasInTrash = inTrash;
      inTrash = !!latest.current.onTrash && isOverTrash(clientX, clientY);
      if (inTrash !== wasInTrash) latest.current.onOverTrash?.(inTrash);
      target = inTrash ? null : targetAt(nodes, flow, id, x + NODE.width / 2, y + NODE.height / 2);
      setDrag({ id, x, y, target, out: isOut ? { x: clientX, y: clientY } : null });
    };
    const scroll = () => {
      const { top, bottom, left, right } = view.getBoundingClientRect();
      const push = (low: number, high: number, at: number) => (at < low + EDGE ? -8 : at > high - EDGE ? 8 : 0);
      const { scrollTop, scrollLeft } = view;
      view.scrollBy(push(left, right, clientX), push(top, bottom, clientY));
      if (view.scrollTop !== scrollTop || view.scrollLeft !== scrollLeft) follow();
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      ({ clientX, clientY } = e);
      if (!frame) {
        if (Math.hypot(clientX - from.x, clientY - from.y) < 6) return;
        button.setPointerCapture(pointerId);
        wasDragged.current = true;
        latest.current.onOverTrash?.(false);
        frame = requestAnimationFrame(scroll);
      }
      follow();
    };
    const end = () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', drop);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', onKey, true);
      if (frame) latest.current.onOverTrash?.(null);
      setDrag(null);
    };
    const drop = () => {
      const isTrashed = inTrash;
      end();
      if (isTrashed) latest.current.onTrash?.(id);
      else if (target) latest.current.onMove?.(id, target.spot);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !frame) return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', drop);
    addEventListener('pointercancel', end);
    addEventListener('keydown', onKey, true);
    stop.current = end;
  }

  const near = drag?.target && 'beside' in drag.target.spot ? drag.target.spot.beside : null;
  const lifted = drag?.out && nodes.find((n) => n.id === drag.id);
  return (
    <div className="flow" data-dragging={!!drag || undefined} ref={area} onClick={(e) => e.target === e.currentTarget && props.onLeave?.()}>
      <div className="flow-sheet" ref={sheet} style={{ width: flow.width, height: flow.height, zoom: Math.max(MIN_ZOOM, Math.min(1, room / flow.width)) }} onClick={(e) => e.target === e.currentTarget && props.onLeave?.()}>
        <svg width={flow.width} height={flow.height} aria-hidden="true">
          <defs>
            {['', '-critical'].map((kind) => (
              <marker key={kind} id={`arrow${kind}`} className={`arrow${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0 0 8 4 0 8z" />
              </marker>
            ))}
          </defs>
          {flow.lines
            .map((line) => ({ ...line, critical: critical.has(`${line.from}-${line.to}`), together: !!nodes.find((n) => n.id === line.to)?.together?.includes(line.from) }))
            .sort((a, b) => Number(a.critical) - Number(b.critical))
            .map((line) => (
              <path key={`${line.from}-${line.to}`} d={line.path} data-critical={line.critical || undefined} data-together={line.together || undefined} data-loose={(drag && (line.from === drag.id || line.to === drag.id)) || undefined} markerEnd={`url(#arrow${line.critical ? '-critical' : ''})`} />
            ))}
        </svg>
        {drag && <div className="flow-home" style={{ left: flow.at.get(drag.id)?.x, top: flow.at.get(drag.id)?.y, width: NODE.width, height: NODE.height }} />}
        {drag?.target && (
          <>
            <div
              className={near === null ? 'flow-between' : 'flow-row'}
              style={near === null ? { top: Math.max(-8, drag.target.row * PITCH - GAP.y / 2) } : { top: drag.target.row * PITCH - 9, height: NODE.height + 18 }}
            />
            <p className="flow-hint" style={{ left: drag.x + NODE.width / 2, top: drag.y + NODE.height + 6 }}>{drag.target.hint}</p>
          </>
        )}
        {nodes.map((n, i) => {
          const { x, y } = flow.at.get(n.id)!;
          const isDragged = drag?.id === n.id;
          return (
            <div
              key={n.id}
              className="flow-node"
              style={{ left: isDragged ? drag.x : x, top: isDragged ? drag.y : y, width: NODE.width, height: NODE.height }}
              data-dragged={isDragged || undefined}
              data-near={n.id === near || undefined}
              data-movable={!!props.onMove || undefined}
              data-selected={n.id === selected || undefined}
              data-critical={n.isCritical || undefined}
              data-state={n.state}
            >
              {n.slack > 0 && n.state !== 'done' && <span className="slack-mark">{tr("여유 ")}{n.slack}{tr("일")}</span>}
              {/* Covers the whole box, except for the assignee. */}
              <button
                title={props.onOpen ? tr("{0} · 두 번 눌러 카드 보기", { 0: n.title }) : n.title}
                aria-pressed={n.id === selected}
                onPointerDown={(e) => startDrag(e, n.id)}
                // The second press of two is for the card, not to close what the first opened.
                onClick={(e) => (wasDragged.current && e.detail > 0) || (props.onOpen && e.detail > 1) || props.onPick(n.id)}
                onDoubleClick={() => !wasDragged.current && props.onOpen?.(n.id)}
              ><span>{i + 1}</span> {n.title}</button>
              <small>
                <span className="flow-who" data-empty={!n.assignee || undefined} data-open={(assign && !assign.isDisabled) || undefined}>
                  {n.assignee ? <><Avatar user={n.assignee} size={18} /> <span>{n.assignee.name}</span></> : assign ? <><UserPlus size={14} /> <span>{tr("담당자 지정")}</span></> : <span>{tr("담당자 없음")}</span>}
                  {assign && (
                    <select aria-label={tr("{0} 담당자", { 0: n.title })} title={tr("담당자 지정")} disabled={assign.isDisabled} value={n.assignee?.id ?? ''} onChange={(e) => assign.onChange(n.id, Number(e.target.value) || null)}>
                      <PeopleOptions users={assign.users} me={assign.me} chosen={n.assignee?.id ?? null} members={assign.members} />
                    </select>
                  )}
                </span>
                <span>{n.meta}</span>
              </small>
            </div>
          );
        })}
      </div>
      {lifted && drag.out && <p className="drag-chip" style={{ left: drag.out.x + 12, top: drag.out.y - 40 }}>{lifted.title}</p>}
    </div>
  );
}
