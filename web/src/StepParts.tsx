import { t as tr } from './i18n.ts';
import { Plus, X } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { allBefore, isTogether, MAX_DAYS, MAX_STEPS, plan, type Step, withoutSlack, withSlack } from '../../shared/process.ts';
import type { User } from '../../shared/types.ts';
import { Avatar, ConfirmButton, EditableText, isEnter, PeopleOptions } from './ui.tsx';

/** What a step of a process is made of, for templates and for boards alike. */

export const NEW_STEP = '새 단계';

export const Progress = ({ done, total }: { done: number; total: number }) => (
  <span className="progress" title={tr("{0}개 중 {1}개 완료", { 0: total, 1: done })}><i style={{ '--part': done / total } as CSSProperties} /> {done}/{total}</span>
);

export interface StepEdit {
  step: Step;
  steps: Step[];
  users: User[];
  me: User;
  /** Who may be given the step: on a board, who works on it. */
  members?: number[] | null;
  onChange: (edit: (step: Step) => Partial<Step>) => void;
}

export const StepTitle = ({ step, onChange }: StepEdit) => (
  <EditableText className="panel-title" label={tr("단계 이름")} required maxLength={200} value={step.title} autoFocus={step.title === NEW_STEP} isSelected={step.title === NEW_STEP} onSave={(title) => onChange(() => ({ title }))} />
);

export function StepFields({ step, users, me, members, onChange }: StepEdit) {
  const assignee = users.find((u) => u.id === step.assigneeId);
  const [days, setDays] = useState<string | null>(null);
  const saveDays = () => {
    const next = Math.min(MAX_DAYS, Math.max(1, Math.round(Number(days)) || 1));
    if (days !== null && next !== step.days) onChange(() => ({ days: next }));
    setDays(null);
  };
  return (
    <>
      <label className="prop" data-empty={!assignee || undefined}>
        <span className="prop-name">{tr("담당자")}</span>
        {assignee && <Avatar user={assignee} size={20} />}
        <select aria-label={tr("담당자")} value={step.assigneeId ?? ''} onChange={(e) => { const assigneeId = Number(e.target.value) || null; onChange(() => ({ assigneeId })); }}>
          <PeopleOptions users={users} me={me} chosen={step.assigneeId} members={members} />
        </select>
      </label>
      <label className="prop" title={tr("주말과 공휴일을 뺀 근무일")}>
        <span className="prop-name">{tr("걸리는 날")}</span>
        <input type="number" min={1} max={MAX_DAYS} aria-label={tr("걸리는 날")} value={days ?? step.days} onChange={(e) => setDays(e.target.value)} onBlur={saveDays} onKeyDown={(e) => isEnter(e) && saveDays()} />{tr("일 ")}</label>
    </>
  );
}

export interface Planned {
  step: Step;
  steps: Step[];
  /** Changes the order of the steps. */
  onPlan: (edit: (steps: Step[]) => Step[]) => void;
}

/** Whether a step may be late, with a button to have it the other way. */
export function Slack({ step, steps, onPlan }: Planned) {
  const { slots, days } = plan(steps);
  const { slack, isCritical } = slots.get(step.id)!;
  // Not possible when nothing takes as long.
  const relaxed = !slack && withSlack(steps, step.id);
  const longer = slack ? plan(withoutSlack(steps, step.id)).days - days : 0;
  return (
    <p className="slack" data-critical={isCritical || undefined}>
      {slack ? tr("일반 작업입니다. 근무일 {0}일까지 늦어져도 전체 일정은 그대로입니다.", { 0: slack }) : tr("크리티컬 패스에 있는 단계입니다. 하루 늦어지면 전체 일정도 하루 늦어집니다.")}
      {relaxed && <button className="button small" title={tr("바로 다음 단계가 이 단계가 끝나기를 기다리지 않고 함께 시작하게 바꿉니다")} onClick={() => onPlan((steps) => withSlack(steps, step.id) ?? steps)}>{tr("일반 작업으로 바꾸기")}</button>}
      {slack > 0 && (
        <button className="button small" title={tr("함께 시작하던 다음 단계가 이 단계가 끝나기를 기다리게 바꿉니다")} onClick={() => onPlan((steps) => withoutSlack(steps, step.id))}>{tr("크리티컬 패스로 바꾸기")}{longer > 0 && tr(" (전체 +{0}일)", { 0: longer })}
        </button>
      )}
    </p>
  );
}

/** Which steps have to be done first. */
export function Before({ step, steps, onChange }: StepEdit) {
  const isLater = (id: number) => allBefore(steps, id).has(step.id);
  return (
            <ul className="before">
              {steps.filter((s) => s.id !== step.id).map((s) => (
                <li key={s.id}>
                  <label title={isLater(s.id) ? tr("이 단계가 끝나야 시작하는 일이라 고를 수 없습니다") : undefined}>
                    <input
                      type="checkbox"
                      checked={step.after.includes(s.id)}
                      disabled={isLater(s.id)}
                      onChange={(e) => {
                        const isOn = e.target.checked;
                        onChange(({ after, together = [] }) => (isOn ? { after: [...new Set([...after, s.id])] } : { after: after.filter((id) => id !== s.id), together: together.filter((id) => id !== s.id) }));
                      }}
                    />
                    <span className="card-key">{steps.indexOf(s) + 1}</span> {s.title}
                  </label>
                  {step.after.includes(s.id) && (
                    <button
                      className="link-kind"
                      aria-pressed={isTogether(step, s.id)}
                      aria-label={`${s.title}: ${isTogether(step, s.id) ? tr("함께 시작") : tr("끝나야 시작")}`}
                      title={isTogether(step, s.id) ? tr("'{0}' 단계와 함께 시작합니다. 누르면 끝나야 시작합니다.", { 0: s.title }) : tr("'{0}' 단계가 끝나야 시작합니다. 누르면 함께 시작합니다.", { 0: s.title })}
                      onClick={() => onChange(({ together = [] }) => ({ together: isTogether(step, s.id) ? together.filter((id) => id !== s.id) : [...together, s.id] }))}
                    >
                      {isTogether(step, s.id) ? tr("함께 시작") : tr("끝나야 시작")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
  );
}

/** Below the flow chart of a template: the chosen step, all there is to it. */
export function TemplateStep(props: StepEdit & Planned & {
  onAddNext: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { step, steps, onChange } = props;
  return (
    <section className="step step-drawer" aria-label={tr("단계: {0}", { 0: step.title })}>
      <header>
        <span className="card-key">{steps.indexOf(step) + 1}{tr("단계")}</span>
        <StepTitle {...props} />
        <button className="icon-button" aria-label={tr("닫기")} title={tr("닫기 (Esc)")} onClick={props.onClose}><X size={18} /></button>
      </header>
      <div className="props"><StepFields {...props} /></div>
      <div className="step-more">
        <Slack {...props} />
        <section aria-label={tr("할 일")}>
          <h3>{tr("할 일")}</h3>
          <EditableText multiline className="step-note" label={tr("할 일")} placeholder={tr("이 단계에서 할 일을 적으면 카드의 본문이 됩니다.")} maxLength={5000} value={step.note} onSave={(note) => onChange(() => ({ note: note.trim() }))} />
        </section>
        {steps.length > 1 && (
          <section aria-label={tr("선행 단계")}>
            <h3>{tr("선행 단계")}</h3>
            <Before {...props} />
          </section>
        )}
      </div>
      <div className="form-actions">
        <button className="button small" disabled={steps.length >= MAX_STEPS} onClick={props.onAddNext}><Plus size={16} />{tr(" 다음 단계 추가")}</button>
        <ConfirmButton className="button small danger" confirmText={tr("정말 삭제")} onConfirm={props.onDelete}>{tr("단계 삭제")}</ConfirmButton>
      </div>
    </section>
  );
}
