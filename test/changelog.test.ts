import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LANGUAGE_IDS } from '../shared/locales.ts';

// docs/changelog has CHANGELOG.md in the other languages of the app, which the release workflow puts in each release
// and the update screen shows: each version, and each of its items, from where they begin.
const sections = (file: string) => {
  const found: { version: string; items: number }[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const heading = /^## \[([^\]]+)\]/.exec(line);
    if (heading) found.push({ version: heading[1], items: 0 });
    else if (/^- /.test(line) && found.length) found[found.length - 1].items++;
  }
  return found;
};

test('docs/changelog has every version of CHANGELOG.md from 0.2.10 on, item by item, in every language but English', () => {
  const english = sections('CHANGELOG.md');
  const from = english.findIndex((s) => s.version === '0.2.9');
  const wanted = from < 0 ? english : english.slice(0, from);
  const files = readdirSync('docs/changelog').filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(files, LANGUAGE_IDS.filter((l) => l !== 'en').sort());
  for (const language of files) assert.deepEqual(sections(`docs/changelog/${language}.md`), wanted, language);
});
