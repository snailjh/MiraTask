import assert from 'node:assert/strict';
import test from 'node:test';
import { codeAt, fromBase32, matchCode, newSecret, otpUri, stepAt, toBase32 } from '../server/otp.ts';

const RFC = Buffer.from('12345678901234567890');

test('codes are those of RFC 6238 (SHA-1)', () => {
  // The RFC lists eight digits; six are their last six.
  for (const [seconds, code] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']] as const) {
    assert.equal(codeAt(RFC, stepAt(seconds * 1000), 8), code);
    assert.equal(codeAt(RFC, stepAt(seconds * 1000)), code.slice(2));
  }
});

test('base32 goes there and back', () => {
  assert.equal(toBase32(RFC), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(fromBase32('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), RFC);
  assert.equal(newSecret().length, 32);
});

test('a code counts a step either side of now, and only once', () => {
  const secret = toBase32(RFC);
  const now = 1111111111_000;
  const step = stepAt(now);
  assert.equal(matchCode(secret, '050471', now), step);
  assert.equal(matchCode(secret, '050 471', now), step);
  assert.equal(matchCode(secret, codeAt(RFC, step - 1), now), step - 1);
  assert.equal(matchCode(secret, codeAt(RFC, step + 1), now), step + 1);
  assert.equal(matchCode(secret, codeAt(RFC, step - 2), now), null);
  assert.equal(matchCode(secret, '050471', now, step), null, '이미 쓴 코드');
  assert.equal(matchCode(secret, '12345', now), null);
  assert.equal(matchCode(secret, 'abcdef', now), null);
});

test('the QR code names the app and the account', () => {
  assert.equal(otpUri('ABC', 'a@example.com'), 'otpauth://totp/Mira%20Task%3Aa%40example.com?secret=ABC&issuer=Mira%20Task&algorithm=SHA1&digits=6&period=30');
});
