import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { test } from 'node:test';
import nodemailer from 'nodemailer';
import {
  SMTP_CERTIFICATE, SMTP_FAILED, SMTP_LOGIN, SMTP_NO_ANSWER, SMTP_NO_GREETING, SMTP_NO_HOST, SMTP_REFUSED, SMTP_WRONG_TLS, smtpTrouble,
} from '../server/mail.ts';

const listen = (server: Server) => new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)));

/** What nodemailer itself throws when it asks a server on this machine, as the page's 저장 asks. */
async function failure(options: { port: number; secure: boolean; ignoreTLS?: boolean }) {
  const transport = nodemailer.createTransport({ host: '127.0.0.1', auth: { user: 'u', pass: 'p' }, connectionTimeout: 1000, greetingTimeout: 500, socketTimeout: 2000, ...options });
  try {
    await transport.verify();
  } catch (e) {
    return e;
  }
  throw new Error('the server took it');
}

test('a mail server that cannot be used is told by what went wrong, with what nodemailer says on a real connection', async () => {
  // An SMTP server that greets in plain text and takes no password.
  const plain = createServer((s) => {
    s.on('error', () => {});
    s.write('220 test ESMTP\r\n');
    s.on('data', (d) => s.write(/^EHLO/i.test(String(d)) ? '250-test\r\n250 AUTH PLAIN LOGIN\r\n' : '535 5.7.8 bad credentials\r\n'));
  });
  // One that never greets, as a port 465 does for a client that waits for a greeting before TLS.
  const silent = createServer((s) => s.on('error', () => {}));
  const closed = createServer();
  const [plainPort, silentPort, closedPort] = await Promise.all([listen(plain), listen(silent), listen(closed)]);
  await new Promise((done) => closed.close(done));
  try {
    assert.equal(smtpTrouble(await failure({ port: plainPort, secure: false, ignoreTLS: true })), SMTP_LOGIN);
    assert.equal(smtpTrouble(await failure({ port: plainPort, secure: true })), SMTP_WRONG_TLS);
    assert.equal(smtpTrouble(await failure({ port: silentPort, secure: false })), SMTP_NO_GREETING);
    assert.equal(smtpTrouble(await failure({ port: closedPort, secure: false })), SMTP_REFUSED);
  } finally {
    plain.close();
    silent.close();
  }
});

test('a mail server out of reach, not found or with a certificate not trusted, and anything else as before', () => {
  assert.equal(smtpTrouble(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })), SMTP_NO_ANSWER);
  assert.equal(smtpTrouble(Object.assign(new Error('connect EHOSTUNREACH 10.0.0.9:465'), { code: 'ESOCKET' })), SMTP_NO_ANSWER);
  assert.equal(smtpTrouble(Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.invalid'), { code: 'EDNS' })), SMTP_NO_HOST);
  assert.equal(smtpTrouble(Object.assign(new Error('self-signed certificate in certificate chain'), { code: 'ESOCKET' })), SMTP_CERTIFICATE);
  assert.equal(smtpTrouble(new Error('535 Authentication failed')), SMTP_FAILED);
  assert.equal(smtpTrouble('down'), SMTP_FAILED);
  assert.equal(smtpTrouble(null), SMTP_FAILED);
});
