// An OpenID Connect provider for the tests, on http://localhost:4670: its login page asks only for an email, which it
// vouches for, and logs in who has it. Nothing is checked but what Mira Task sends.
import http from 'node:http';
import { createHash } from 'node:crypto';

const issuer = 'http://localhost:4670';
const codes = new Map();
const json = (res, data, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

http.createServer(async (req, res) => {
  const url = new URL(req.url, issuer);
  if (url.pathname === '/.well-known/openid-configuration') {
    return json(res, { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token` });
  }
  if (url.pathname === '/auth' && req.method === 'GET') {
    const q = url.searchParams;
    const hidden = ['redirect_uri', 'state', 'nonce', 'code_challenge'].map((k) => `<input type="hidden" name="${k}" value="${q.get(k) ?? ''}">`).join('');
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
      `<!doctype html><title>Company ID</title><form method="post" action="/auth">${hidden}<label>Email <input name="email"></label><button>Sign in</button><button name="deny" value="1">Cancel</button></form>`,
    );
  }
  if (url.pathname === '/auth' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const f = new URLSearchParams(body);
    const back = new URL(f.get('redirect_uri'));
    back.searchParams.set('state', f.get('state'));
    if (f.get('deny')) back.searchParams.set('error', 'access_denied');
    else {
      const code = `code-${codes.size + 1}`;
      codes.set(code, { email: f.get('email'), nonce: f.get('nonce'), challenge: f.get('code_challenge'), redirect: f.get('redirect_uri') });
      back.searchParams.set('code', code);
    }
    return res.writeHead(302, { location: back.toString() }).end();
  }
  if (url.pathname === '/token' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const f = new URLSearchParams(body);
    const c = codes.get(f.get('code'));
    codes.delete(f.get('code'));
    const right = req.headers.authorization === `Basic ${Buffer.from('mira:secret').toString('base64')}`;
    if (!c || !right || createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') !== c.challenge || f.get('redirect_uri') !== c.redirect) {
      return json(res, { error: 'invalid_grant' }, 400);
    }
    const claims = { iss: issuer, aud: 'mira', sub: `id-${c.email}`, email: c.email, email_verified: true, name: c.email.split('@')[0], nonce: c.nonce, exp: Math.floor(Date.now() / 1000) + 300 };
    return json(res, { access_token: 'at', token_type: 'Bearer', id_token: `${part({ alg: 'none' })}.${part(claims)}.` });
  }
  json(res, { error: 'not_found' }, 404);
}).listen(4670);
