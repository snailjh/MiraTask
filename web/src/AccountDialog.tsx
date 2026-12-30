import { getLanguage, t as tr, messages } from './i18n.ts';
import { canNotify, setDesktopNotices, useDesktopNotices } from './desktopNotices.ts';
import { LANGUAGES } from '../../shared/locales.ts';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Monitor, Smartphone, UserRound } from 'lucide-react';
import type { ApiToken, LoginPlace, SsoLogin, User } from '../../shared/types.ts';
import { LinkBox } from './TeamDialog.tsx';
import { api, queryClient, useAction, useAiEnabled, useMe, useTeamAi } from './api.ts';
import { CodeInput, ResendCode } from './CodeInput.tsx';
import { formatDay, formatTime } from './format.ts';
import { setSetting, useSetting } from './settings.ts';
import { SoundSettings } from './SoundSettings.tsx';
import { setPalette, setTheme, type Palette, type Theme } from './theme.ts';
import { Avatar, ConfirmButton, Dialog, toast } from './ui.tsx';
import { toPortrait } from './uploads.ts';

const THEMES: [Theme, string][] = messages([['auto', '시스템 설정'], ['light', '라이트'], ['dark', '다크']]);
const PALETTES: [Palette, string][] = messages([['basic', '기본'], ['brand', 'Mira 브랜드']]);
/** The parts of the dialog, each on a tab of its own, as it grew too long to scroll through. */
const TABS = messages([['profile', '프로필'], ['look', '화면'], ['sound', '소리'], ['mira', '미라'], ['security', '보안']] as const);
type Tab = (typeof TABS)[number][0];

/** Lets people change their own picture, name, email, colors, password and two-step login. */
/** `tab`: the one to open on, the profile by default. */
export function AccountDialog({ me, tab: first = 'profile', onClose }: { me: User; tab?: Tab; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(first);
  const tabs = useRef<HTMLDivElement>(null);
  /** The arrow keys go from tab to tab, as in any tab list. */
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex(([id]) => id === tab) + step + TABS.length) % TABS.length][0];
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`#account-tab-${next}`)?.focus();
  };
  const [name, setName] = useState(me.name);
  const [email, setEmail] = useState(me.email);
  const theme = useSetting('theme');
  const palette = useSetting('palette');
  const language = useSetting('language');
  const autoTranslate = useSetting('autoTranslate');
  const aiEnabled = useAiEnabled('translation');
  const aiSummaries = useSetting('aiSummaries');
  const noticeMail = useSetting('noticeMail');
  const canMailNotices = !!useMe().data?.canMailNotices;
  const hasSummaries = useTeamAi('summaries');
  const isNewEmail = email.trim().toLowerCase() !== me.email;
  /** A code went to the new address, which is taken once it comes back. */
  const [mailed, setMailed] = useState<{ ticket: string; email: string } | null>(null);

  const profile = useForm(tr("저장했습니다."), () => ({ name, ...(isNewEmail && { email }) }), (answer) => {
    if (!answer.verify || !answer.ticket || !answer.email) return;
    setMailed({ ticket: answer.ticket, email: answer.email });
    return tr("{0}(으)로 인증번호를 보냈습니다.", { 0: answer.email });
  });
  const password = useForm(tr("비밀번호를 바꿨습니다. 다른 기기에서는 다시 로그인해야 합니다."), (fields) => {
    if (fields.password !== fields.again) throw new Error(tr("새 비밀번호 두 개가 서로 다릅니다."));
    return {};
  });

  return (
    <Dialog label={tr("내 계정")} className="side-panel account-dialog" onClose={onClose}>
      <h2><UserRound size={18} aria-hidden="true" />{tr("내 계정")}</h2>
      <div className="tabs" role="tablist" aria-label={tr("내 계정 항목")} ref={tabs} onKeyDown={onKey}>
        {TABS.map(([id, name]) => (
          <button key={id} id={`account-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls="account-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>
            {name}
          </button>
        ))}
      </div>
      <div className="tab-panel" id="account-panel" role="tabpanel" aria-labelledby={`account-tab-${tab}`}>
        {tab === 'profile' && (
          <>
          <Portrait me={me} />
          <form onSubmit={profile.submit}>
            <label>{tr("이름 ")}<input required maxLength={40} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>{tr("이메일 ")}<input type="email" required autoComplete="email" value={email} readOnly={!!mailed} onChange={(e) => setEmail(e.target.value)} />
              <small>{tr("로그인할 때 씁니다.")}</small>
            </label>
            {mailed ? (
              <div className="email-code">
                <CodeInput
                  label={tr("새 이메일로 받은 인증번호")}
                  send={async (code) => {
                    await api('POST', '/me/email', { ticket: mailed.ticket, code });
                    setMailed(null);
                    refreshPeople();
                    toast(tr("이메일을 바꿨습니다."));
                  }}
                />
                <small>{tr("10분 안에 입력하세요. 메일이 오지 않으면 스팸함도 확인해 주세요.")}</small>
                <div className="email-code-actions">
                  <ResendCode ticket={mailed.ticket} className="quiet" />
                  <button type="button" className="quiet" onClick={() => { setMailed(null); setEmail(me.email); }}>{tr("취소")}</button>
                </div>
              </div>
            ) : (
              isNewEmail && (
                <label>{tr("현재 비밀번호 ")}<input name="currentPassword" type="password" required autoComplete="current-password" />
                  <small>{tr("이메일을 바꾸려면 필요합니다. 새 이메일로 인증번호를 보냅니다.")}</small>
                </label>
              )
            )}
            {profile.error && <p className="form-error" role="alert">{profile.error}</p>}
            {!mailed && <button className="button primary" disabled={profile.busy || (name.trim() === me.name && !isNewEmail)}>{tr("저장")}</button>}
          </form>
          </>
        )}
        {tab === 'look' && (
          <>
          <h3 id="language-name">{tr("언어")}</h3>
          <select aria-labelledby="language-name" value={language} onChange={(e) => setSetting('language', e.target.value as import('../../shared/locales.ts').LanguageChoice)}>
            <option value="auto">{tr("브라우저 언어에 맞춤")}</option>
            {LANGUAGES.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <p className="muted">{tr("언어는 계정에 저장됩니다. 작업 제목·본문·댓글은 원문을 유지합니다.")}</p>
          {hasSummaries && <>
            <h3 id="ai-summaries-name">{tr('AI 요약')}</h3>
            <div className="segments" role="group" aria-labelledby="ai-summaries-name">
              <button aria-pressed={aiSummaries} onClick={() => setSetting('aiSummaries', true)}>{tr('켜기')}</button>
              <button aria-pressed={!aiSummaries} onClick={() => setSetting('aiSummaries', false)}>{tr('끄기')}</button>
            </div>
            <p className="muted">{tr('끄면 보드·내 작업·주간 보고의 AI 요약이 내 화면에서 사라집니다. 묻기, 글쓰기 같은 다른 AI 기능과 팀의 다른 사람에게는 그대로입니다.')}</p>
          </>}
          {aiEnabled && <>
            <h3 id="content-translation-name">{tr('콘텐츠 자동 번역')}</h3>
            <div className="segments" role="group" aria-labelledby="content-translation-name">
              <button aria-pressed={autoTranslate} onClick={() => setSetting('autoTranslate', true)}>{tr('켜기')}</button>
              <button aria-pressed={!autoTranslate} onClick={() => setSetting('autoTranslate', false)}>{tr('끄기')}</button>
            </div>
            <p className="muted">{tr('작업 제목·본문·댓글·보드 지침서를 내 언어로 읽습니다. 원문은 유지하며, 편집할 때는 원문을 엽니다.')}</p>
          </>}
          {canNotify && <DesktopNotices />}
          {canMailNotices && <>
            <h3 id="notice-mail-name">{tr("알림 메일")}</h3>
            <div className="segments" role="group" aria-labelledby="notice-mail-name">
              <button aria-pressed={noticeMail} onClick={() => setSetting('noticeMail', true)}>{tr('켜기')}</button>
              <button aria-pressed={!noticeMail} onClick={() => setSetting('noticeMail', false)}>{tr('끄기')}</button>
            </div>
            <p className="muted">{tr("평일 아침 9시에 지난 메일 뒤로 온 읽지 않은 알림을 {0}(으)로 모아 보내 드립니다. 읽지 않은 알림이 없으면 보내지 않습니다.", { 0: me.email })}</p>
          </>}
          <h3 id="palette-name">{tr("색 테마")}</h3>
          <div className="segments" role="group" aria-labelledby="palette-name">
            {PALETTES.map(([value, name]) => (
              <button key={value} aria-pressed={palette === value} onClick={() => setPalette(value)}>{name}</button>
            ))}
      </div>
      <h3 id="theme-name">{tr("화면 모드")}</h3>
      <div className="segments" role="group" aria-labelledby="theme-name">
        {THEMES.map(([value, name]) => (
          <button key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>{name}</button>
        ))}
      </div>
      <small>{tr("색 테마와 화면 모드는 계정에 저장되어 다른 컴퓨터에서도 그대로입니다.")}</small>
      </>)}
      {tab === 'sound' && <SoundSettings />}
      {tab === 'mira' && <MiraMemory />}
      {tab === 'security' && (
          <>
      <h3>{tr("비밀번호 바꾸기")}</h3>
      <form onSubmit={password.submit}>
        <input hidden readOnly type="email" autoComplete="username" value={me.email} /> {/* for password managers */}
        <label>{tr("현재 비밀번호 ")}<input name="currentPassword" type="password" required autoComplete="current-password" />
        </label>
        <label>{tr("새 비밀번호 ")}<input name="password" type="password" required minLength={8} autoComplete="new-password" />
          <small>{tr("8자 이상")}</small>
        </label>
        <label>{tr("새 비밀번호 확인 ")}<input name="again" type="password" required autoComplete="new-password" />
        </label>
        {password.error && <p className="form-error" role="alert">{password.error}</p>}
        <button className="button" disabled={password.busy}>{tr("비밀번호 바꾸기")}</button>
      </form>
      <OtpSettings me={me} />
      <SsoLogins />
      <ApiTokens />
      <h3>{tr("로그인한 기기")}</h3>
      <Sessions />
      </>)}
      </div>
    </Dialog>
  );
}

const TOKEN_DAYS: [string, string][] = messages([['30', '30일'], ['90', '90일'], ['365', '1년'], ['none', '만료 없음']]);

/**
 * API 토큰: with which other programs, such as scripts and CI, use the API as the user: the work on boards and cards,
 * as they may, and not the account or the team. Each is shown once, when it is made.
 */
function ApiTokens() {
  const { data } = useQuery({ queryKey: ['tokens'], queryFn: () => api<ApiToken[]>('GET', '/me/tokens'), staleTime: 0 });
  const action = useAction();
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['tokens'] });
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError('');
    try {
      const days = String(f.get('days'));
      const t = await api<ApiToken & { token: string }>('POST', '/me/tokens', { name: String(f.get('name')), canWrite: f.get('access') === 'write', days: days === 'none' ? null : Number(days) });
      setMade({ name: t.name, token: t.token });
      form.reset();
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="api-tokens" aria-labelledby="tokens-name">
      <h3 id="tokens-name">{tr("API 토큰")}</h3>
      <p className="muted">{tr("다른 프로그램이 내 권한으로 보드와 카드를 읽고 바꿀 때 씁니다. 요청에 Authorization: Bearer 헤더로 넣습니다. 계정, 팀, 관리 기능에는 쓸 수 없습니다.")}</p>
      {data && data.length > 0 && (
        <ul className="login-places">
          {data.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{t.name}</strong>
                <span className="tag">{t.canWrite ? tr("읽기와 쓰기") : tr("읽기 전용")}</span>
                <p className="muted">
                  {[
                    tr("{0} 만듦", { 0: formatTime(t.createdAt) }),
                    t.expiresAt ? (Date.parse(t.expiresAt) < Date.now() ? tr("만료됨") : tr("{0}까지", { 0: formatDay(new Date(t.expiresAt).toLocaleDateString('sv')) })) : tr("만료 없음"),
                    t.usedAt ? tr("{0} 사용", { 0: formatTime(t.usedAt) }) : tr("아직 쓰지 않음"),
                  ].join(' · ')}
                </p>
              </div>
              <ConfirmButton className="button small" confirmText={tr("정말 지우기")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/me/tokens/${t.id}` }, { onSuccess: refresh })}>{tr("지우기")}</ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      {made && <LinkBox link={{ title: tr("{0} 토큰: 지금만 보입니다. 복사해 안전한 곳에 두세요.", { 0: made.name }), url: made.token }} />}
      <form className="token-form" onSubmit={add}>
        <label>{tr("이름")}<input name="name" required maxLength={60} placeholder={tr("예: 배포 스크립트")} /></label>
        <label>{tr("권한")}
          <select name="access" defaultValue="read">
            <option value="read">{tr("읽기 전용")}</option>
            <option value="write">{tr("읽기와 쓰기")}</option>
          </select>
        </label>
        <label>{tr("만료")}
          <select name="days" defaultValue="90">
            {TOKEN_DAYS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
          </select>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button" disabled={busy}>{tr("토큰 만들기")}</button>
      </form>
    </section>
  );
}

/** The accounts elsewhere, by OpenID Connect, that the user logs in with: shown only when there are any. */
function SsoLogins() {
  const { data } = useQuery({ queryKey: ['sso-logins'], queryFn: () => api<SsoLogin[]>('GET', '/me/logins'), staleTime: 0 });
  const action = useAction();
  if (!data?.length) return null;
  return (
    <>
      <h3>{tr("연결된 SSO 계정")}</h3>
      <ul className="login-places">
        {data.map((l) => (
          <li key={l.id}>
            <div>
              <strong>{l.name}</strong>
              <p className="muted">{tr("{0} 연결", { 0: formatTime(l.createdAt) })}</p>
            </div>
            <ConfirmButton className="button small" confirmText={tr("정말 연결 끊기")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/me/logins/${l.id}` }, { onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sso-logins'] }) })}>{tr("연결 끊기")}</ConfirmButton>
          </li>
        ))}
      </ul>
      <p className="muted">{tr("연결을 끊어도 같은 이메일로 다시 SSO 로그인하면 다시 연결됩니다. 비밀번호 없이 가입했다면 관리자에게 재설정 링크를 받아 비밀번호를 정할 수 있습니다.")}</p>
    </>
  );
}

type Talk = { id: number; at: string; question: string; answer: string };

/** 미라의 기억: whether Mira keeps what one says with her, and what she keeps, which is theirs only, to read and to forget. */
/** An answer of Mira's in a line, as it reads: without the marks of Markdown. */
function glimpse(answer: string) {
  const text = answer.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#+|>|[-*]|\d+\.)\s+/gm, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

function MiraMemory() {
  const teamOn = useTeamAi('memory');
  const on = useSetting('miraMemory');
  const { data } = useQuery({ queryKey: ['mira-talks'], queryFn: () => api<{ talks: Talk[] }>('GET', '/mira/talks'), staleTime: 0 });
  const action = useAction(() => queryClient.invalidateQueries({ queryKey: ['mira-talks'] }));
  const talks = data?.talks ?? [];
  return (
    <>
      <h3 id="mira-memory-name">{tr('미라의 기억')}</h3>
      {teamOn ? <>
        <div className="segments" role="group" aria-labelledby="mira-memory-name">
          <button aria-pressed={on} onClick={() => setSetting('miraMemory', true)}>{tr('켜기')}</button>
          <button aria-pressed={!on} onClick={() => setSetting('miraMemory', false)}>{tr('끄기')}</button>
        </div>
        <p className="muted">{tr('켜 두면 미라에게 물은 것과 미라의 답이 서버에 남아, 지난 대화를 물으면 이어서 답합니다. 남은 대화는 나만 보며 관리자도 볼 수 없습니다. 꺼도 남은 대화는 지우기 전까지 그대로 있습니다.')}</p>
      </> : <p className="muted">{tr('슈퍼관리자가 미라의 기억을 꺼 두었습니다. 지금은 대화가 남지 않습니다.')}</p>}
      <h3>{tr('남은 대화 {0}개', { 0: talks.length })}</h3>
      {talks.length ? (
        <ul className="mira-talks">
          {talks.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{t.question}</strong>
                <p className="muted">{formatTime(t.at)} · {glimpse(t.answer)}</p>
              </div>
              <ConfirmButton className="button small" confirmText={tr('정말 삭제')} onConfirm={() => action.mutate({ method: 'DELETE', path: `/mira/talks/${t.id}` })}>{tr('삭제')}</ConfirmButton>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{tr('남은 대화가 없습니다.')}</p>}
      {talks.length > 1 && (
        <ConfirmButton className="button small" confirmText={tr('정말 모두 삭제')} onConfirm={() => action.mutate({ method: 'DELETE', path: '/mira/talks' }, { onSuccess: () => toast(tr('남은 대화를 모두 지웠습니다.')) })}>{tr('모두 삭제')}</ConfirmButton>
      )}
    </>
  );
}

/** The other browsers the user is logged in on, which they can log out at once, as with a computer left logged in. */
function Sessions() {
  const { data } = useQuery({ queryKey: ['sessions'], queryFn: () => api<LoginPlace[]>('GET', '/me/sessions'), staleTime: 0 }); // fresh each time it is opened
  const action = useAction();
  if (!data) return null;
  const others = data.filter((p) => !p.isThis).length;
  return (
    <div className="sessions">
      <ul className="login-places">
        {data.map((p) => (
          <li key={p.id}>
            {/iPhone|Android|Mobile/.test(p.browser ?? '') ? <Smartphone size={18} /> : <Monitor size={18} />}
            <div>
              <strong>{browserName(p.browser)}</strong>
              {p.isThis && <span className="tag">{tr("이 브라우저")}</span>}
              <p className="muted">
                {[
                  p.country && <span key="c" className="country" title={countryName(p.country)}>{flagOf(p.country)} {countryName(p.country)}</span>,
                  p.ip && (isPrivate(p.ip) ? tr("내부 네트워크") : p.ip),
                  // Once it was used after logging in, not only then.
                  p.seenAt && !p.isThis && (!p.createdAt || Date.parse(p.seenAt) - Date.parse(p.createdAt) > 60_000) && tr("{0} 사용", { 0: formatTime(p.seenAt) }),
                  p.createdAt && tr("{0} 로그인", { 0: formatTime(p.createdAt) }),
                ].filter((x) => !!x).flatMap((x, i) => (i ? [' · ', x] : [x]))}
                {!p.createdAt && tr("이 기능 전에 로그인해 자세한 정보가 없습니다")}
              </p>
            </div>
            {!p.isThis && (
              <ConfirmButton className="button small" confirmText={tr("정말 로그아웃")} onConfirm={() => action.mutate({ method: 'DELETE', path: `/me/sessions/${p.id}` }, { onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sessions'] }) })}>{tr("로그아웃")}</ConfirmButton>
            )}
          </li>
        ))}
      </ul>
      <div className="sessions-foot">
        <p className="muted">{tr("로그인은 30일 동안 유지됩니다. 모르는 기기가 있으면 로그아웃하고 비밀번호를 바꾸세요.")}</p>
        {others > 1 && (
          <ConfirmButton className="button small" confirmText={tr("정말 로그아웃")} onConfirm={() => action.mutate({ method: 'DELETE', path: '/me/sessions/others' }, { onSuccess: () => { toast(tr("다른 기기에서 모두 로그아웃했습니다.")); void queryClient.invalidateQueries({ queryKey: ['sessions'] }); } })}>{tr("다른 기기 모두 로그아웃")}</ConfirmButton>
        )}
      </div>
    </div>
  );
}

/** The browser and the system it runs on, as its user agent says, such as 'Chrome · macOS'. */
export function browserName(agent: string | null): string {
  if (!agent) return tr("알 수 없는 기기");
  const browser =
    /Whale\//.test(agent) ? tr("웨일") : /Edg(e|A|iOS)?\//.test(agent) ? 'Edge' : /SamsungBrowser\//.test(agent) ? tr("삼성 인터넷") : /OPR\//.test(agent) ? 'Opera'
      : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox' : /Chrome\/|CriOS\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : tr("브라우저");
  const system =
    /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows'
      : /Mac OS X|Macintosh/.test(agent) ? 'macOS' : /CrOS/.test(agent) ? 'ChromeOS' : /Linux/.test(agent) ? 'Linux' : '';
  return system ? `${browser} · ${system}` : browser;
}

/** The flag of a country, from its two letters, in the letters that make a flag. */
const flagOf = (code: string) => String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames([getLanguage()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
/** An address in the office or at home, which says nothing of a country. */
const isPrivate = (ip: string) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80:|::ffff:(10|127|192\.168)\.)/i.test(ip);

/** Spaces in fours, as the secret is easier to type so. */
const inFours = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');

/**
 * Two-step login with an authenticator app such as Google Authenticator: set up by scanning a QR code and typing the
 * code it then shows, and turned off with a code too.
 */
function OtpSettings({ me }: { me: User }) {
  const [setup, setSetup] = useState<{ secret: string; picture: string } | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    run(async () => {
      const { secret, uri } = await api<{ secret: string; uri: string }>('POST', '/me/otp/setup');
      const picture = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
      setSetup({ secret, picture });
      setCode('');
    });
  const finish = (path: string, done: string) =>
    run(async () => {
      await api('POST', path, { code });
      setSetup(null);
      setTurningOff(false);
      setCode('');
      refreshPeople();
      toast(done);
    });
  const cancel = () => {
    setSetup(null);
    setTurningOff(false);
    setCode('');
    setError('');
  };

  const codeField = (label: string, button: string, path: string, done: string) => (
    <form
      className="otp-form"
      onSubmit={(e) => {
        e.preventDefault();
        void finish(path, done);
      }}
    >
      <label>
        {label}
        <input
          className="otp-input"
          required
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="otp-buttons">
        <button className="button primary" disabled={busy || code.length < 6}>{button}</button>
        <button type="button" className="button" onClick={cancel}>{tr("취소")}</button>
      </div>
    </form>
  );

  return (
    <section className="otp-settings" aria-labelledby="otp-name">
      <h3 id="otp-name">{tr("2단계 인증")}</h3>
      {me.hasOtp ? (
        <>
          <p><b className="otp-on">{tr("켜짐")}</b>{tr(" 로그인할 때 비밀번호에 더해 인증 앱의 6자리 코드를 입력합니다.")}</p>
          {turningOff ? (
            codeField(tr("인증 앱의 지금 코드"), tr("2단계 인증 끄기"), '/me/otp/off', tr("2단계 인증을 껐습니다."))
          ) : (
            <button className="button" onClick={() => setTurningOff(true)}>{tr("끄기")}</button>
          )}
        </>
      ) : setup ? (
        <>
          <ol className="otp-steps">
            <li>{tr("휴대폰에서 Google Authenticator 같은 인증 앱을 열고 이 QR 코드를 찍으세요.")}</li>
            <li>{tr("찍을 수 없으면 앱에서 ‘설정 키 입력’을 고르고 아래 키를 넣으세요(시간 기준).")}</li>
            <li>{tr("앱에 나온 6자리 코드를 입력하면 켜집니다.")}</li>
          </ol>
          {/* Drawn by the qrcode package from the link the server made: no text from anyone else is in it. */}
          <div className="otp-qr" role="img" aria-label={tr("인증 앱에 등록할 QR 코드")} dangerouslySetInnerHTML={{ __html: setup.picture }} />
          <code className="otp-secret" aria-label={tr("설정 키")}>{inFours(setup.secret)}</code>
          {codeField(tr("앱에 나온 6자리 코드"), tr("켜기"), '/me/otp', tr("2단계 인증을 켰습니다. 다음 로그인부터 코드를 입력합니다."))}
        </>
      ) : (
        <>
          <p className="muted">{tr("로그인할 때 비밀번호에 더해 휴대폰 인증 앱(Google Authenticator 등)의 6자리 코드를 입력하게 합니다. 비밀번호가 새어도 휴대폰 없이는 로그인할 수 없습니다.")}</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button" disabled={busy} onClick={() => void start()}>{tr("설정하기")}</button>
        </>
      )}
    </section>
  );
}

function refreshPeople() {
  void queryClient.invalidateQueries({ queryKey: ['me'] });
  void queryClient.invalidateQueries({ queryKey: ['users'] });
}

function Portrait({ me }: { me: User }) {
  const picker = useRef<HTMLInputElement>(null);
  const action = useAction(refreshPeople);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    const picture = await toPortrait(file).catch(() => null);
    if (picture) action.mutate({ method: 'POST', path: '/me/image', body: picture });
    else toast(tr("이 파일은 사진으로 쓸 수 없습니다. JPG나 PNG 파일을 골라 주세요."));
  };
  return (
    <div className="portrait">
      <Avatar user={me} size={72} />
      <div>
        <button className="button" disabled={action.isPending} onClick={() => picker.current!.click()}>{me.image ? tr("사진 바꾸기") : tr("사진 올리기")}</button>
        {me.image && <button className="link" disabled={action.isPending} onClick={() => action.mutate({ method: 'DELETE', path: '/me/image' })}>{tr("사진 지우기")}</button>}
        <small>{tr("정사각형으로 잘라 동그랗게 보여 줍니다.")}</small>
      </div>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        aria-label={tr("프로필 사진")}
        onChange={(e) => {
          void choose(e.target.files?.[0]);
          e.target.value = ''; // so the same file can be chosen again
        }}
      />
    </div>
  );
}

/**
 * Sends the named fields of a form, plus what `more` returns, to the user's account. `answered` may say something else
 * than `done` about what came back.
 */
function useForm(done: string, more: (fields: Record<string, FormDataEntryValue>) => object, answered?: (answer: { verify?: boolean; ticket?: string; email?: string }) => string | undefined) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      const answer = await api<{ verify?: boolean; ticket?: string; email?: string }>('PATCH', '/me', { ...fields, ...more(fields) });
      form.reset();
      refreshPeople();
      toast(answered?.(answer) ?? done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, submit };
}

/** Notices of the browser on this computer, for what comes while Mira Task is not in front. */
function DesktopNotices() {
  const state = useDesktopNotices();
  return (
    <>
      <h3 id="desktop-notices-name">{tr("브라우저 알림")}</h3>
      <div className="segments" role="group" aria-labelledby="desktop-notices-name">
        <button aria-pressed={state === 'on'} disabled={state === 'denied'} onClick={() => void setDesktopNotices(true)}>{tr('켜기')}</button>
        <button aria-pressed={state !== 'on'} onClick={() => void setDesktopNotices(false)}>{tr('끄기')}</button>
      </div>
      <p className="muted">
        {state === 'denied'
          ? tr("이 브라우저에서 Mira Task의 알림을 막아 두었습니다. 주소창 왼쪽의 사이트 설정에서 알림을 허용한 뒤 켜 주세요.")
          : tr("다른 탭이나 창을 보고 있을 때 언급, 담당자 지정, 메시지가 오면 컴퓨터 알림으로 알려 줍니다. 이 컴퓨터에만 적용됩니다.")}
      </p>
    </>
  );
}
