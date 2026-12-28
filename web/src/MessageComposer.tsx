import { t as tr } from './i18n.ts';
import { ArrowUp, LoaderCircle, Square } from 'lucide-react';
import type { ReactNode } from 'react';

/** A shared message field with an inset, circular send/stop control. */
export function MessageComposer({ children, tools, label = tr("보내기"), disabled, busy = false, onSend, onStop, className = '' }: {
  children: ReactNode; tools?: ReactNode; label?: string; disabled?: boolean; busy?: boolean;
  onSend?: () => void; onStop?: () => void; className?: string;
}) {
  const stopping = busy && !!onStop;
  return <div className={'message-composer ' + className}>
    {children}
    <div className="message-composer-actions">
      <div className="message-composer-tools">{tools}</div>
      <button type={onSend || stopping ? 'button' : 'submit'} className="message-send"
        aria-label={stopping ? tr("AI 응답 중지") : label} title={stopping ? tr("AI 응답 중지") : busy ? tr("전송 중") : label + ' (Enter)'}
        aria-busy={busy || undefined} disabled={stopping ? false : disabled || busy}
        onClick={stopping ? onStop : onSend}>
        {stopping ? <Square size={14} fill="currentColor" /> : busy ? <LoaderCircle size={18} className="spin" /> : <ArrowUp size={18} />}
      </button>
    </div>
  </div>;
}
