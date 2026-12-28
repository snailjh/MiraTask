import { t as tr } from './i18n.ts';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { GripVertical, Users } from 'lucide-react';
import { isAdmin, type User } from '../../shared/types.ts';
import { useAction } from './api.ts';
import { Avatar } from './ui.tsx';

const ROOT = 'invitation-root';

const MoveContext = createContext<{ enabled: boolean; pending: boolean; moving: number | null; below: Set<number> }>({ enabled: false, pending: false, moving: null, below: new Set() });

/** Drag controls wrap the existing team table so there is only one people list. */
export function InvitationMoves({ people, enabled, children }: { people: User[]; enabled: boolean; children: ReactNode }) {
  const action = useAction();
  const [moving, setMoving] = useState<number | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor));
  const below = new Set<number>();
  if (moving !== null) {
    below.add(moving);
    for (const id of below) for (const u of people) if (u.invitedBy === id) below.add(u.id);
  }
  const dragged = people.find((u) => u.id === moving);
  if (!enabled) return children;
  return <MoveContext.Provider value={{ enabled, pending: action.isPending, moving, below }}>
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={({ active }) => setMoving(Number(active.id))} onDragCancel={() => setMoving(null)} onDragEnd={({ active, over }) => {
      setMoving(null);
      if (!over || action.isPending) return;
      const user = people.find((u) => u.id === Number(active.id));
      const invitedBy = over.id === ROOT ? null : Number(over.id);
      const parent = people.find((u) => u.id === invitedBy);
      if (!user || user.invitedBy === invitedBy || (invitedBy !== null && (below.has(invitedBy) || !parent || !parent.active || !isAdmin(parent)))) return;
      action.mutate({ method: 'PATCH', path: `/users/${user.id}/inviter`, body: { invitedBy } });
    }} accessibility={{ screenReaderInstructions: { draggable: tr("스페이스 키로 이동을 시작하고 화살표 키로 관리자를 선택하세요. 스페이스 키로 놓거나 Escape 키로 취소하세요.") } }}>
      {children}
      <DragOverlay dropAnimation={null}>{dragged && <div className="invitation-drag"><Avatar user={dragged} /><strong>{dragged.name}</strong><span className="muted">{tr("하위 팀원 함께 이동")}</span></div>}</DragOverlay>
    </DndContext>
    <p className="muted" role="status">{action.isPending ? tr("초대 관계를 저장하고 있습니다.") : tr("최상위에 놓으면 상위 관리자 없이 배치됩니다.")}</p>
  </MoveContext.Provider>;
}

export function InvitationRoot() {
  const { enabled, pending } = useContext(MoveContext);
  const { setNodeRef, isOver } = useDroppable({ id: ROOT, disabled: !enabled || pending });
  if (!enabled) return null;
  return <div ref={setNodeRef} className={`invitation-root${isOver ? ' drop-over' : ''}`}><Users size={16} />{tr("최상위로 이동")}</div>;
}

const HandleContext = createContext<ReactNode>(null);
export function InvitationHandle() {
  return useContext(HandleContext);
}

export function InvitationRow({ user, depth, children }: { user: User; depth: number; children: ReactNode }) {
  const { enabled, pending, moving, below } = useContext(MoveContext);
  const drag = useDraggable({ id: user.id, disabled: !enabled || pending });
  const canDrop = user.active && isAdmin(user) && !below.has(user.id);
  const drop = useDroppable({ id: user.id, disabled: !enabled || pending || !canDrop });
  const handle = enabled ? <button ref={drag.setActivatorNodeRef} className="icon-button invitation-handle" {...drag.attributes} {...drag.listeners} aria-label={tr("{0} 이동", { 0: user.name })} disabled={pending}><GripVertical size={18} /></button> : null;
  return <HandleContext.Provider value={handle}>
    <tr ref={(node) => { drag.setNodeRef(node); drop.setNodeRef(node); }} data-user-id={user.id} data-depth={depth || undefined} data-inactive={!user.active || undefined} className={`${drop.isOver ? 'invitation-over' : ''}${moving === user.id ? ' invitation-moving' : ''}`}>
      {children}
    </tr>
  </HandleContext.Provider>;
}
