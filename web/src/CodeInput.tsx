import { t as tr } from './i18n.ts';
import { useEffect, useState } from 'react';
import { api } from './api.ts';
import { toast } from './ui.tsx';

/**
 * Six digits, sent as soon as the sixth is in: from an authenticator app, or from a mail. Emptied when they were
 * wrong, for the next try.
 */
export function CodeInput({ label, send, autoFocus = true }: { label: string; send: (code: string) => Promise<void>; autoFocus?: boolean }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (typed: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await send(typed);
    } catch (err) {
      setError((err as Error).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label>
        {label}
        <input
          className="otp-input"
          name="code"
          required
          autoFocus={autoFocus}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          readOnly={busy}
          aria-invalid={!!error || undefined}
          value={code}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(digits);
            if (digits.length === 6) void check(digits); // no need to press a button
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            void check(code);
          }}
        />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

const RESEND_SECONDS = 60;

/** Another mail with another code, once a minute has gone by since the last. */
export function ResendCode({ ticket, className }: { ticket: string; className?: string }) {
  const [sentAt, setSentAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const left = Math.max(0, Math.ceil((sentAt + RESEND_SECONDS * 1000 - now) / 1000));
  const isWaiting = left > 0;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isWaiting]);

  const resend = async () => {
    setBusy(true);
    try {
      await api('POST', '/email-codes/resend', { ticket });
      setSentAt(Date.now());
      setNow(Date.now());
      toast(tr("인증번호를 다시 보냈습니다. 이전 번호는 더 이상 쓸 수 없습니다."));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className={className} disabled={busy || left > 0} onClick={() => void resend()}>
      {left > 0 ? tr("다시 보내기 ({0}초)", { 0: left }) : tr("인증번호 다시 보내기")}
    </button>
  );
}
