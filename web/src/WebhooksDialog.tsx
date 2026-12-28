import { t as tr, messages } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { type Board, type Webhook, WEBHOOK_EVENTS, type WebhookEvent } from '../../shared/types.ts';
import { api, queryClient, useAction } from './api.ts';
import { formatTime } from './format.ts';
import { LinkBox } from './TeamDialog.tsx';
import { ConfirmButton, Dialog, toast } from './ui.tsx';

const EVENT_NAMES: Record<WebhookEvent, string> = messages({
  'card.created': '카드 생성',
  'card.updated': '카드 수정',
  'card.moved': '컬럼 이동',
  'card.deleted': '카드 삭제',
  'comment.created': '댓글',
});

/**
 * 웹훅: addresses told of what changes on a board, which its owners who are admins give. What is sent is signed with
 * the secret shown when one is made, which is not shown again.
 */
export function WebhooksDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const key = ['webhooks', board.id];
  const hooks = useQuery({ queryKey: key, queryFn: () => api<Webhook[]>('GET', `/boards/${board.id}/webhooks`), staleTime: 0 });
  const action = useAction();
  const [events, setEvents] = useState<Set<WebhookEvent>>(new Set(['card.created', 'card.moved', 'comment.created']));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** The secret of the one just made. */
  const [made, setMade] = useState<{ url: string; secret: string } | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError('');
    try {
      const url = String(new FormData(form).get('url'));
      const hook = await api<Webhook & { secret: string }>('POST', `/boards/${board.id}/webhooks`, { url, events: [...events] });
      setMade({ url: hook.url, secret: hook.secret });
      form.reset();
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ping = async (h: Webhook) => {
    try {
      const r = await api<Webhook>('POST', `/webhooks/${h.id}/ping`);
      toast(r.status !== null && r.status < 300 ? tr("시험 알림을 보냈습니다. 응답 {0}", { 0: r.status }) : tr("시험 알림이 실패했습니다: {0}", { 0: resultOf(r) }));
    } catch (err) {
      toast((err as Error).message);
    }
    refresh();
  };
  const toggle = (event: WebhookEvent, on: boolean) => setEvents((s) => {
    const next = new Set(s);
    if (on) next.add(event);
    else next.delete(event);
    return next;
  });

  return (
    <Dialog label={tr("{0} 웹훅", { 0: board.name })} className="team-dialog webhooks-dialog" onClose={onClose}>
      <h2>{tr("{0} 웹훅", { 0: board.name })}</h2>
        <p className="muted">{tr("이 보드에서 일이 생기면 정한 주소로 JSON을 POST로 보냅니다. 받는 쪽은 X-Mira-Signature 헤더로 Mira Task가 보냈는지 확인할 수 있습니다. 응답이 없거나 5xx면 두 번 더 보냅니다.")}</p>
        {hooks.data && hooks.data.length > 0 && (
          <ul className="webhook-list">
            {hooks.data.map((h) => (
              <li key={h.id}>
                <div>
                  <strong className="webhook-url">{h.url}</strong>
                  <p className="muted">{h.events.map((e) => EVENT_NAMES[e]).join(', ')}</p>
                  <p className="muted" data-failed={h.sentAt !== null && !(h.status !== null && h.status < 300) || undefined}>
                    {h.sentAt === null ? tr("아직 보낸 적이 없습니다") : tr("{0} 보냄 · {1}", { 0: formatTime(h.sentAt), 1: resultOf(h) })}
                  </p>
                </div>
                <div className="member-actions">
                  <button className="button small" onClick={() => void ping(h)}>{tr("시험 보내기")}</button>
                  <ConfirmButton className="button small" confirmText={tr("정말 지우기")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/webhooks/${h.id}` }, { onSuccess: refresh })}>{tr("지우기")}</ConfirmButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        {made && <LinkBox link={{ title: tr("{0}의 서명 비밀값: 지금만 보입니다. 받는 쪽에 넣어 두세요.", { 0: made.url }), url: made.secret }} />}
        <h3>{tr("웹훅 추가")}</h3>
        <form className="webhook-form" onSubmit={add}>
          <label>{tr("받을 주소")}<input name="url" type="url" required maxLength={500} placeholder="https://" /></label>
          <fieldset>
            <legend>{tr("알릴 일")}</legend>
            {WEBHOOK_EVENTS.map((e) => (
              <label key={e} className="check">
                <input type="checkbox" checked={events.has(e)} onChange={(ev) => toggle(e, ev.target.checked)} />
                {EVENT_NAMES[e]}
              </label>
            ))}
          </fieldset>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button primary" disabled={busy || !events.size}>{tr("웹훅 추가")}</button>
        </form>
    </Dialog>
  );
}

/** What came back the last time, in words. */
function resultOf(h: Pick<Webhook, 'status' | 'error'>): string {
  if (h.error) return tr(h.error);
  return h.status === null ? '' : `HTTP ${h.status}`;
}
