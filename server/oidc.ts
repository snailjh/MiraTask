import { createHash, randomBytes } from 'node:crypto';

/**
 * Logging in with the team's own accounts elsewhere, by OpenID Connect: Google Workspace, Microsoft Entra, Keycloak,
 * Authentik and the like. As `.env` says: OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET of an app registered
 * there, whose redirect URI is `<this server>/api/oidc/callback`; OIDC_NAME for the button (SSO by default);
 * OIDC_REDIRECT_URL when the address of this server is not the one its requests come to; and OIDC_TRUST_EMAIL=on for a
 * provider that vouches for addresses without saying so in `email_verified`, as Entra does. Without the first three
 * there is none, and the page offers only passwords.
 */
export interface Oidc {
  /** What the button says it logs in with. */
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUrl: string | null;
  trustsEmail: boolean;
  /** Fetches from the provider. Tests give one that answers for it. */
  fetch: typeof fetch;
}

export function oidcFromEnv(env: NodeJS.ProcessEnv = process.env): Oidc | null {
  const issuer = env.OIDC_ISSUER?.trim().replace(/\/+$/, '');
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const clientSecret = env.OIDC_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) return null;
  return {
    name: env.OIDC_NAME?.trim() || 'SSO',
    issuer,
    clientId,
    clientSecret,
    redirectUrl: env.OIDC_REDIRECT_URL?.trim() || null,
    trustsEmail: env.OIDC_TRUST_EMAIL === 'on',
    fetch: globalThis.fetch,
  };
}

/** Who the provider says logged in. `email` only when it vouches for it. */
export interface OidcPerson {
  issuer: string;
  subject: string;
  email: string | null;
  name: string | null;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
}

/** Why logging in there did not work, which the login page says in words. */
export class OidcError extends Error {
  readonly code: 'state' | 'provider';
  constructor(code: 'state' | 'provider', message: string) {
    super(message);
    this.code = code;
  }
}

const TIMEOUT_MS = 10_000;
/** How long the provider has to send the browser back. */
const PENDING_MS = 10 * 60 * 1000;
const MAX_PENDING = 10_000;
const base64url = (b: Buffer) => b.toString('base64url');

/**
 * The steps of a login there: `start` gives where to send the browser, and what it must hold for `finish`, to which
 * the provider sends it back. What is between them is kept in memory, by the state that goes there and back.
 */
export class OidcClient {
  private readonly oidc: Oidc;
  private discovery: { at: number; value: Discovery } | null = null;
  private readonly pending = new Map<string, { nonce: string; verifier: string; redirectUrl: string; data: string | null; expiresAt: number }>();

  constructor(oidc: Oidc) {
    this.oidc = oidc;
  }

  get name() {
    return this.oidc.name;
  }

  private async get(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.oidc.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new OidcError('provider', `로그인 서버에 연결하지 못했습니다: ${new URL(url).host}`);
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || typeof data !== 'object') throw new OidcError('provider', `로그인 서버가 거절했습니다 (${res.status}${typeof data?.error === 'string' ? `: ${data.error}` : ''}).`);
    return data;
  }

  /** What the provider says of itself, kept for an hour. */
  private async discover(): Promise<Discovery> {
    if (this.discovery && this.discovery.at > Date.now() - 60 * 60 * 1000) return this.discovery.value;
    const d = await this.get(`${this.oidc.issuer}/.well-known/openid-configuration`);
    const value = d as unknown as Discovery;
    if (typeof value.authorization_endpoint !== 'string' || typeof value.token_endpoint !== 'string') throw new OidcError('provider', '로그인 서버의 설정을 읽지 못했습니다.');
    // An issuer that names another is not the one this server was told of.
    if (value.issuer?.replace(/\/+$/, '') !== this.oidc.issuer) throw new OidcError('provider', '로그인 서버의 주소가 OIDC_ISSUER와 다릅니다.');
    this.discovery = { at: Date.now(), value };
    return value;
  }

  /**
   * Where to send the browser to log in, and the state it must bring back, which the browser also holds in a cookie
   * so that nobody else's login is finished in it. `data` comes back with it: the link to join someone came from.
   */
  async start(origin: string, data: string | null = null): Promise<{ url: string; state: string }> {
    const d = await this.discover();
    // Kept small, as anyone may start logins: what ran out goes, and then the oldest.
    for (const [k, p] of this.pending) if (p.expiresAt < Date.now() || this.pending.size >= MAX_PENDING) this.pending.delete(k);
    const state = base64url(randomBytes(24));
    const nonce = base64url(randomBytes(24));
    const verifier = base64url(randomBytes(32));
    const redirectUrl = this.oidc.redirectUrl ?? `${origin}/api/oidc/callback`;
    this.pending.set(state, { nonce, verifier, redirectUrl, data, expiresAt: Date.now() + PENDING_MS });
    const url = new URL(d.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.oidc.clientId,
      redirect_uri: redirectUrl,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: base64url(createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
    }).toString();
    return { url: url.toString(), state };
  }

  /**
   * Who logged in, from the code the provider sent back with the state, which the browser's cookie must name. The ID
   * token comes straight from the provider over TLS, with this server's secret, so it is taken as the provider's
   * word without checking its signature, as OpenID Connect allows; what it says is checked.
   */
  async finish(state: string, code: string, held: string | undefined): Promise<{ person: OidcPerson; data: string | null }> {
    const p = this.pending.get(state);
    if (!p || p.expiresAt < Date.now() || held !== state) throw new OidcError('state', '로그인한 지 오래되었거나 다른 창에서 시작한 로그인입니다. 다시 시도해 주세요.');
    this.pending.delete(state);
    const d = await this.discover();
    const tokens = await this.get(d.token_endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(this.oidc.clientId)}:${encodeURIComponent(this.oidc.clientSecret)}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: p.redirectUrl, code_verifier: p.verifier }).toString(),
    });
    const claims = claimsOf(tokens.id_token);
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Date.now() / 1000;
    if (
      claims.iss !== d.issuer
      || !audience.includes(this.oidc.clientId)
      || (audience.length > 1 && claims.azp !== undefined && claims.azp !== this.oidc.clientId)
      || typeof claims.exp !== 'number' || claims.exp < now - 60
      || claims.nonce !== p.nonce
      || typeof claims.sub !== 'string' || !claims.sub
    ) throw new OidcError('provider', '로그인 서버가 보낸 신원 정보가 맞지 않습니다.');
    let { email, email_verified: verified, name } = claims;
    // Some say who it is only when asked.
    if (typeof email !== 'string' && d.userinfo_endpoint && typeof tokens.access_token === 'string') {
      const info = await this.get(d.userinfo_endpoint, { headers: { authorization: `Bearer ${tokens.access_token}`, accept: 'application/json' } });
      if (info.sub === claims.sub) ({ email, email_verified: verified, name = name } = info);
    }
    const vouched = typeof email === 'string' && /^[^\s@]+@[^\s@]+$/.test(email) && (verified === true || verified === 'true' || (verified === undefined && this.oidc.trustsEmail));
    return {
      person: {
        issuer: d.issuer,
        subject: claims.sub,
        email: vouched ? (email as string).trim().toLowerCase() : null,
        name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : null,
      },
      data: p.data,
    };
  }
}

/** What an ID token says: the middle part of it. */
function claimsOf(token: unknown): Record<string, unknown> {
  const middle = typeof token === 'string' ? token.split('.')[1] : undefined;
  try {
    const claims = JSON.parse(Buffer.from(middle ?? '', 'base64url').toString('utf8'));
    if (claims && typeof claims === 'object') return claims;
  } catch {}
  throw new OidcError('provider', '로그인 서버가 신원 정보(ID 토큰)를 보내지 않았습니다.');
}
