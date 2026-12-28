import { getLanguage, t as tr, messages, serverText } from './i18n.ts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Invite } from '../../shared/types.ts';
import { api } from './api.ts';
import { CodeInput, ResendCode } from './CodeInput.tsx';
import { Logo } from './Logo.tsx';
import { MoveChecklist, movedText, type Moved } from './Move.tsx';

const copy = messages({
  setup: { title: '관리자 계정 만들기', hint: '처음 만드는 계정이 관리자가 됩니다. 팀원은 나중에 링크로 초대합니다.', button: '시작하기' },
  login: { title: '로그인', hint: '', button: '로그인' },
  join: { title: '팀에 참여하기', hint: '사용할 계정을 만들어 주세요.', button: '계정 만들기' },
  reset: { title: '새 비밀번호 설정', hint: '', button: '비밀번호 바꾸기' },
});

/**
 * Enter sends the form from any field. Typing in Korean, the first Enter only ends the letter being composed and the
 * browser sends nothing; then it is sent once that letter is in.
 */
function sendOnEnter(e: KeyboardEvent<HTMLFormElement>) {
  if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  const form = e.currentTarget;
  if (e.nativeEvent.isComposing || e.keyCode === 229) setTimeout(() => form.requestSubmit());
  else form.requestSubmit();
}

/** Why logging in with an account of the team elsewhere did not work, as the server says it after the page's `#`. */
const ssoErrors = messages({
  state: '로그인한 지 오래되었거나 다른 창에서 시작한 로그인입니다. 다시 시도해 주세요.',
  provider: '로그인 서버와 연결하지 못했습니다. 관리자에게 SSO 설정을 확인해 달라고 하세요.',
  cancel: '로그인을 취소했습니다.',
  email: '로그인 서버가 확인된 이메일을 알려 주지 않아 계정을 찾지 못했습니다.',
  unknown: '이 이메일로 가입한 계정이 없습니다. 관리자에게 초대 링크를 받아 가입해 주세요.',
  inactive: '비활성화된 계정입니다. 관리자에게 문의해 주세요.',
  invite: '만료되었거나 이미 사용한 링크입니다. 관리자에게 새 링크를 요청해 주세요.',
});

/**
 * What the server said after the `#` when it sent the browser back from logging in elsewhere: why not, or the ticket
 * for the code from the app, which comes next. Read once, and taken off the address.
 */
function ssoAnswer(): { error: string; ticket: string | null } {
  const said = new URLSearchParams(location.hash.slice(1));
  const error = said.get('sso-error');
  const ticket = said.get('sso-otp');
  if (error || ticket) history.replaceState(null, '', location.pathname + location.search);
  return { error: error ? (ssoErrors[error as keyof typeof ssoErrors] ?? ssoErrors.provider) : '', ticket };
}

/**
 * `to`: for a link to join, where it leads. `canMailPassword`: who forgot their password can have one mailed. `sso`:
 * the provider of the team's accounts, by OpenID Connect, which logs in, and joins by the link, as well.
 */
export function AuthScreen({ mode, token, to, canMailPassword, sso }: { mode: keyof typeof copy; token?: string; to?: string; canMailPassword?: boolean; sso?: string }) {
  const [answer] = useState(ssoAnswer);
  const [error, setError] = useState(answer.error);
  const [busy, setBusy] = useState(false);
  /** The password was right, and the account also takes a code from an authenticator app. */
  const [ticket, setTicket] = useState<string | null>(answer.ticket);
  /** Joining, a code went to the address they gave, and the account waits for it. */
  const [mailed, setMailed] = useState<{ ticket: string; email: string } | null>(null);
  /** What they wrote, for when they come back from the code to change it. */
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [isForgotten, setForgotten] = useState(false);
  /** They came in with a temporary password, and set their own next. */
  const [renewal, setRenewal] = useState<string | null>(null);
  /** A new server, which takes in all of the old one instead of starting empty. */
  const [isMoving, setMoving] = useState(false);
  const isNew = mode !== 'login';
  // A wrong email or password, which the server does not tell apart: both fields are marked.
  const isWrong = mode === 'login' && !!error;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const path = token ? `/invites/${token}` : `/${mode}`;
      const fields = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
      setFilled(fields);
      // In what language the server is set up: what is made for Korea is there from the start in Korean only.
      if (mode === 'setup' && !token) fields.language = getLanguage();
      const answer = await api<{ otp?: boolean; verify?: boolean; newPassword?: boolean; ticket?: string; email?: string; login?: boolean }>('POST', path, fields);
      if (answer.otp && answer.ticket) {
        setTicket(answer.ticket);
        setBusy(false);
        return;
      }
      if (answer.newPassword && answer.ticket) {
        setRenewal(answer.ticket);
        setBusy(false);
        return;
      }
      if (answer.verify && answer.ticket && answer.email) {
        setMailed({ ticket: answer.ticket, email: answer.email });
        setBusy(false);
        return;
      }
      // A full load starts clean and keeps a card link the person opened before logging in.
      location.assign(token ? (answer.login ? '/?reset' : '/') : location.pathname);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const backToLogin = () => {
    setTicket(null);
    setRenewal(null);
    setForgotten(false);
    setFilled((f) => ({ email: f.email ?? '' }));
  };
  if (isMoving) return <MoveInStep onBack={() => setMoving(false)} />;
  if (renewal) return <NewPasswordStep ticket={renewal} onBack={backToLogin} />;
  if (ticket) return <OtpStep ticket={ticket} onBack={() => setTicket(null)} onTemp={setRenewal} />;
  if (isForgotten && canMailPassword) {
    return <ForgotStep email={filled.email ?? ''} onBack={(email) => { backToLogin(); setFilled({ email }); }} />;
  }
  if (mailed && token) return <EmailStep token={token} {...mailed} onBack={() => setMailed(null)} />;
  const hint = mode === 'login' && new URLSearchParams(location.search).has('reset') ? tr("비밀번호를 바꿨습니다. 새 비밀번호로 로그인한 뒤 인증 앱의 코드를 입력하세요.") : copy[mode].hint;

  const ssoStart = sso && (mode === 'login' || mode === 'join') ? `/api/oidc/start${token ? `?invite=${encodeURIComponent(token)}` : ''}` : null;
  return (
    <Frame title={copy[mode].title} hint={to ? `${to} ${hint}` : hint} isTitleHidden={mode === 'login'}>
      {ssoStart && (
        <>
          <a className="button sso-button" href={ssoStart}>{mode === 'join' ? tr("{0} 계정으로 가입", { 0: sso }) : tr("{0} 계정으로 로그인", { 0: sso })}</a>
          {/* Its error is said by the form below, where the others are too. */}
          <p className="auth-or" aria-hidden="true"><span>{mode === 'join' ? tr("또는 비밀번호로 가입") : tr("또는 이메일로 로그인")}</span></p>
        </>
      )}
      <form onSubmit={submit} onKeyDown={sendOnEnter}>
        {(mode === 'setup' || mode === 'join') && (
          <label>{tr("이름 ")}<input name="name" required maxLength={40} autoComplete="name" autoFocus defaultValue={filled.name} />
          </label>
        )}
        {mode !== 'reset' && (
          <label>{tr("이메일 ")}<input name="email" type="email" required autoComplete="username" autoFocus={mode === 'login'} aria-invalid={isWrong || undefined} defaultValue={filled.email} />
          </label>
        )}
        <label>{tr("비밀번호 ")}<input
            name="password"
            type="password"
            required
            minLength={isNew ? 8 : undefined}
            autoComplete={isNew ? 'new-password' : 'current-password'}
            autoFocus={mode === 'reset'}
            aria-invalid={isWrong || undefined}
            defaultValue={filled.password}
          />
          {isNew && <small>{tr("8자 이상")}</small>}
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{copy[mode].button}</button>
        {mode === 'setup' && !token && <button type="button" className="auth-aside" onClick={() => setMoving(true)}>{tr("기존 서버에서 가져오기")}</button>}
        {mode === 'login' &&
          (isForgotten ? (
            <p className="auth-aside" role="status">{tr("관리자에게 비밀번호 재설정 링크를 요청하세요.")}</p>
          ) : (
            <button
              type="button"
              className="auth-aside"
              onClick={(e) => {
                // What is in the email field goes along, to have the password sent there.
                setFilled({ email: (e.currentTarget.form?.elements.namedItem('email') as HTMLInputElement | null)?.value ?? '' });
                setForgotten(true);
              }}
            >{tr("비밀번호를 잊으셨나요?")}</button>
          ))}
      </form>
    </Frame>
  );
}

/**
 * A new server takes in the file that the old one made under 관리 → 백업. The server checks all of it, then starts again
 * to put it in place, after which everyone logs in with the account they had.
 */
function MoveInStep({ onBack }: { onBack: () => void }) {
  const [error, setError] = useState('');
  /** How much of the file has gone, from 0 to 1, while it goes. */
  const [sent, setSent] = useState<number | null>(null);
  const [moved, setMoved] = useState<(Moved & { restarts: boolean }) | null>(null);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sent !== null) return;
    const form = new FormData(e.currentTarget);
    const file = form.get('file') as File | null;
    if (!file?.size) return setError(tr("이사용 파일을 골라 주세요."));
    setError('');
    setSent(0);
    // Not fetch: only this tells how much of a large file has gone.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/move/in');
    xhr.setRequestHeader('x-mira', '1');
    xhr.setRequestHeader('x-mira-passphrase', encodeURIComponent(String(form.get('passphrase') ?? '')));
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (p) => p.lengthComputable && setSent(p.loaded / p.total);
    xhr.onload = () => {
      const data = (() => {
        try {
          return JSON.parse(xhr.responseText);
        } catch {
          return {};
        }
      })();
      setSent(null);
      if (xhr.status >= 200 && xhr.status < 300) setMoved(data);
      else setError(serverText(data, '요청을 처리하지 못했습니다.'));
    };
    xhr.onerror = () => {
      setSent(null);
      setError(tr("서버에 연결할 수 없습니다. 네트워크를 확인해 주세요."));
    };
    xhr.send(file);
  };

  if (moved) return <MovedInStep moved={moved} />;
  return (
    <Frame title={tr("기존 서버에서 가져오기")} hint={tr("기존 서버의 관리 → 백업과 이사 → 다른 서버로 이사에서 만든 파일을 올립니다. 계정, 보드, 첨부파일과 모든 기록이 옮겨지고, 기존 계정으로 로그인합니다.")}>
      <form onSubmit={submit}>
        <label>{tr("이사용 파일 ")}<input name="file" type="file" accept=".mira" required disabled={sent !== null} />
        </label>
        <label>{tr("파일 암호 ")}<input name="passphrase" type="password" required autoComplete="off" disabled={sent !== null} />
        </label>
        {sent !== null && (
          <>
            <progress className="move-progress" value={sent} max={1} aria-label={tr("올린 만큼")} />
            <small role="status">{sent < 1 ? tr("올리는 중… {0}%", { 0: Math.floor(sent * 100) }) : tr("파일을 풀어 하나씩 확인하는 중…")}</small>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary" disabled={sent !== null}>{tr("가져오기")}</button>
        <button type="button" className="auth-aside" disabled={sent !== null} onClick={onBack}>{tr("새로 시작하기로 돌아가기")}</button>
      </form>
    </Frame>
  );
}

/** What came over, while the server starts again; then on to logging in. */
function MovedInStep({ moved }: { moved: Moved & { restarts: boolean } }) {
  const [isBack, setBack] = useState(false);
  const [isLate, setLate] = useState(!moved.restarts);
  useEffect(() => {
    const started = Date.now();
    let isOver = false;
    const look = async () => {
      // Down while it starts again, and then the old accounts are there.
      const me = await fetch('/api/me').then((r) => (r.ok ? r.json() : null), () => null);
      if (isOver) return;
      if (me && me.needsSetup === false) return setBack(true);
      if (Date.now() - started > 60_000) setLate(true);
      setTimeout(look, 2000);
    };
    setTimeout(look, 1500);
    return () => {
      isOver = true;
    };
  }, []);
  return (
    <Frame title={tr("옮겨 왔습니다")} hint={movedText(moved)}>
      {isBack ? (
        <p role="status">{tr("서버가 다시 시작했습니다. 기존 계정으로 로그인하세요.")}</p>
      ) : (
        <p role="status" className="muted">{isLate ? tr("서버가 저절로 다시 시작되지 않았습니다. 서버를 직접 다시 실행하면 가져온 자료가 들어갑니다.") : tr("자료를 넣으려고 서버를 다시 시작하는 중…")}</p>
      )}
      <small>{tr("로그인한 뒤 확인할 것:")}</small>
      <MoveChecklist />
      <button className="button primary" disabled={!isBack} onClick={() => location.assign('/')}>{tr("로그인하기")}</button>
    </Frame>
  );
}

/** The second step of logging in: six digits from the authenticator app, after which the app opens. */
function OtpStep({ ticket, onBack, onTemp }: { ticket: string; onBack: () => void; onTemp: (ticket: string) => void }) {
  return (
    <Frame title={tr("2단계 인증")} hint={tr("휴대폰의 인증 앱(Google Authenticator 등)에서 Mira Task의 6자리 코드를 입력하세요. 다 입력하면 바로 확인합니다.")}>
      <form onSubmit={(e) => e.preventDefault()}>
        <CodeInput
          label={tr("인증 코드")}
          send={async (code) => {
            const answer = await api<{ newPassword?: boolean; ticket?: string }>('POST', '/login/otp', { ticket, code });
            if (answer.newPassword && answer.ticket) return onTemp(answer.ticket); // in with a temporary password
            location.assign(location.pathname); // on to where they were going
          }}
        />
        <small>{tr("휴대폰을 잃어버렸다면 관리자에게 2단계 인증 해제를 요청하세요.")}</small>
        <button type="button" className="auth-aside" onClick={onBack}>{tr("다른 계정으로 로그인")}</button>
      </form>
    </Frame>
  );
}

/** Joining, the second step: the six digits mailed to the address they gave, after which the account is made. */
function EmailStep({ token, ticket, email, onBack }: { token: string; ticket: string; email: string; onBack: () => void }) {
  return (
    <Frame title={tr("이메일 확인")} hint={tr("{0}(으)로 보낸 6자리 인증번호를 10분 안에 입력하세요. 다 입력하면 바로 가입됩니다.", { 0: email })}>
      <form onSubmit={(e) => e.preventDefault()}>
        <CodeInput
          label={tr("인증번호")}
          send={async (code) => {
            await api('POST', `/invites/${token}/verify`, { ticket, code });
            location.assign('/');
          }}
        />
        <small>{tr("메일이 오지 않으면 스팸함도 확인해 주세요.")}</small>
        <div className="auth-asides">
          <ResendCode ticket={ticket} className="auth-aside" />
          <button type="button" className="auth-aside" onClick={onBack}>{tr("이메일 바꾸기")}</button>
        </div>
      </form>
    </Frame>
  );
}

/** A password for one login, mailed to the address of the account. Whether there is one, it does not tell. */
function ForgotStep({ email: given, onBack }: { email: string; onBack: (email: string) => void }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [email, setEmail] = useState(given);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('POST', '/password/forgot', { email });
      setSentTo(email.trim());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <Frame title={tr("메일을 확인하세요")} hint={tr("{0}(으)로 가입한 계정이 있으면 임시 비밀번호를 보냈습니다. 30분 안에 그 비밀번호로 로그인한 뒤 새 비밀번호를 정하세요.", { 0: sentTo })}>
        <small>{tr("메일이 오지 않으면 스팸함도 확인해 주세요. 지금 쓰는 비밀번호는 그대로입니다.")}</small>
        <button className="button primary" autoFocus onClick={() => onBack(sentTo)}>{tr("로그인하기")}</button>
      </Frame>
    );
  }
  return (
    <Frame title={tr("비밀번호 찾기")} hint={tr("가입한 이메일을 입력하면 한 번만 쓰는 임시 비밀번호를 보내 드립니다.")}>
      <form onSubmit={submit}>
        <label>{tr("이메일 ")}<input name="email" type="email" required autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{tr("임시 비밀번호 받기")}</button>
        <button type="button" className="auth-aside" onClick={() => onBack(email)}>{tr("로그인으로 돌아가기")}</button>
      </form>
    </Frame>
  );
}

/** In with a temporary password, which is used up: a password of their own, after which the app opens. */
function NewPasswordStep({ ticket, onBack }: { ticket: string; onBack: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const { password, again } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (password !== again) return setError(tr("새 비밀번호 두 개가 서로 다릅니다."));
    setBusy(true);
    setError('');
    try {
      await api('POST', '/login/password', { ticket, password });
      location.assign(location.pathname); // on to where they were going
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Frame title={tr("새 비밀번호 정하기")} hint={tr("임시 비밀번호는 이제 쓸 수 없습니다. 앞으로 쓸 비밀번호를 정하면 바로 시작합니다.")}>
      <form onSubmit={submit} onKeyDown={sendOnEnter}>
        <label>{tr("새 비밀번호 ")}<input name="password" type="password" required minLength={8} autoComplete="new-password" autoFocus />
          <small>{tr("8자 이상")}</small>
        </label>
        <label>{tr("새 비밀번호 확인 ")}<input name="again" type="password" required minLength={8} autoComplete="new-password" />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{tr("비밀번호 정하고 시작하기")}</button>
        <button type="button" className="auth-aside" onClick={onBack}>{tr("처음부터 다시 로그인")}</button>
      </form>
    </Frame>
  );
}

export function InviteScreen({ token, sso }: { token: string; sso?: string }) {
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api<Invite>('GET', `/invites/${token}`) });
  if (invite.isPending) return null;
  if (!invite.data) {
    return (
      <Frame title={tr("링크를 사용할 수 없습니다")} hint={invite.error?.message}>
        <a className="button" href="/">{tr("로그인 화면으로")}</a>
      </Frame>
    );
  }
  const { data } = invite;
  const to = data.kind === 'join' && data.to ? tr("{0} 보드에서 함께 일합니다.", { 0: data.to }) : undefined;
  return <AuthScreen mode={data.kind} token={token} to={to} sso={sso} />;
}

/**
 * The mark over a card that holds the form. `isTitleHidden`: the title says what the button does, and is left to
 * screen readers.
 */
function Frame({ title, hint, isTitleHidden, children }: { title: string; hint?: string; isTitleHidden?: boolean; children: ReactNode }) {
  return (
    <div className="auth">
      <p className="brand">
        <Logo /> Mira Task
      </p>
      <div className="auth-card">
        <h1 className={isTitleHidden ? 'hidden-title' : undefined}>{title}</h1>
        {hint && <p className="muted">{hint}</p>}
        {children}
      </div>
    </div>
  );
}
