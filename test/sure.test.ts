// How sure the model was of what it wrote (server/llm.ts): read from the tokens' bytes, as LM Studio says them, and
// passed on with the answer where the reader's server says it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sureOf, type Tok } from '../server/llm.ts';

const toksOf = (parts: [string, number][]): Tok[] => parts.map(([t, p]) => ({ bytes: [...new TextEncoder().encode(t)], p }));

test('how sure the model was of a value: its tokens together, by their bytes, of the text they make', () => {
  // A title cut inside a letter, as a small model's tokens are: the bytes, not the letters, say where it is.
  const korean = [...new TextEncoder().encode('대화')];
  const toks = [...toksOf([['{"pages": ["', 1], ['1', 0.6], [':1 ', 1]]), { bytes: korean.slice(0, 2), p: 0.5 }, { bytes: korean.slice(2), p: 1 }, ...toksOf([['"], "has": "', 1], ['있음', 0.9], ['", "world": "', 1], ['사용법', 0.99], ['"}', 1]])];
  const text = '{"pages": ["1:1 대화"], "has": "있음", "world": "사용법"}';
  assert.equal(sureOf(toks, text, /"pages"\s*:\s*\[\s*"([^"]*)"/), 0.3);
  assert.equal(sureOf(toks, text, /"has"\s*:\s*"([^"]*)"/), 0.9);
  assert.equal(sureOf(toks, text, /"world"\s*:\s*"([^"]*)"/), 0.99);
  assert.equal(sureOf(toks, text, /"need"\s*:\s*"([^"]*)"/), null, 'not written');
  assert.equal(sureOf([], text, /"has"\s*:\s*"([^"]*)"/), null, 'not said by the server');
  assert.equal(sureOf(toks, `${text} `, /"has"\s*:\s*"([^"]*)"/), null, 'not of this text');
  // An empty value: the token that closes it.
  assert.equal(sureOf(toksOf([['{"pages": ["', 1], ['"', 0.4], ['], "has": "없음"}', 1]]), '{"pages": [""], "has": "없음"}', /"pages"\s*:\s*\[\s*"([^"]*)"/), 0.4);
});
